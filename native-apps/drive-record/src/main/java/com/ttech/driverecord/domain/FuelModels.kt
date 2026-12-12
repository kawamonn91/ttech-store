package com.ttech.driverecord.domain

import com.ttech.track.domain.GeoMath
import com.ttech.track.domain.TrackPoint
import kotlinx.serialization.Serializable

/**
 * 1回の給油の記録。給油場所は、記録したときの現在地(GPS)。取れなかったときは null。
 * 燃費は「満タン法」で求める: 前の満タンから今回の満タンまでに走った距離 ÷ その間に入れた量。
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
    /** 満タンまで入れたか。継ぎ足しなら false。1.3.0 までの記録には無いので、満タンとして扱う */
    val fullTank: Boolean = true,
) {
    /** 支払った金額(円) */
    val totalYen: Double get() = liters * pricePerLiter
}

/** 満タンから満タンまでの区間。間に継ぎ足しがあれば、その量と金額も入れた合計 */
data class FullTankSpan(
    val distanceM: Double,
    val liters: Double,
    val yen: Double,
)

/**
 * 給油1回ぶんの集計。
 * - [distanceM]: 1つ前の給油(継ぎ足しを含む)からの距離。最初の1回は null
 * - [span]: 燃費の計算に使う、前の満タンから今回の満タンまで。継ぎ足しのときと、前に満タンの記録が無いときは null
 *
 * 距離は、その間に記録したドライブの距離の合計なので、記録していない運転は含まれない。
 */
data class FuelInterval(
    val entry: FuelEntry,
    val previous: FuelEntry?,
    val distanceM: Double?,
    val span: FullTankSpan?,
) {
    /** 燃費(km/L) */
    val kmPerLiter: Double? get() = span?.takeIf { it.distanceM > 0 && it.liters > 0 }?.let { it.distanceM / 1000.0 / it.liters }

    /** 1kmあたりの燃料代(円) */
    val yenPerKm: Double? get() = span?.takeIf { it.distanceM > 0 }?.let { it.yen / (it.distanceM / 1000.0) }
}

object FuelCalc {
    /**
     * 給油ごとの集計を、新しい順に返す。
     * 満タンにしなかった給油(継ぎ足し)は、入れた量が走った距離に対応しないので燃費を出さず、次の満タンの給油にまとめて数える。
     * @param distanceBetween (fromMs, toMs] の間に走った距離(m)
     */
    fun intervals(entries: List<FuelEntry>, distanceBetween: (Long, Long) -> Double): List<FuelInterval> {
        val sorted = entries.sortedBy { it.timeMs }
        var lastFull = -1
        return sorted.mapIndexed { i, e ->
            val prev = sorted.getOrNull(i - 1)
            val distance = prev?.let { distanceBetween(it.timeMs, e.timeMs) }
            val span = if (e.fullTank && lastFull >= 0) {
                val used = sorted.subList(lastFull + 1, i + 1)
                FullTankSpan(
                    distanceM = if (lastFull == i - 1) distance!! else distanceBetween(sorted[lastFull].timeMs, e.timeMs),
                    liters = used.sumOf { it.liters },
                    yen = used.sumOf { it.totalYen },
                )
            } else {
                null
            }
            if (e.fullTank) lastFull = i
            FuelInterval(e, prev, distance, span)
        }.reversed()
    }

    /** 満タンから満タンまでの区間をまとめた、平均燃費(km/L)。走った距離の合計 ÷ 入れた量の合計 */
    fun averageKmPerLiter(intervals: List<FuelInterval>): Double? {
        val valid = intervals.mapNotNull { it.span }.filter { it.distanceM > 0 && it.liters > 0 }
        if (valid.isEmpty()) return null
        return valid.sumOf { it.distanceM } / 1000.0 / valid.sumOf { it.liters }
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
