package expo.modules.frameextractor

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.math.abs

/** Runs the real MediaExtractor and MediaCodec against small generated clips. */
@RunWith(AndroidJUnit4::class)
class FrameExtractionTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context = instrumentation.targetContext
  private val work = File(context.cacheDir, "frame-test")

  @Before fun clean() {
    work.deleteRecursively()
    work.mkdirs()
  }

  private fun video(name: String): Uri {
    val file = File(work, name)
    instrumentation.context.assets.open(name).use { input -> file.outputStream().use { input.copyTo(it) } }
    return Uri.fromFile(file)
  }

  private fun extract(uri: Uri, targets: LongArray, batch: Int = 4, max: Int = 0, folder: String = "out"): List<SavedFrame> =
    DecodeSession(context, uri, targets, File(work, folder), max).use { session ->
      val all = ArrayList<SavedFrame>()
      while (!session.finished) {
        val next = session.nextBatch(batch)
        assertTrue("batch must be bounded", next.size in 1..batch)
        all.addAll(next)
      }
      all
    }

  private fun bitmap(frame: SavedFrame): Bitmap {
    assertNull(frame.error)
    return BitmapFactory.decodeFile(frame.path!!)
  }

  private fun brightness(frame: SavedFrame, x: Double = 0.5, y: Double = 0.5): Int {
    val image = bitmap(frame)
    return Color.green(image.getPixel((image.width * x).toInt(), (image.height * y).toInt()))
  }

  /** Frame n of the 30 fps clip was encoded with luma 16 + 18n. */
  private fun expectedGrey(n: Int) = (n * 18 * 255) / 219

  private fun assertTimes(expected: LongArray, actual: LongArray) {
    assertEquals(expected.size, actual.size)
    expected.indices.forEach { assertTrue("frame $it: ${actual[it]}", abs((actual[it] - actual[0]) - expected[it]) <= 100) }
  }

  @Test fun readsEveryTimestampInPresentationOrder() {
    val info = VideoSource.inspect(context, video("cfr30_720p.mp4"))
    assertEquals(1280, info.width)
    assertEquals(720, info.height)
    assertTimes(LongArray(12) { Math.round(it * 1_000_000.0 / 30) }, info.timestampsUs)
  }

  @Test fun keepsVariableFrameRateTimestamps() {
    val uri = video("vfr.mp4")
    val info = VideoSource.inspect(context, uri)
    assertTimes(longArrayOf(0, 10_000, 50_000, 60_000, 200_000, 233_000, 500_000, 900_000), info.timestampsUs)
    val frames = extract(uri, info.timestampsUs)
    assertEquals(info.timestampsUs.toList(), frames.map { it.timestampUs })
    assertTrue(frames.all { it.error == null })
  }

  @Test fun extractsTheCorrectPictureForEveryFrame() {
    val uri = video("cfr30_720p.mp4")
    val frames = extract(uri, VideoSource.inspect(context, uri).timestampsUs)
    assertEquals(12, frames.size)
    frames.forEachIndexed { n, frame ->
      assertEquals(1280, frame.width)
      assertEquals(720, frame.height)
      assertTrue("frame $n was ${brightness(frame)}", abs(brightness(frame) - expectedGrey(n)) <= 8)
    }
  }

  @Test fun extractsSampledFramesAndRecoversFromTheMiddle() {
    val uri = video("cfr30_720p.mp4")
    val times = VideoSource.inspect(context, uri).timestampsUs
    val picks = listOf(2, 7, 11)
    val first = extract(uri, picks.map { times[it] }.toLongArray(), batch = 1)
    picks.zip(first).forEach { (n, frame) -> assertTrue(abs(brightness(frame) - expectedGrey(n)) <= 8) }

    // A new session for only the remaining frames, as after a pause or app restart.
    val resumed = extract(uri, longArrayOf(times[9], times[10]), folder = "resumed")
    assertTrue(abs(brightness(resumed[0]) - expectedGrey(9)) <= 8)
    assertTrue(abs(brightness(resumed[1]) - expectedGrey(10)) <= 8)
  }

  @Test fun reportsATimestampThatDoesNotExist() {
    val uri = video("cfr30_720p.mp4")
    val times = VideoSource.inspect(context, uri).timestampsUs
    val frames = extract(uri, longArrayOf(times[1], times[1] + 5, times[3]))
    assertNull(frames[0].error)
    assertNotNull(frames[1].error)
    assertTrue(abs(brightness(frames[2]) - expectedGrey(3)) <= 8)
  }

  @Test fun stoppingPartWayLeavesOnlyCompleteFiles() {
    val uri = video("cfr30_720p.mp4")
    val folder = File(work, "cancelled")
    val session = DecodeSession(context, uri, VideoSource.inspect(context, uri).timestampsUs, folder, 0)
    session.nextBatch(3)
    session.close()
    session.close()
    assertEquals(3, folder.listFiles()!!.count { it.name.endsWith(".jpg") })
    assertEquals(3, folder.listFiles()!!.size)
  }

  @Test fun appliesRotationForPortraitVideo() {
    val landscape = video("half60.mp4")
    val wide = extract(landscape, longArrayOf(VideoSource.inspect(context, landscape).timestampsUs[0]))[0]
    assertEquals(640 to 360, wide.width to wide.height)
    assertTrue(brightness(wide, x = 0.25) > 220)
    assertTrue(brightness(wide, x = 0.75) < 35)

    val portrait = video("portrait.mp4")
    val info = VideoSource.inspect(context, portrait)
    assertEquals(90, info.rotation)
    val tall = extract(portrait, longArrayOf(info.timestampsUs[0]), folder = "portrait")[0]
    assertEquals(360 to 640, tall.width to tall.height)
    assertTrue(brightness(tall, y = 0.25) > 220)
    assertTrue(brightness(tall, y = 0.75) < 35)
  }

  @Test fun scalesLargeVideosKeepingAspectRatio() {
    for (name in listOf("hd1080.mp4", "uhd4k.mp4")) {
      val uri = video(name)
      val frame = extract(uri, longArrayOf(VideoSource.inspect(context, uri).timestampsUs[0]), max = 1280, folder = "scaled-$name")[0]
      assertEquals(name, 1280 to 720, frame.width to frame.height)
    }
    val uri = video("uhd4k.mp4")
    val first = longArrayOf(VideoSource.inspect(context, uri).timestampsUs[0])
    val red = bitmap(extract(uri, first, max = 640, folder = "red")[0]).getPixel(320, 180)
    assertTrue(Color.red(red) > 200 && Color.green(red) < 50 && Color.blue(red) < 50)
  }

  @Test fun rejectsInvalidAndMissingFiles() {
    for (uri in listOf(video("broken.mp4"), Uri.fromFile(File(work, "absent.mp4")))) {
      try {
        VideoSource.inspect(context, uri)
        fail("expected an error for $uri")
      } catch (error: FrameExtractionException) {
        assertTrue(error.message!!.isNotBlank())
      }
    }
  }
}
