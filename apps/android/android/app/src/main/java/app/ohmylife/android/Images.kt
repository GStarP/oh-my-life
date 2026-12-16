package app.ohmylife.android

import android.app.Activity
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.graphics.Matrix
import android.media.ExifInterface
import android.net.Uri
import android.os.Build
import android.os.ParcelFileDescriptor
import android.provider.OpenableColumns
import android.system.Os
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.util.UUID
import java.util.concurrent.Executors
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * 草稿只登记相册 URI，预览经内存管道按需输出；
 * 已保存的无扩展名原图由同一 Provider 输出缩略图与原图预览。
 */
class ImageProvider : ContentProvider() {
    override fun onCreate(): Boolean = true

    override fun getType(uri: Uri): String? =
        if (uri.pathSegments.size == 3) "image/webp" else null

    override fun openFile(uri: Uri, mode: String): ParcelFileDescriptor {
        val ctx = context ?: throw FileNotFoundException("上下文不可用")
        val parts = uri.pathSegments
        if (mode != "r" || parts.size != 3) throw FileNotFoundException("图片地址不正确")
        val kind = parts[0]
        val key = parts[1]
        val variant = parts[2]
        if (variant != "thumb.webp" && variant != "full.webp") throw FileNotFoundException("图片地址不正确")
        val full = variant == "full.webp"

        return when (kind) {
            "draft" -> {
                draftUri(key)
                val pipe = ParcelFileDescriptor.createPipe()
                previewExecutor.execute {
                    try {
                        ParcelFileDescriptor.AutoCloseOutputStream(pipe[1]).use { out ->
                            val source = draftUri(key)
                            val bitmap = synchronized(codecLock) { decode(ctx, source, if (full) IMAGE_EDGE else THUMB_EDGE) }
                            try {
                                if (!bitmap.compress(webpFormat(), QUALITY, out)) throw IOException("图片预览生成失败")
                            } finally {
                                bitmap.recycle()
                            }
                        }
                    } catch (_: Throwable) {
                        // 关闭管道使 WebView 图片进入可重试状态
                    }
                }
                pipe[0]
            }
            "saved" -> {
                val original = savedFile(ctx, key)
                if (!original.isFile) {
                    thumbFile(ctx, key).delete()
                    throw FileNotFoundException("本地图片不存在")
                }
                if (full) {
                    ParcelFileDescriptor.open(original, ParcelFileDescriptor.MODE_READ_ONLY)
                } else {
                    val thumb = ensureThumb(ctx, key, original)
                    ParcelFileDescriptor.open(thumb, ParcelFileDescriptor.MODE_READ_ONLY)
                }
            }
            else -> throw FileNotFoundException("图片地址不正确")
        }
    }

    override fun query(u: Uri, p: Array<out String>?, s: String?, a: Array<out String>?, o: String?): Cursor? = null
    override fun insert(u: Uri, v: ContentValues?): Uri? = throw UnsupportedOperationException()
    override fun delete(u: Uri, s: String?, a: Array<out String>?): Int = throw UnsupportedOperationException()
    override fun update(u: Uri, v: ContentValues?, s: String?, a: Array<out String>?): Int = throw UnsupportedOperationException()

    companion object {
        const val IMAGE_EDGE = 2048
        const val THUMB_EDGE = 320
        const val QUALITY = 80
        const val SOURCE_LIMIT = 64L * 1024 * 1024
        const val OUTPUT_LIMIT = 16 * 1024 * 1024
        private val HASH_RE = Regex("^[0-9a-f]{64}$")

        private val drafts = HashMap<String, Uri>()
        private val codecLock = Any()
        private val thumbLock = Any()
        private val previewExecutor = Executors.newFixedThreadPool(2)

        fun authority(context: Context): String = context.packageName + ".images"

        private fun buildUri(context: Context, kind: String, key: String, variant: String): String =
            Uri.Builder().scheme("content").authority(authority(context))
                .appendPath(kind).appendPath(key).appendPath(variant).build().toString()

        private fun savedFile(context: Context, sha256: String): File {
            if (!HASH_RE.matches(sha256)) throw FileNotFoundException("无效图片摘要")
            return File(context.filesDir, "life/images/$sha256")
        }

        private fun thumbFile(context: Context, sha256: String): File =
            File(context.cacheDir, "thumbs/$sha256.webp")

        private fun draftUri(token: String): Uri = synchronized(drafts) {
            drafts[token] ?: throw FileNotFoundException("图片选择已失效，请重新选择")
        }

        fun release(tokens: List<String>) {
            synchronized(drafts) { tokens.forEach { drafts.remove(it) } }
        }

        fun clear() {
            synchronized(drafts) { drafts.clear() }
        }

        private fun openInput(context: Context, uri: Uri): InputStream {
            val stream = context.contentResolver.openInputStream(uri)
                ?: throw IOException("无法读取所选图片")
            return BufferedInputStream(stream)
        }

        private fun webpFormat(): Bitmap.CompressFormat =
            if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else @Suppress("DEPRECATION") Bitmap.CompressFormat.WEBP

        private fun checkSize(context: Context, uri: Uri) {
            var size = -1L
            context.contentResolver.query(uri, arrayOf(OpenableColumns.SIZE), null, null, null)?.use { cursor ->
                if (cursor.moveToFirst() && !cursor.isNull(0)) size = cursor.getLong(0)
            }
            if (size < 0L) {
                size = 0L
                openInput(context, uri).use { input ->
                    val buffer = ByteArray(65536)
                    while (true) {
                        val read = input.read(buffer)
                        if (read == -1) break
                        size += read
                        if (size > SOURCE_LIMIT) break
                    }
                }
            }
            if (size > SOURCE_LIMIT) throw IOException("单张图片过大，请先缩小图片")
        }

        private fun decode(context: Context, uri: Uri, maxEdge: Int): Bitmap {
            if (Build.VERSION.SDK_INT >= 28) {
                try {
                    return ImageDecoder.decodeBitmap(ImageDecoder.createSource(context.contentResolver, uri)) { decoder, info, _ ->
                        val w = info.size.width
                        val h = info.size.height
                        val scale = min(1.0, maxEdge.toDouble() / max(w, h))
                        decoder.setTargetSize(max(1, (w * scale).roundToInt()), max(1, (h * scale).roundToInt()))
                        decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                        decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
                    }
                } catch (error: ImageDecoder.DecodeException) {
                    throw IOException("图片格式不支持或文件损坏", error)
                }
            }
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            openInput(context, uri).use { BitmapFactory.decodeStream(it, null, options) }
            if (options.outWidth <= 0 || options.outHeight <= 0) throw IOException("图片格式不支持或文件损坏")
            var sample = 1
            while (max(options.outWidth, options.outHeight) / sample > maxEdge * 2) sample *= 2
            options.inSampleSize = sample
            options.inJustDecodeBounds = false
            var bitmap = openInput(context, uri).use { BitmapFactory.decodeStream(it, null, options) }
                ?: throw IOException("图片格式不支持或文件损坏")
            try {
                openInput(context, uri).use { input ->
                    val orientation = ExifInterface(input).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1)
                    val matrix = Matrix()
                    when (orientation) {
                        2 -> matrix.setScale(-1f, 1f)
                        3 -> matrix.setRotate(180f)
                        4 -> matrix.setScale(1f, -1f)
                        5 -> { matrix.setRotate(90f); matrix.postScale(-1f, 1f) }
                        6 -> matrix.setRotate(90f)
                        7 -> { matrix.setRotate(270f); matrix.postScale(-1f, 1f) }
                        8 -> matrix.setRotate(270f)
                    }
                    if (!matrix.isIdentity) {
                        val oriented = Bitmap.createBitmap(bitmap, 0, 0, bitmap.width, bitmap.height, matrix, true)
                        if (oriented !== bitmap) { bitmap.recycle(); bitmap = oriented }
                    }
                }
            } catch (_: IOException) {}
            val edge = max(bitmap.width, bitmap.height)
            if (edge > maxEdge) {
                val scale = maxEdge.toDouble() / edge
                val scaled = Bitmap.createScaledBitmap(bitmap, max(1, (bitmap.width * scale).roundToInt()), max(1, (bitmap.height * scale).roundToInt()), true)
                if (scaled !== bitmap) { bitmap.recycle(); bitmap = scaled }
            }
            return bitmap
        }

        private fun ensureThumb(context: Context, sha256: String, original: File): File = synchronized(thumbLock) {
            val target = thumbFile(context, sha256)
            if (target.isFile) return target
            val dir = target.parentFile
            if (dir != null && !dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) {
                throw FileNotFoundException("无法创建缩略图目录")
            }
            val bitmap = try {
                synchronized(codecLock) {
                    if (Build.VERSION.SDK_INT >= 28) {
                        ImageDecoder.decodeBitmap(ImageDecoder.createSource(original)) { decoder, info, _ ->
                            val w = info.size.width
                            val h = info.size.height
                            val scale = min(1.0, THUMB_EDGE.toDouble() / max(w, h))
                            decoder.setTargetSize(max(1, (w * scale).roundToInt()), max(1, (h * scale).roundToInt()))
                            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                            decoder.setTargetColorSpace(ColorSpace.get(ColorSpace.Named.SRGB))
                        }
                    } else {
                        val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        BitmapFactory.decodeFile(original.path, opts)
                        var sample = 1
                        while (max(opts.outWidth, opts.outHeight) / sample > THUMB_EDGE * 2) sample *= 2
                        opts.inSampleSize = sample
                        opts.inJustDecodeBounds = false
                        val decoded = BitmapFactory.decodeFile(original.path, opts)
                            ?: throw FileNotFoundException("无法解码原图")
                        val edge = max(decoded.width, decoded.height)
                        if (edge > THUMB_EDGE) {
                            val scale = THUMB_EDGE.toDouble() / edge
                            val scaled = Bitmap.createScaledBitmap(decoded, max(1, (decoded.width * scale).roundToInt()), max(1, (decoded.height * scale).roundToInt()), true)
                            if (scaled !== decoded) decoded.recycle()
                            scaled
                        } else decoded
                    }
                }
            } catch (error: Throwable) {
                throw FileNotFoundException(error.message ?: "缩略图生成失败")
            }
            val partial = File(target.path + ".part")
            try {
                FileOutputStream(partial).use { out ->
                    if (!bitmap.compress(webpFormat(), QUALITY, out)) throw IOException("缩略图压缩失败")
                }
                Os.rename(partial.path, target.path)
            } catch (error: Throwable) {
                partial.delete()
                throw FileNotFoundException(error.message ?: "缩略图写入失败")
            } finally {
                bitmap.recycle()
            }
            target
        }

        fun prepare(context: Context, uris: List<Uri>): JSObject {
            val result = JSArray()
            var firstError: String? = null
            for (uri in uris) {
                try {
                    if (uri.scheme != "content") throw IOException("图片来源不正确")
                    checkSize(context, uri)
                    val check = synchronized(codecLock) { decode(context, uri, THUMB_EDGE) }
                    val valid = check.width > 0 && check.height > 0
                    check.recycle()
                    if (!valid) throw IOException("图片格式不支持或文件损坏")
                    val token = UUID.randomUUID().toString()
                    synchronized(drafts) { drafts[token] = uri }
                    result.put(JSObject().apply {
                        put("token", token)
                        put("thumbUri", buildUri(context, "draft", token, "thumb.webp"))
                        put("fullUri", buildUri(context, "draft", token, "full.webp"))
                    })
                } catch (error: Throwable) {
                    if (firstError == null) {
                        firstError = if (error is OutOfMemoryError) "图片处理内存不足"
                        else error.message ?: "图片格式不支持或文件损坏"
                    }
                }
            }
            return JSObject().apply {
                put("images", result)
                if (firstError != null) put("error", firstError)
            }
        }

        fun encode(context: Context, token: String, outputLimit: Int = OUTPUT_LIMIT): String = synchronized(codecLock) {
            val uri = draftUri(token)
            val bitmap = try {
                decode(context, uri, IMAGE_EDGE)
            } catch (error: OutOfMemoryError) {
                throw IOException("图片处理内存不足", error)
            }
            try {
                val raw = ByteArrayOutputStream()
                var overflow = false
                val limited = object : OutputStream() {
                    var count = 0
                    override fun write(b: Int) {
                        if (count + 1 > outputLimit) {
                            overflow = true
                            throw IOException("单张图片处理结果过大，请缩小图片")
                        }
                        raw.write(b)
                        count++
                    }
                    override fun write(b: ByteArray, off: Int, len: Int) {
                        if (count + len > outputLimit) {
                            overflow = true
                            throw IOException("单张图片处理结果过大，请缩小图片")
                        }
                        raw.write(b, off, len)
                        count += len
                    }
                }
                val ok = try {
                    bitmap.compress(webpFormat(), QUALITY, limited)
                } finally {
                    if (overflow) throw IOException("单张图片处理结果过大，请缩小图片")
                }
                if (!ok) throw IOException("图片压缩失败")
                Base64.encodeToString(raw.toByteArray(), Base64.NO_WRAP)
            } finally {
                bitmap.recycle()
            }
        }
    }
}

@CapacitorPlugin(name = "Images")
class ImagesPlugin : Plugin() {
    private val queue = Executors.newSingleThreadExecutor()
    @Volatile private var picking = false

    @PluginMethod
    fun authority(call: PluginCall) {
        call.resolve(JSObject().put("authority", ImageProvider.authority(context)))
    }

    @PluginMethod
    fun pick(call: PluginCall) {
        synchronized(this) {
            if (picking) {
                call.reject("图片选择正在进行中")
                return
            }
            picking = true
        }
        try {
            val intent = ActivityResultContracts.PickMultipleVisualMedia().createIntent(
                context,
                PickVisualMediaRequest.Builder()
                    .setMediaType(ActivityResultContracts.PickVisualMedia.ImageOnly)
                    .build(),
            )
            startActivityForResult(call, intent, "imagesPicked")
        } catch (error: Throwable) {
            synchronized(this) { picking = false }
            call.reject(error.message ?: "无法打开相册")
        }
    }

    @ActivityCallback
    private fun imagesPicked(call: PluginCall?, result: ActivityResult) {
        synchronized(this) { picking = false }
        if (call == null) return
        val intent = result.data
        if (result.resultCode != Activity.RESULT_OK || intent == null) {
            call.resolve(JSObject().put("images", JSArray()))
            return
        }
        val uris = ArrayList<Uri>()
        val clip = intent.clipData
        if (clip != null) {
            for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let(uris::add)
        } else {
            intent.data?.let(uris::add)
        }
        queue.execute {
            try {
                call.resolve(ImageProvider.prepare(context, uris))
            } catch (error: Throwable) {
                call.reject(error.message ?: "图片准备失败")
            }
        }
    }

    @PluginMethod
    fun encode(call: PluginCall) {
        val token = call.getString("token")
        if (token.isNullOrEmpty()) {
            call.reject("缺少图片标识")
            return
        }
        queue.execute {
            try {
                call.resolve(JSObject().put("base64", ImageProvider.encode(context, token)))
            } catch (error: Throwable) {
                call.reject(error.message ?: "图片处理失败")
            }
        }
    }

    @PluginMethod
    fun release(call: PluginCall) {
        val arr = call.getArray("tokens") ?: JSArray()
        val tokens = ArrayList<String>(arr.length())
        for (i in 0 until arr.length()) arr.optString(i).takeIf { it.isNotEmpty() }?.let(tokens::add)
        ImageProvider.release(tokens)
        call.resolve()
    }

    @PluginMethod
    fun clearCache(call: PluginCall) {
        queue.execute {
            File(context.cacheDir, "thumbs").deleteRecursively()
            call.resolve()
        }
    }
}
