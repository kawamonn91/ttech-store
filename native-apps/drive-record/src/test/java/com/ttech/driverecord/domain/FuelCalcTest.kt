package com.ttech.driverecord.domain

import com.ttech.track.domain.TrackPoint
import kotlinx.serialization.encodeToString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val M_PER_DEG = 111_195.08

private fun fuel(timeMs: Long, liters: Double, price: Double = 170.0) =
    FuelEntry(id = timeMs.toString(), timeMs = timeMs, liters = liters, pricePerLiter = price)

private fun drive(id: String, startMs: Long, endMs: Long, distanceM: Double) =
    DriveSummary(id = id, startTimeMs = startMs, endTimeMs = endMs, distanceM = distanceM, finished = true)

/** 1秒ごとに真北へ [stepM] ずつ進む点の列 */
private fun straight(startMs: Long, seconds: Int, stepM: Double): List<TrackPoint> =
    List(seconds + 1) { i -> TrackPoint(timeMs = startMs + i * 1000L, lat = 35.0 + i * stepM / M_PER_DEG, lon = 139.0) }

class FuelCalcTest {
    @Test
    fun `最初の給油は距離と燃費が無い`() {
        val list = FuelCalc.intervals(listOf(fuel(1000, 30.0))) { _, _ -> 999.0 }
        assertEquals(1, list.size)
        assertNull(list[0].previous)
        assertNull(list[0].distanceM)
        assertNull(list[0].kmPerLiter)
    }

    @Test
    fun `2回目の給油から、前回からの距離と燃費を出す(新しい順)`() {
        val entries = listOf(fuel(1000, 30.0), fuel(3000, 25.0, price = 160.0), fuel(2000, 40.0))
        val list = FuelCalc.intervals(entries) { from, to -> (to - from) * 300.0 } // 1000ms ごとに 300km
        assertEquals(listOf(3000L, 2000L, 1000L), list.map { it.entry.timeMs })
        // 2000 の給油: 前回(1000)から 300km、40L → 7.5km/L
        assertEquals(300_000.0, list[1].distanceM!!, 1e-6)
        assertEquals(7.5, list[1].kmPerLiter!!, 1e-9)
        // 3000 の給油: 300km、25L → 12km/L、金額 4000円 → 13.33円/km
        assertEquals(12.0, list[0].kmPerLiter!!, 1e-9)
        assertEquals(4000.0 / 300.0, list[0].yenPerKm!!, 1e-9)
        // 平均: 600km ÷ 65L
        assertEquals(600.0 / 65.0, FuelCalc.averageKmPerLiter(list)!!, 1e-9)
    }

    @Test
    fun `平均燃費は2回目以降が無ければ出さない`() {
        assertNull(FuelCalc.averageKmPerLiter(FuelCalc.intervals(listOf(fuel(1, 10.0))) { _, _ -> 0.0 }))
    }

    @Test
    fun `給油の間にまるごと入るドライブは、距離をそのまま足す`() {
        val drives = listOf(
            drive("a", 1_000, 2_000, 10_000.0),
            drive("b", 3_000, 4_000, 5_000.0),
            drive("before", 0, 500, 7_000.0),
            drive("after", 6_000, 7_000, 7_000.0),
        )
        val d = FuelCalc.distanceBetween(drives, 900, 5_000) { error("点は読まない") }
        assertEquals(15_000.0, d, 1e-9)
    }

    @Test
    fun `ドライブの途中で給油したときは、区間の中の割合で按分する`() {
        // 100秒、毎秒10m。記録上の距離は 1000m。60秒の時点で給油
        val points = straight(0, 100, 10.0)
        val drives = listOf(drive("x", 0, 100_000, 1_000.0))
        val before = FuelCalc.distanceBetween(drives, -1, 60_000) { points }
        val after = FuelCalc.distanceBetween(drives, 60_000, Long.MAX_VALUE) { points }
        assertEquals(600.0, before, 1.0)
        assertEquals(400.0, after, 1.0)
        assertEquals(1_000.0, before + after, 1e-6)
    }

    @Test
    fun `保存形式は読み書きで変わらない`() {
        val e = FuelEntry(id = "1", timeMs = 1, liters = 32.5, pricePerLiter = 168.0, lat = 35.1, lon = 139.2, placeLabel = "会津若松市")
        val list = DriveJson.decodeFromString<List<FuelEntry>>(DriveJson.encodeToString(listOf(e)))
        assertEquals(listOf(e), list)
        assertEquals(5460.0, e.totalYen, 1e-9)
    }
}
