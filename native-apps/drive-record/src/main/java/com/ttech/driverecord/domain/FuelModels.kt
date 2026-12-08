package com.ttech.driverecord.domain

import com.ttech.track.domain.GeoMath
import com.ttech.track.domain.TrackPoint
import kotlinx.serialization.Serializable

/**
 * 1回の給油の記録。給油場所は、記録したときの現在地(GPS)。取れなかったときは null。
 * 燃費は「満タン法」で求める: 前回の給油から今回の給油までに走った距離 ÷ 今回入れた量。
 */
@Serializable
data class FuelEntry(
    /** 記録した時刻(エポックms)を文字列にしたもの */
    val id: String,
    val timeMs: Long,
    val liters: Double,
    /** 1Lあたりの値段(円) */
    val pricePerLiter: Double,
    val lat: Double? = null,
    val lon: Double? = null,
    /** 給油場所の名前(住所)。取得できたときだけ */
    val placeLabel: String? = null,
) {
    /** 支払った金額(円) */
    val totalYen: Double get() = liters * pricePerLiter
}

/**
 * 給油1回ぶんの集計。前回の給油が無い(最初の1回)ときは、距離と燃費は null。
 * 距離は、その間に記録したドライブの距離の合計なので、記録していない運転は含まれない。
 */
data class FuelInterval(
    val entry: FuelEntry,
    val previous: FuelEntry?,
    val distanceM: Double?,
) {
    /** 燃費(km/L) */
    val kmPerLiter: Double? get() = distanceM?.takeIf { it > 0 && entry.liters > 0 }?.let { it / 1000.0 / entry.liters }

    /** 1kmあたりの燃料代(円) */
    val yenPerKm: Double? get() = distanceM?.takeIf { it > 0 }?.let { entry.totalYen / (it / 1000.0) }
}

object FuelCalc {
    /**
     * 給油ごとの集計を、新しい順に返す。
     * @param distanceBetween (fromMs, toMs] の間に走った距離(m)
     */
    fun intervals(entries: List<FuelEntry>, distanceBetween: (Long, Long) -> Double): List<FuelInterval> {
        val sorted = entries.sortedBy { it.timeMs }
        return sorted.mapIndexed { i, e ->
            val prev = sorted.getOrNull(i - 1)
            FuelInterval(e, prev, prev?.let { distanceBetween(it.timeMs, e.timeMs) })
        }.reversed()
    }

    /** 2回目以降の給油をまとめた、平均燃費(km/L)。走った距離の合計 ÷ 入れた量の合計 */
    fun averageKmPerLiter(intervals: List<FuelInterval>): Double? {
        val valid = intervals.filter { (it.distanceM ?: 0.0) > 0 && it.entry.liters > 0 }
        if (valid.isEmpty()) return null
        return valid.sumOf { it.distanceM!! } / 1000.0 / valid.sumOf { it.entry.liters }
    }

    /**
     * (fromMs, toMs] の間に走った距離(m)。ドライブがまるごと入っていればその距離を、
     * 途中で区切られる(ドライブの途中で給油した)ときは、点の位置から区間の中の割合を求めて按分する。
     * @param track 区切られるドライブだけ、点を読む
     */
    fun distanceBetween(drives: List<DriveSummary>, fromMs: Long, toMs: Long, track: (String) -> List<TrackPoint>): Double {
        var total = 0.0
        for (d in drives) {
            if (d.endTimeMs <= fromMs || d.startTimeMs > toMs) continue
            if (d.startTimeMs > fromMs && d.endTimeMs <= toMs) {
                total += d.distanceM
                continue
            }
            val points = track(d.id)
            var all = 0.0
            var inside = 0.0
            for (k in 1 until points.size) {
                val a = points[k - 1]
                val b = points[k]
                val step = GeoMath.distanceMeters(a.latLon, b.latLon)
                all += step
                if (b.timeMs > fromMs && b.timeMs <= toMs) inside += step
            }
            if (all > 0) total += d.distanceM * (inside / all)
        }
        return total
    }
}
