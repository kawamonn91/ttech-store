package com.ttech.driverecord.domain

import com.ttech.track.domain.TrackPoint
import kotlinx.serialization.encodeToString
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

private const val M_PER_DEG = 111_195.08

private fun fuel(timeMs: Long, liters: Double, price: Double = 170.0, full: Boolean = true) =
    FuelEntry(id = timeMs.toString(), timeMs = timeMs, liters = liters, pricePerLiter = price, fullTank = full)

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
    fun `継ぎ足しは燃費を出さず、次の満タンにまとめて数える`() {
        val entries = listOf(fuel(1000, 30.0), fuel(2000, 10.0, price = 180.0, full = false), fuel(3000, 5.0, price = 180.0, full = false), fuel(4000, 35.0, price = 160.0))
        val list = FuelCalc.intervals(entries) { from, to -> (to - from) * 200.0 } // 1000ms ごとに 200km
        val (last, second, first) = list
        // 継ぎ足し: 前回からの距離だけ出す
        assertEquals(200_000.0, first.distanceM!!, 1e-6)
        assertNull(first.span)
        assertNull(first.kmPerLiter)
        assertNull(second.yenPerKm)
        // 満タン: 前の満タンから 600km、10 + 5 + 35 = 50L → 12km/L。前回からの距離は 200km のまま
        assertEquals(200_000.0, last.distanceM!!, 1e-6)
        assertEquals(FullTankSpan(600_000.0, 50.0, 15 * 180.0 + 35 * 160.0), last.span)
        assertEquals(12.0, last.kmPerLiter!!, 1e-9)
        assertEquals(8300.0 / 600.0, last.yenPerKm!!, 1e-9)
        // 平均も、満タンから満タンまでだけで出す
        assertEquals(12.0, FuelCalc.averageKmPerLiter(list)!!, 1e-9)
    }

    @Test
    fun `前に満タンの記録が無ければ燃費を出さない`() {
        val list = FuelCalc.intervals(listOf(fuel(1000, 10.0, full = false), fuel(2000, 40.0), fuel(3000, 20.0))) { _, _ -> 100_000.0 }
        assertNull(list[1].kmPerLiter) // 最初の満タン。前の継ぎ足しからは計算できない
        assertEquals(100_000.0, list[1].distanceM!!, 1e-6)
        assertEquals(5.0, list[0].kmPerLiter!!, 1e-9)
    }

    @Test
    fun `1_3_0 までの記録は満タンとして読む`() {
        val old = "[{\"id\":\"1\",\"timeMs\":1,\"liters\":30.0,\"pricePerLiter\":170.0}]"
        assertEquals(listOf(fuel(1, 30.0)), DriveJson.decodeFromString<List<FuelEntry>>(old))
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
        val e = FuelEntry(id = "1", timeMs = 1, liters = 32.5, pricePerLiter = 168.0, lat = 35.1, lon = 139.2, placeLabel = "会津若松市", fullTank = false)
        val list = DriveJson.decodeFromString<List<FuelEntry>>(DriveJson.encodeToString(listOf(e)))
        assertEquals(listOf(e), list)
        assertEquals(5460.0, e.totalYen, 1e-9)
    }
}
