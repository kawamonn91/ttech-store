package com.ttech.driverecord.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.LocalGasStation
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.ttech.driverecord.DriveContainer
import com.ttech.driverecord.domain.FuelCalc
import com.ttech.driverecord.domain.FuelEntry
import com.ttech.driverecord.domain.FuelInterval
import com.ttech.driverecord.recording.CurrentLocation
import com.ttech.track.domain.Format
import java.util.Locale
import kotlin.math.roundToLong
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** 給油の記録の一覧と、前回の給油からの距離・燃費 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun FuelScreen(container: DriveContainer, onBack: () -> Unit) {
    val scope = rememberCoroutineScope()
    val entries by container.fuel.entries.collectAsState()
    val drives by container.repository.drives.collectAsState()
    var showAdd by remember { mutableStateOf(false) }
    var deleteTarget by remember { mutableStateOf<FuelEntry?>(null) }

    // 距離は、給油の間に記録したドライブから求める(給油がドライブの途中なら、点を読んで按分する)
    val computed by produceState<FuelView?>(null, entries, drives) {
        value = withContext(Dispatchers.IO) {
            val between = { from: Long, to: Long -> FuelCalc.distanceBetween(drives, from, to, container.files::readTrack) }
            val intervals = FuelCalc.intervals(entries, between)
            FuelView(
                intervals = intervals,
                sinceLastM = entries.firstOrNull()?.let { between(it.timeMs, Long.MAX_VALUE) },
                averageKmPerL = FuelCalc.averageKmPerLiter(intervals),
            )
        }
    }

    Column {
        TopAppBar(
            title = { Text("給油の記録") },
            navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "戻る") } },
        )
        LazyColumn(
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 48.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item { SummaryCard(entries, computed, onAdd = { showAdd = true }) }
            if (entries.isEmpty()) {
                item {
                    Text(
                        "まだ給油の記録がありません。給油したら「給油を記録する」から、入れた量と1Lあたりの値段を記録してください。" +
                            "2回目の給油から、前回からの走行距離と燃費を計算します。",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 16.dp),
                    )
                }
            } else {
                val list = computed?.intervals ?: entries.map { FuelInterval(it, null, null) }
                items(list, key = { it.entry.id }) { FuelCard(it, onDelete = { deleteTarget = it.entry }) }
            }
        }
    }

    if (showAdd) {
        AddFuelDialog(
            container = container,
            onSave = { scope.launch { container.fuel.add(it) } },
            onDismiss = { showAdd = false },
        )
    }
    deleteTarget?.let { target ->
        ConfirmDialog(
            title = "給油の記録を削除",
            message = "${Format.dateTime(target.timeMs)} の給油(${liters(target.liters)})を削除します。元には戻せません。",
            confirmLabel = "削除する",
            danger = true,
            onConfirm = { scope.launch { container.fuel.delete(target.id) } },
            onDismiss = { deleteTarget = null },
        )
    }
}

private data class FuelView(
    val intervals: List<FuelInterval>,
    /** 最後の給油から今までに走った距離(m) */
    val sinceLastM: Double?,
    val averageKmPerL: Double?,
)

@Composable
private fun SummaryCard(entries: List<FuelEntry>, view: FuelView?, onAdd: () -> Unit) {
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            if (entries.isNotEmpty()) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    StatTile("前回の給油から", view?.sinceLastM?.let { Format.distance(it) } ?: "-")
                    StatTile("平均燃費", view?.averageKmPerL?.let { kmPerL(it) } ?: "-")
                    StatTile("給油", "${entries.size}回")
                }
                Text(
                    "前回の給油: ${Format.dateTime(entries.first().timeMs)}。距離は記録したドライブの合計で、記録していない運転は含みません。" +
                        "燃費は満タンまで入れたときの計算(前回からの距離 ÷ 今回入れた量)です。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Button(onClick = onAdd, modifier = Modifier.fillMaxWidth()) {
                Icon(Icons.Filled.LocalGasStation, contentDescription = null)
                Text("給油を記録する", modifier = Modifier.padding(start = 8.dp))
            }
        }
    }
}

@Composable
private fun FuelCard(item: FuelInterval, onDelete: () -> Unit) {
    val e = item.entry
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(start = 16.dp, end = 4.dp, top = 8.dp, bottom = 16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(Format.dateTime(e.timeMs), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                    Text(
                        e.placeLabel ?: if (e.lat != null && e.lon != null) Format.coords(e.lat, e.lon) else "場所は記録されていません",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                IconButton(onClick = onDelete) { Icon(Icons.Filled.Delete, contentDescription = "削除") }
            }
            Column(Modifier.padding(end = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    StatTile("給油量", liters(e.liters), Modifier.weight(1f))
                    StatTile("単価", "${number(e.pricePerLiter, 1)} 円/L", Modifier.weight(1f))
                    StatTile("金額", yen(e.totalYen), Modifier.weight(1f))
                }
                if (item.previous == null) {
                    Text("最初の給油です。燃費は次の給油から計算します。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        StatTile("前回から", item.distanceM?.let { Format.distance(it) } ?: "-", Modifier.weight(1f))
                        StatTile("燃費", item.kmPerLiter?.let { kmPerL(it) } ?: "-", Modifier.weight(1f))
                        StatTile("1kmあたり", item.yenPerKm?.let { "${number(it, 1)} 円" } ?: "-", Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

/** 給油を記録するダイアログ。開いたときに現在地を取りに行き、場所として残す */
@Composable
private fun AddFuelDialog(container: DriveContainer, onSave: (FuelEntry) -> Unit, onDismiss: () -> Unit) {
    val context = LocalContext.current
    var litersText by remember { mutableStateOf("") }
    var priceText by remember { mutableStateOf(container.fuel.entries.value.firstOrNull()?.pricePerLiter?.let { number(it, 1) } ?: "") }
    var place by remember { mutableStateOf<PlaceState>(PlaceState.Loading) }

    LaunchedEffect(Unit) {
        val loc = CurrentLocation.get(context)
        place = if (loc == null) PlaceState.None else {
            val found = PlaceState.Found(loc.latitude, loc.longitude, null)
            place = found
            found.copy(label = container.places.name(loc.latitude, loc.longitude))
        }
    }

    val liters = parse(litersText)
    val price = parse(priceText)
    val valid = liters != null && liters > 0 && liters < 1000 && price != null && price > 0 && price < 10_000

    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("給油を記録する") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                OutlinedTextField(
                    value = litersText,
                    onValueChange = { litersText = it },
                    label = { Text("給油量(L)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                )
                OutlinedTextField(
                    value = priceText,
                    onValueChange = { priceText = it },
                    label = { Text("1Lあたりの値段(円)") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                )
                if (liters != null && price != null) {
                    Text("金額: ${yen(liters * price)}", style = MaterialTheme.typography.bodyMedium)
                }
                Text(
                    when (val p = place) {
                        PlaceState.Loading -> "場所: 現在地を取得しています…"
                        PlaceState.None -> "場所: 現在地を取得できませんでした(位置情報の許可とGPSを確認してください)。場所なしで記録します"
                        is PlaceState.Found -> "場所: ${p.label ?: Format.coords(p.lat, p.lon)}"
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        },
        confirmButton = {
            Button(
                enabled = valid,
                onClick = {
                    val now = System.currentTimeMillis()
                    val p = place as? PlaceState.Found
                    onSave(FuelEntry(id = now.toString(), timeMs = now, liters = liters!!, pricePerLiter = price!!, lat = p?.lat, lon = p?.lon, placeLabel = p?.label))
                    onDismiss()
                },
            ) { Text("記録する") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("キャンセル") } },
    )
}

private sealed interface PlaceState {
    data object Loading : PlaceState
    data object None : PlaceState
    data class Found(val lat: Double, val lon: Double, val label: String?) : PlaceState
}

/** 全角の数字や「,」の小数点でも読めるようにする */
private fun parse(text: String): Double? =
    text.trim()
        .map { c -> if (c in '０'..'９') '0' + (c - '０') else if (c == '．' || c == ',') '.' else c }
        .joinToString("")
        .toDoubleOrNull()

private fun number(v: Double, digits: Int): String = String.format(Locale.JAPAN, "%.${digits}f", v)
private fun liters(v: Double): String = "${number(v, 2)} L"
private fun kmPerL(v: Double): String = "${number(v, 1)} km/L"
private fun yen(v: Double): String = String.format(Locale.JAPAN, "%,d 円", v.roundToLong())
