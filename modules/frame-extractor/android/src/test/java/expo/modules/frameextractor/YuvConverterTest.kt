package expo.modules.frameextractor

import org.junit.Assert.assertEquals
import org.junit.Test

class YuvConverterTest {
  /** 4x2 image, limited range, neutral chroma; top-left pixel is white, the rest black. */
  private fun image(): YuvImage {
    val y = ByteArray(8) { 16 }
    y[0] = 235.toByte()
    val chroma = ByteArray(2) { 128.toByte() }
    return YuvImage(Plane(y, 4, 1), Plane(chroma, 2, 1), Plane(chroma, 2, 1), 0, 0, 4, 2)
  }

  private fun whiteAt(rotation: Int): Pair<Int, Int> {
    val size = YuvConverter.outputSize(4, 2, rotation, 0)
    val pixels = YuvConverter.toArgb(image(), rotation, size, ColorStandard.BT601, false)
    val index = pixels.indexOfFirst { it == -1 }
    return index % size.width to index / size.width
  }

  @Test fun rotationMovesTheCorner() {
    assertEquals(0 to 0, whiteAt(0))
    assertEquals(1 to 0, whiteAt(90))
    assertEquals(3 to 1, whiteAt(180))
    assertEquals(0 to 3, whiteAt(270))
  }

  @Test fun outputSizeKeepsAspectRatio() {
    assertEquals(Size(1280, 720), YuvConverter.outputSize(3840, 2160, 0, 1280))
    assertEquals(Size(720, 1280), YuvConverter.outputSize(1920, 1080, 90, 1280))
    assertEquals(Size(640, 480), YuvConverter.outputSize(640, 480, 0, 1280))
    assertEquals(Size(3840, 2160), YuvConverter.outputSize(3840, 2160, 0, 0))
  }
}
