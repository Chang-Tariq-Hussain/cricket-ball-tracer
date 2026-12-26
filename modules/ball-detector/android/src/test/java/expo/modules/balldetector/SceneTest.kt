package expo.modules.balldetector

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.util.Random

class SceneTest {
  private fun texture(dx: Int, dy: Int): Gray {
    val random = Random(1)
    val world = IntArray(200 * 140) { random.nextInt(256) }
    return Gray(160, 100, IntArray(160 * 100) { world[(it / 160 + 20 - dy) * 200 + (it % 160 + 20 - dx)] })
  }

  @Test fun findsTheCameraShiftAndOnlyNewThingsCountAsChanged() {
    val previous = texture(0, 0)
    val current = texture(4, -3)
    assertEquals(Pair(4, -3), Motion.shift(previous, current))
    for (y in 40 until 50) for (x in 40 until 50) current.values[y * 160 + x] = 255
    val still = Motion.change(previous, current, Pair(4, -3), listOf(0.6, 0.6, 0.05, 0.05))
    val arrived = Motion.change(previous, current, Pair(4, -3), listOf(0.25, 0.4, 0.0625, 0.1))
    assertEquals(0.0, still, 1e-9)
    assertTrue(arrived > 0.5)
  }

  @Test fun posePointsAreMappedOutOfThePadding() {
    val row = FloatArray(56)
    row[0] = 0.25f
    row[1] = 0.5f
    row[55] = 0.9f
    val person = PoseEngine.decode(arrayOf(row, FloatArray(56)), 1f, 0.5f).single()
    assertEquals(0.5f, person.keypoints[0])
    assertEquals(0.5f, person.keypoints[1])
  }
}
