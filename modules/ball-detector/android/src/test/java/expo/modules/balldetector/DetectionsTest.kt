package expo.modules.balldetector

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class DetectionsTest {
  @Test fun decodesBackToImagePixelsAndTileOffsets() {
    val output = floatArrayOf(50f, 25f, 20f, 10f, 0.9f, 0f, 1f, 0f)
    val found = Detections.decode(output, 8, 0.5f, Region(100, 40, 200, 100), 0.1f).single()
    assertEquals(1, found.classIndex)
    assertEquals(listOf(180f, 80f, 220f, 100f), listOf(found.left, found.top, found.right, found.bottom))
  }

  @Test fun suppressesOverlappingBoxes() {
    val a = Detection(0, 0.9f, 0f, 0f, 10f, 10f)
    val kept = Detections.suppress(listOf(a.copy(score = 0.5f, left = 1f), a, a.copy(left = 50f, right = 60f)))
    assertEquals(2, kept.size)
    assertEquals(0.9f, kept[0].score)
  }

  @Test fun tilesCoverTheImageWithOverlap() {
    assertEquals(1, Detections.regions(1280, 720, 1).size)
    for (grid in 2..3) {
      val tiles = Detections.regions(1280, 720, grid).drop(1)
      assertEquals(grid * grid, tiles.size)
      assertEquals(1280, tiles.maxOf { it.left + it.width })
      assertEquals(720, tiles.maxOf { it.top + it.height })
      assertTrue(tiles[0].width > tiles[1].left)
    }
  }
}
