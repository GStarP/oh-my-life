package app.ohmylife.android

import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.result.ActivityResult
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

@CapacitorPlugin(name = "AppUpdate")
class AppUpdatePlugin : Plugin() {
    private val executor = Executors.newSingleThreadExecutor()
    private val downloading = AtomicBoolean(false)
    @Volatile
    private var pendingInstallVersion: String? = null

    @PluginMethod
    fun getVersion(call: PluginCall) {
        try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                context.packageManager.getPackageInfo(context.packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                context.packageManager.getPackageInfo(context.packageName, 0)
            }
            val code = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
            call.resolve(JSObject().put("versionName", info.versionName ?: "0.0.0").put("versionCode", code))
        } catch (e: Throwable) {
            call.reject(e.message ?: "无法读取应用版本")
        }
    }

    @PluginMethod
    fun cleanOldApks(call: PluginCall) {
        val current = call.getString("currentVersion")?.trim() ?: ""
        executor.execute {
            try {
                val dir = updatesDir()
                dir.listFiles()?.forEach { file ->
                    val name = file.name
                    if (name.endsWith(".part") && !downloading.get()) {
                        file.delete()
                    } else if (name.startsWith("v") && name.endsWith(".apk")) {
                        val ver = name.removePrefix("v").removeSuffix(".apk")
                        if (current.isNotEmpty() && compareSemver(ver, current) <= 0) {
                            file.delete()
                        }
                    }
                }
                call.resolve()
            } catch (e: Throwable) {
                call.reject(e.message ?: "清理旧安装包失败")
            }
        }
    }

    @PluginMethod
    fun hasApk(call: PluginCall) {
        val version = sanitizeVersion(call.getString("version"))
        if (version == null) {
            call.reject("版本号格式不正确")
            return
        }
        val expectedSha = call.getString("sha256")?.trim()?.lowercase()?.takeIf { SHA256_RE.matches(it) }
        executor.execute {
            try {
                val file = apkFile(version)
                if (!file.isFile || file.length() <= 0L) {
                    call.resolve(JSObject().put("exists", false))
                    return@execute
                }
                if (expectedSha != null && fileSha256(file) != expectedSha) {
                    file.delete()
                    call.resolve(JSObject().put("exists", false))
                    return@execute
                }
                call.resolve(JSObject().put("exists", true))
            } catch (e: Throwable) {
                call.reject(e.message ?: "检查本地安装包失败")
            }
        }
    }

    @PluginMethod
    fun downloadApk(call: PluginCall) {
        val version = sanitizeVersion(call.getString("version"))
        val url = call.getString("url")?.trim()
        val expectedSha = call.getString("sha256")?.trim()?.lowercase()?.takeIf { SHA256_RE.matches(it) }
        if (version == null || url.isNullOrEmpty() || !url.startsWith("https://")) {
            call.reject("下载地址或版本号不正确")
            return
        }
        if (!downloading.compareAndSet(false, true)) {
            call.reject("已有正在进行的下载任务")
            return
        }
        executor.execute {
            val dir = updatesDir()
            val part = File(dir, "v$version.apk.part")
            val target = apkFile(version)
            try {
                val conn = openFollowingRedirects(url)
                try {
                    val status = conn.responseCode
                    if (status !in 200..299) throw IOException("下载失败（HTTP $status）")
                    val total = conn.contentLengthLong
                    val digest = MessageDigest.getInstance("SHA-256")
                    var downloaded = 0L
                    var lastPercent = -2
                    var lastEmit = 0L

                    conn.inputStream.use { input ->
                        FileOutputStream(part).use { out ->
                            val buf = ByteArray(16 * 1024)
                            while (true) {
                                val n = input.read(buf)
                                if (n < 0) break
                                out.write(buf, 0, n)
                                digest.update(buf, 0, n)
                                downloaded += n
                                val percent = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else -1
                                val now = System.currentTimeMillis()
                                if (percent != lastPercent && (now - lastEmit >= 120L || percent == 100)) {
                                    lastPercent = percent
                                    lastEmit = now
                                    notifyListeners("downloadProgress", JSObject().put("version", version).put("progress", percent))
                                }
                            }
                            out.fd.sync()
                        }
                    }

                    if (downloaded <= 0L) throw IOException("下载的安装包为空")
                    if (expectedSha != null) {
                        val actual = digest.digest().joinToString("") { "%02x".format(it) }
                        if (actual != expectedSha) throw IOException("安装包校验失败")
                    }
                    if (target.exists()) target.delete()
                    if (!part.renameTo(target)) {
                        part.copyTo(target, overwrite = true)
                        part.delete()
                    }
                    call.resolve()
                } finally {
                    conn.disconnect()
                }
            } catch (e: Throwable) {
                part.delete()
                call.reject(e.message ?: "下载安装包失败")
            } finally {
                downloading.set(false)
            }
        }
    }

    @PluginMethod
    fun installApk(call: PluginCall) {
        val version = sanitizeVersion(call.getString("version"))
        if (version == null) {
            call.reject("版本号格式不正确")
            return
        }
        val file = apkFile(version)
        if (!file.isFile || file.length() <= 0L) {
            call.reject("本地安装包不存在")
            return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
            pendingInstallVersion = version
            val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + context.packageName))
            startActivityForResult(call, intent, "onUnknownSourceResult")
            return
        }
        try {
            launchInstaller(file)
            call.resolve(JSObject().put("status", "launched"))
        } catch (e: Throwable) {
            call.reject(e.message ?: "无法打开系统安装程序")
        }
    }

    @ActivityCallback
    private fun onUnknownSourceResult(call: PluginCall?, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
        val version = pendingInstallVersion
        pendingInstallVersion = null
        if (call == null) return
        if (version == null) {
            call.reject("安装状态已失效")
            return
        }
        val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || context.packageManager.canRequestPackageInstalls()
        if (!allowed) {
            call.resolve(JSObject().put("status", "permission_denied"))
            return
        }
        val file = apkFile(version)
        if (!file.isFile || file.length() <= 0L) {
            call.reject("本地安装包不存在")
            return
        }
        try {
            launchInstaller(file)
            call.resolve(JSObject().put("status", "launched"))
        } catch (e: Throwable) {
            call.reject(e.message ?: "无法打开系统安装程序")
        }
    }

    private fun launchInstaller(file: File) {
        val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        activity.runOnUiThread {
            activity.startActivity(intent)
        }
    }

    private fun openFollowingRedirects(initialUrl: String): HttpURLConnection {
        var current = initialUrl
        repeat(8) {
            val conn = (URL(current).openConnection() as HttpURLConnection).apply {
                instanceFollowRedirects = false
                connectTimeout = 15_000
                readTimeout = 30_000
                requestMethod = "GET"
                setRequestProperty("User-Agent", "oh-my-life-android")
            }
            val code = conn.responseCode
            if (code in setOf(301, 302, 303, 307, 308)) {
                val loc = conn.getHeaderField("Location")
                conn.disconnect()
                if (loc.isNullOrBlank()) throw IOException("下载重定向缺少地址")
                val next = URL(URL(current), loc).toString()
                if (!next.startsWith("https://")) throw IOException("不允许非 HTTPS 下载地址")
                current = next
            } else {
                return conn
            }
        }
        throw IOException("下载重定向次数过多")
    }

    private fun updatesDir(): File = File(context.cacheDir, "updates").apply { mkdirs() }

    private fun apkFile(version: String): File = File(updatesDir(), "v$version.apk")

    private fun fileSha256(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        FileInputStream(file).use { input ->
            val buf = ByteArray(16 * 1024)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                digest.update(buf, 0, n)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it) }
    }

    companion object {
        private val VERSION_RE = Regex("^[0-9A-Za-z._-]+$")
        private val SHA256_RE = Regex("^[0-9a-f]{64}$")

        private fun sanitizeVersion(raw: String?): String? {
            val trimmed = raw?.trim()?.removePrefix("v")?.removePrefix("V") ?: return null
            if (trimmed.isEmpty() || trimmed.contains("..") || !VERSION_RE.matches(trimmed)) return null
            return trimmed
        }

        private fun compareSemver(a: String, b: String): Int {
            val pa = a.removePrefix("v").removePrefix("V").split(".").map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
            val pb = b.removePrefix("v").removePrefix("V").split(".").map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
            val len = maxOf(pa.size, pb.size, 3)
            for (i in 0 until len) {
                val va = pa.getOrElse(i) { 0 }
                val vb = pb.getOrElse(i) { 0 }
                if (va != vb) return va.compareTo(vb)
            }
            return 0
        }
    }
}
