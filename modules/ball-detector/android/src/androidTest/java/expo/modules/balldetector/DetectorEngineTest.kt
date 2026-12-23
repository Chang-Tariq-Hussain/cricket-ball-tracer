package expo.modules.balldetector

import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.math.abs

/**
 * Runs real LiteRT inference on a general-purpose COCO model, to prove that loading,
 * preprocessing and decoding match the Python reference. It says nothing about cricket balls.
 */
@RunWith(AndroidJUnit4::class)
class DetectorEngineTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()

  private fun asset(name: String): File {
    val file = File(instrumentation.targetContext.cacheDir, name)
    instrumentation.context.assets.open(name).use { input -> file.outputStream().use { input.copyTo(it) } }
    return file
  }

  @Test fun matchesThePythonReferenceDetections() {
    DetectorEngine(asset("pipeline-test-coco.tflite")).use { engine ->
      assertEquals(416, engine.inputSize)
      assertEquals(80, engine.classCount)
      val image = asset("pipeline-test.jpg")
      val started = System.nanoTime()
      val result = engine.detect(image, 0.3f, 1)
      Log.i("BallDetectorTest", "first run ${(System.nanoTime() - started) / 1e6} ms: ${result.detections}")
      // COCO ids: dog, bicycle, car. Boxes from ml/contract.py on the same model and image.
      expect(result, 16, 133f, 207f, 326f, 543f)
      expect(result, 1, 52f, 137f, 572f, 424f)
      expect(result, 2, 466f, 78f, 692f, 171f)

      val tiled = engine.detect(image, 0.3f, 2)
      assertTrue(tiled.detections.any { it.classIndex == 16 })
    }
  }

  private fun expect(result: ImageResult, classIndex: Int, left: Float, top: Float, right: Float, bottom: Float) {
    val found = result.detections.filter { it.classIndex == classIndex }
    assertTrue(
      "class $classIndex not found near the reference box: ${result.detections}",
      found.any {
        abs(it.left - left) < 12 && abs(it.top - top) < 12 && abs(it.right - right) < 12 && abs(it.bottom - bottom) < 12
      }
    )
  }

  @Test fun rejectsAFileThatIsNotAModel() {
    val error = assertThrows(DetectorException::class.java) { DetectorEngine(asset("pipeline-test.jpg")) }
    assertEquals("ERR_MODEL", error.reason)
  }
}
