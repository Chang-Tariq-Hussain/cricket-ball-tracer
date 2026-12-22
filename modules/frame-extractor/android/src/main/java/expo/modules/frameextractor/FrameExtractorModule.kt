package expo.modules.frameextractor

import android.net.Uri
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.withContext
import java.io.File

class FrameExtractorModule : Module() {
  // One thread: decoding never runs concurrently and never blocks other modules.
  @OptIn(ExperimentalCoroutinesApi::class)
  private val decoding = Dispatchers.IO.limitedParallelism(1)
  private val sessions = HashMap<Int, DecodeSession>()
  private var nextSessionId = 1

  private val context get() = requireNotNull(appContext.reactContext) { "React context is not available" }

  private suspend fun <T> decode(block: () -> T): T = withContext(decoding) {
    try {
      block()
    } catch (error: FrameExtractionException) {
      throw CodedException(error.reason, error.message, error)
    } catch (error: OutOfMemoryError) {
      throw CodedException("ERR_MEMORY", "Not enough memory. Try a smaller frame size.", null)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("FrameExtractor")

    AsyncFunction("inspect") Coroutine { uri: String ->
      decode {
        val info = VideoSource.inspect(context, Uri.parse(uri))
        mapOf(
          "width" to info.width,
          "height" to info.height,
          "rotation" to info.rotation,
          "mimeType" to info.mimeType,
          "timestampsUs" to info.timestampsUs.map { it.toDouble() }
        )
      }
    }

    AsyncFunction("open") Coroutine { uri: String, targetsUs: List<Double>, directory: String, maxDimension: Int ->
      decode {
        val path = requireNotNull(Uri.parse(directory).path) { "Invalid folder" }
        // Only one decoder at a time.
        closeAll()
        val id = nextSessionId++
        sessions[id] = DecodeSession(
          context, Uri.parse(uri), targetsUs.map { it.toLong() }.toLongArray(), File(path), maxDimension
        )
        id
      }
    }

    AsyncFunction("nextBatch") Coroutine { id: Int, limit: Int ->
      decode {
        val session = sessions[id]
          ?: throw FrameExtractionException("ERR_SESSION", "The extraction session ended.")
        session.nextBatch(limit).map {
          mapOf(
            "timestampUs" to it.timestampUs.toDouble(),
            "uri" to it.path?.let { path -> Uri.fromFile(File(path)).toString() },
            "width" to it.width,
            "height" to it.height,
            "error" to it.error
          )
        }
      }
    }

    AsyncFunction("close") Coroutine { id: Int ->
      decode { sessions.remove(id)?.close() }
    }

    OnDestroy { closeAll() }
  }

  private fun closeAll() {
    sessions.values.forEach { it.close() }
    sessions.clear()
  }
}
