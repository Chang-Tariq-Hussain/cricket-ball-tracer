package expo.modules.balldetector

import android.net.Uri
import android.os.Build
import android.os.Debug
import android.os.SystemClock
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.withContext
import java.io.File

class BallDetectorModule : Module() {
  // One thread off the UI: the interpreter is not thread safe.
  @OptIn(ExperimentalCoroutinesApi::class)
  private val inference = Dispatchers.Default.limitedParallelism(1)
  private var engine: DetectorEngine? = null
  private var scene: SceneAnalyzer? = null

  private fun closeScene() {
    scene?.close()
    scene = null
  }

  private suspend fun <T> infer(block: () -> T): T = withContext(inference) {
    try {
      block()
    } catch (error: DetectorException) {
      throw CodedException(error.reason, error.message, error)
    } catch (error: OutOfMemoryError) {
      throw CodedException("ERR_MEMORY", "Not enough memory to run detection.", null)
    } catch (error: RuntimeException) {
      throw CodedException("ERR_INFERENCE", "The model failed to run.", error)
    }
  }

  private fun file(uri: String) = File(requireNotNull(Uri.parse(uri).path) { "Invalid path" })

  override fun definition() = ModuleDefinition {
    Name("BallDetector")

    AsyncFunction("load") Coroutine { modelUri: String ->
      infer {
        engine?.close()
        engine = null
        val loaded = DetectorEngine(file(modelUri))
        engine = loaded
        mapOf("inputSize" to loaded.inputSize, "classCount" to loaded.classCount)
      }
    }

    AsyncFunction("detect") Coroutine { imageUri: String, minScore: Double, grid: Int, area: List<Double> ->
      infer {
        val current = engine ?: throw DetectorException("ERR_NOT_LOADED", "The model is not loaded.")
        val started = SystemClock.elapsedRealtimeNanos()
        val result = current.detect(file(imageUri), minScore.toFloat(), grid, area)
        mapOf(
          "latencyMs" to (SystemClock.elapsedRealtimeNanos() - started) / 1e6,
          // Normalised to the frame, so results do not depend on the extraction size.
          "objects" to result.detections.map {
            mapOf(
              "classIndex" to it.classIndex,
              "score" to it.score.toDouble(),
              "x" to (it.left / result.width).toDouble(),
              "y" to (it.top / result.height).toDouble(),
              "width" to ((it.right - it.left) / result.width).toDouble(),
              "height" to ((it.bottom - it.top) / result.height).toDouble()
            )
          }
        )
      }
    }

    AsyncFunction("analyze") Coroutine { imageUri: String, previousUri: String?, boxes: List<List<Double>> ->
      infer {
        val assets = requireNotNull(appContext.reactContext) { "No context" }.assets
        val analyzer = scene ?: SceneAnalyzer(assets).also { scene = it }
        val started = SystemClock.elapsedRealtimeNanos()
        val result = analyzer.analyze(file(imageUri), previousUri?.let { file(it) }, boxes)
        mapOf(
          "latencyMs" to (SystemClock.elapsedRealtimeNanos() - started) / 1e6,
          "people" to result.people.map { person ->
            mapOf(
              "score" to person.score.toDouble(),
              "box" to person.box.map { it.toDouble() },
              "keypoints" to person.keypoints.map { it.toDouble() }
            )
          },
          "poseMs" to result.poseMs,
          "shift" to listOf(result.shiftX, result.shiftY),
          "motion" to result.motion
        )
      }
    }

    AsyncFunction("memory") {
      val info = Debug.MemoryInfo()
      Debug.getMemoryInfo(info)
      mapOf(
        "usedMb" to info.totalPss / 1024.0,
        "device" to "${Build.MANUFACTURER} ${Build.MODEL}, Android ${Build.VERSION.RELEASE}",
        "emulator" to (Build.HARDWARE == "ranchu" || Build.HARDWARE == "goldfish")
      )
    }

    AsyncFunction("release") Coroutine { ->
      infer {
        engine?.close()
        engine = null
        closeScene()
      }
    }

    OnDestroy {
      closeScene()
      engine?.close()
      engine = null
    }
  }
}
