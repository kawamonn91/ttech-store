package com.ttech.aoiro.ui

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.ttech.aoiro.data.Account
import com.ttech.aoiro.data.Classification
import com.ttech.aoiro.data.Source
import com.ttech.aoiro.domain.yen

/** 口座・カードを選ぶ */
@Composable
fun SourcePicker(sources: List<Source>, selected: Int?, onSelect: (Int) -> Unit, modifier: Modifier = Modifier, filter: (Source) -> Boolean = { true }) {
    var open by remember { mutableStateOf(false) }
    val list = sources.filter(filter)
    Box(modifier) {
        OutlinedButton(onClick = { open = true }, modifier = Modifier.fillMaxWidth()) {
            Text(list.firstOrNull { it.id == selected }?.name ?: "口座・カードを選ぶ", maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            list.forEach { s ->
                DropdownMenuItem(text = { Text(s.name + if (s.isBusiness) "（事業用）" else "") }, onClick = {
                    onSelect(s.id)
                    open = false
                })
            }
        }
    }
}

/** 事業にするときの扱い(科目・立替・振替)を選ぶ */
@Composable
fun ChoiceDialog(accounts: Map<String, Account>, inflow: Boolean, onPick: (Classification) -> Unit, onDismiss: () -> Unit) {
    val revenue = accounts.values.filter { it.type == "revenue" }
    val expense = accounts.values.filter { it.type == "expense" }
    val transfer = accounts.values.filter { it.type in setOf("asset", "liability", "equity") }
    data class Entry(val title: String, val hint: String?, val c: Classification?)
    val rows = buildList {
        add(Entry(if (inflow) "収入" else "経費", null, null))
        (if (inflow) revenue + expense else expense + revenue).forEach { add(Entry(it.name, it.hint, Classification("business", it.code))) }
        add(Entry("立替", null, null))
        add(Entry("立替（取引先に後で精算してもらう / 精算の入金）", null, Classification("advance")))
        add(Entry("振替（経費でも売上でもない）", null, null))
        transfer.forEach { add(Entry(it.name, it.hint, Classification("transfer", it.code))) }
    }
    AlertDialog(
        onDismissRequest = onDismiss,
        confirmButton = { TextButton(onClick = onDismiss) { Text("閉じる") } },
        title = { Text("扱いを選ぶ") },
        text = {
            LazyColumn(Modifier.heightIn(max = 480.dp)) {
                items(rows) { r ->
                    if (r.c == null) {
                        Text(r.title, style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.primary, modifier = Modifier.padding(top = 12.dp, bottom = 4.dp))
                    } else {
                        Column(Modifier.fillMaxWidth().clickable { onPick(r.c) }.padding(vertical = 10.dp)) {
                            Text(r.title)
                            r.hint?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        }
                        HorizontalDivider()
                    }
                }
            }
        },
    )
}

/** 月別の売上の棒グラフ */
@Composable
fun MonthlyBars(values: List<Long>) {
    val max = (values.maxOrNull() ?: 0L).coerceAtLeast(1L)
    val color = MaterialTheme.colorScheme.primary
    val track = MaterialTheme.colorScheme.surfaceVariant
    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(14.dp)) {
            Text("月別の売上（合計 ${yen(values.sum())}）", style = MaterialTheme.typography.labelLarge)
            Canvas(Modifier.fillMaxWidth().height(96.dp).padding(top = 8.dp)) {
                val gap = 6.dp.toPx()
                val w = (size.width - gap * 11) / 12
                values.forEachIndexed { i, v ->
                    val x = i * (w + gap)
                    drawRect(track, Offset(x, 0f), Size(w, size.height))
                    val h = size.height * (v.toFloat() / max)
                    drawRect(color, Offset(x, size.height - h), Size(w, h))
                }
            }
            Row(Modifier.fillMaxWidth()) {
                listOf("1", "", "3", "", "5", "", "7", "", "9", "", "11", "").forEach {
                    Text(it, style = MaterialTheme.typography.labelSmall, modifier = Modifier.weight(1f))
                }
            }
        }
    }
}
