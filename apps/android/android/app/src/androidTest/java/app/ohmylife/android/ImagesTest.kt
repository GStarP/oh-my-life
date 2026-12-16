package app.ohmylife.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.media.ExifInterface
import android.net.Uri
import android.util.Base64
import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.util.Locale
import java.util.Random
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class ImagesTest {
    private lateinit var context: Context

    @Before
    fun setup() {
        context = InstrumentationRegistry.getInstrumentation().targetContext
        assertTrue("必须在独立测试包运行", context.packageName.endsWith(".uitest"))
        ImageProvider.clear()
    }

    private fun tempFile(name: String): File {
        val dir = File(context.cacheDir, "images").apply { mkdirs() }
        return File(dir, name)
    }

    private fun contentUri(file: File): Uri =
        FileProvider.getUriForFile(context, context.packageName + ".fileprovider", file)

    private fun imageFiles(): Set<String> =
        File(context.filesDir, "life/images").list()?.toSet() ?: emptySet()

    private fun decodeUri(uri: String): Bitmap {
        val bitmap = context.contentResolver.openInputStream(Uri.parse(uri))?.use {
            BitmapFactory.decodeStream(it)
        }
        assertNotNull("无法读取预览流: $uri", bitmap)
        return bitmap!!
    }

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes)
            .joinToString("") { String.format(Locale.ROOT, "%02x", it.toInt() and 0xff) }

    @Test
    fun rotatedPhotoPreviewEncodeAndConcurrency() {
        val original = tempFile("test-rot-${UUID.randomUUID()}.jpg")
        val before = imageFiles()
        try {
            val fixture = Bitmap.createBitmap(4000, 3000, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(fixture)
            val paint = Paint()
            val random = Random(42)
            for (y in 0 until 3000 step 8) {
                for (x in 0 until 4000 step 8) {
                    val a = random.nextInt(128)
                    val b = random.nextInt(128)
                    val c = 180 + random.nextInt(75)
                    paint.color = if (x < 2000) Color.rgb(c, a, b) else Color.rgb(a, b, c)
                    canvas.drawRect(x.toFloat(), y.toFloat(), (x + 8).toFloat(), (y + 8).toFloat(), paint)
                }
            }
            FileOutputStream(original).use { assertTrue(fixture.compress(Bitmap.CompressFormat.JPEG, 97, it)) }
            fixture.recycle()

            val exif = ExifInterface(original.path)
            exif.setAttribute(ExifInterface.TAG_ORIENTATION, "6")
            exif.saveAttributes()

            val prepared = ImageProvider.prepare(context, listOf(contentUri(original)))
            val items = prepared.getJSONArray("images")
            assertEquals(1, items.length())
            val draft = items.getJSONObject(0)
            val token = draft.getString("token")
            val thumbUri = draft.getString("thumbUri")
            val fullUri = draft.getString("fullUri")

            assertEquals("image/webp", context.contentResolver.getType(Uri.parse(thumbUri)))
            assertEquals("image/webp", context.contentResolver.getType(Uri.parse(fullUri)))

            val thumb = decodeUri(thumbUri)
            assertEquals(240, thumb.width)
            assertEquals(320, thumb.height)
            thumb.recycle()

            val full = decodeUri(fullUri)
            assertEquals(1536, full.width)
            assertEquals(2048, full.height)
            full.recycle()
            assertEquals("预览不应写入正式图片目录", before, imageFiles())

            // 未读完的预览管道不得阻塞保存编码
            val encoder = Executors.newSingleThreadExecutor()
            val base64 = try {
                context.contentResolver.openInputStream(Uri.parse(fullUri))!!.use { unread ->
                    var waited = 0
                    while (unread.available() == 0 && waited < 200) {
                        Thread.sleep(10)
                        waited++
                    }
                    assertTrue("预览管道应已开始输出", unread.available() > 0)
                    encoder.submit<String> { ImageProvider.encode(context, token) }.get(10, TimeUnit.SECONDS)
                }
            } finally {
                encoder.shutdown()
                encoder.awaitTermination(10, TimeUnit.SECONDS)
            }

            val bytes = Base64.decode(base64, Base64.DEFAULT)
            assertTrue(bytes.size > 65536)
            assertEquals("RIFF", String(bytes, 0, 4))
            assertEquals("WEBP", String(bytes, 8, 4))

            // 草稿编码可重试
            assertEquals(base64, ImageProvider.encode(context, token))

            val body = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)!!
            assertEquals(1536, body.width)
            assertEquals(2048, body.height)
            assertTrue(Color.red(body.getPixel(768, 512)) > Color.blue(body.getPixel(768, 512)))
            assertTrue(Color.blue(body.getPixel(768, 1536)) > Color.red(body.getPixel(768, 1536)))
            body.recycle()

            // 释放草稿后无法再读
            ImageProvider.release(listOf(token))
            try {
                context.contentResolver.openInputStream(Uri.parse(thumbUri))
                fail("释放后不应仍可读取草稿")
            } catch (_: FileNotFoundException) {}
        } finally {
            original.delete()
            ImageProvider.clear()
        }
        assertEquals(before, imageFiles())
    }

    @Test
    fun rejectsCorruptOversizedAndOutputLimit() {
        val svg = tempFile("bad-${UUID.randomUUID()}.svg")
        val huge = tempFile("huge-${UUID.randomUUID()}.jpg")
        val good = tempFile("good-${UUID.randomUUID()}.png")
        val before = imageFiles()
        try {
            svg.writeText("<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"10\" height=\"10\"></svg>")
            val badResult = ImageProvider.prepare(context, listOf(contentUri(svg)))
            assertEquals(0, badResult.getJSONArray("images").length())
            assertEquals("图片格式不支持或文件损坏", badResult.getString("error"))

            // 64 MiB + 1 B 稀疏文件
            RandomAccessFile(huge, "rw").use { it.setLength(ImageProvider.SOURCE_LIMIT + 1) }
            val hugeResult = ImageProvider.prepare(context, listOf(contentUri(huge)))
            assertEquals(0, hugeResult.getJSONArray("images").length())
            assertEquals("单张图片过大，请先缩小图片", hugeResult.getString("error"))

            // 混合批次：好图保留、坏图拒绝
            val bmp = Bitmap.createBitmap(600, 400, Bitmap.Config.ARGB_8888)
            Canvas(bmp).drawColor(Color.rgb(40, 120, 200))
            FileOutputStream(good).use { assertTrue(bmp.compress(Bitmap.CompressFormat.PNG, 100, it)) }
            bmp.recycle()

            val mixed = ImageProvider.prepare(context, listOf(contentUri(good), contentUri(svg)))
            assertEquals(1, mixed.getJSONArray("images").length())
            assertEquals("图片格式不支持或文件损坏", mixed.getString("error"))
            val token = mixed.getJSONArray("images").getJSONObject(0).getString("token")

            // 输出超限拒绝且草稿仍可重试
            try {
                ImageProvider.encode(context, token, outputLimit = 128)
                fail("超出输出上限时应报错")
            } catch (error: IOException) {
                assertEquals("单张图片处理结果过大，请缩小图片", error.message)
            }
            val retried = ImageProvider.encode(context, token)
            assertTrue(retried.isNotEmpty())
        } finally {
            svg.delete()
            huge.delete()
            good.delete()
            ImageProvider.clear()
        }
        assertEquals(before, imageFiles())
    }

    @Test
    fun savedExtensionlessImageServesThumbAndFull() {
        val sample = tempFile("saved-src-${UUID.randomUUID()}.png")
        var savedFile: File? = null
        var thumbCache: File? = null
        try {
            val bmp = Bitmap.createBitmap(800, 600, Bitmap.Config.ARGB_8888)
            Canvas(bmp).drawColor(Color.rgb(30, 180, 90))
            FileOutputStream(sample).use { assertTrue(bmp.compress(Bitmap.CompressFormat.PNG, 100, it)) }
            bmp.recycle()

            val prepared = ImageProvider.prepare(context, listOf(contentUri(sample)))
            val token = prepared.getJSONArray("images").getJSONObject(0).getString("token")
            val bytes = Base64.decode(ImageProvider.encode(context, token), Base64.DEFAULT)
            val hash = sha256(bytes)

            val dir = File(context.filesDir, "life/images").apply { mkdirs() }
            savedFile = File(dir, hash).apply { writeBytes(bytes) }
            thumbCache = File(context.cacheDir, "thumbs/$hash.webp").apply { delete() }

            val auth = ImageProvider.authority(context)
            val thumbUri = "content://$auth/saved/$hash/thumb.webp"
            val fullUri = "content://$auth/saved/$hash/full.webp"
            assertEquals("image/webp", context.contentResolver.getType(Uri.parse(thumbUri)))
            assertEquals("image/webp", context.contentResolver.getType(Uri.parse(fullUri)))

            val thumb = decodeUri(thumbUri)
            assertEquals(320, thumb.width)
            assertEquals(240, thumb.height)
            thumb.recycle()
            assertTrue(thumbCache!!.isFile)

            val full = decodeUri(fullUri)
            assertEquals(800, full.width)
            assertEquals(600, full.height)
            full.recycle()

            // 删除原图后不能再返回陈旧缩略图缓存
            assertTrue(savedFile!!.delete())
            try {
                context.contentResolver.openInputStream(Uri.parse(thumbUri))
                fail("原图缺失时应抛出 FileNotFoundException")
            } catch (_: FileNotFoundException) {}
            assertTrue(!thumbCache!!.exists())
        } finally {
            sample.delete()
            savedFile?.delete()
            thumbCache?.delete()
            ImageProvider.clear()
        }
    }
}
