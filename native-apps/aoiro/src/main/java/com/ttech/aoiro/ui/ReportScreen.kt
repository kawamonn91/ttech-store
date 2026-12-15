package com.ttech.aoiro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material3.Card
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ttech.aoiro.data.Report
import com.ttech.aoiro.domain.yen
import java.time.LocalDate

private const val CIRCLED = "⓪①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳㉑㉒㉓㉔㉕㉖㉗㉘㉙㉚㉛㉜"

@Composable
fun ReportScreen(env: AppEnv) {
    var year by remember { mutableIntStateOf(LocalDate.now().year) }
    var r by remember { mutableStateOf<Report?>(null) }
    LaunchedEffect(year) {
        r = null
        r = env.run { it.report(year) }
    }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { year-- }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowLeft, "前の年") }
            Text("青色申告決算書 ${year}年分", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            IconButton(onClick = { year++ }) { Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, "次の年") }
        }
        val b = r?.blue ?: run {
            Text("読み込んでいます…")
            return@Column
        }
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp)) {
                Text("1ページ目 損益計算書", style = MaterialTheme.typography.titleMedium)
                Line(1, "売上（収入）金額", b.sales, strong = true)
                b.expenses.filter { it.amount != 0L }.forEach { Line(it.line, it.name, it.amount) }
                HorizontalDivider()
                Line(32, "経費 計", b.expenseTotal, strong = true)
                Line(43, "青色申告特別控除前の所得", b.beforeDeduction, strong = true)
                Line(44, "青色申告特別控除額", b.deduction)
                Line(45, "所得金額", b.income, strong = true)
            }
        }
        MonthlyBars(b.monthlySales)
        r?.bs?.let { bs ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(16.dp)) {
                    Text("4ページ目 貸借対照表（12月31日）", style = MaterialTheme.typography.titleMedium)
                    if (!bs.balanced) Text("資産と負債・資本が一致していません。期首残高を確認してください。", color = MaterialTheme.colorScheme.error)
                    Text("資産", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp))
                    bs.assets.forEach { Line(null, it.name, it.amount) }
                    Text("負債・資本", style = MaterialTheme.typography.labelLarge, modifier = Modifier.padding(top = 8.dp))
                    bs.liabilities.forEach { Line(null, it.name, it.amount) }
                    Line(null, "元入金", bs.capital)
                    Line(null, "控除前の所得", bs.profit)
                }
            }
        }
        Text("申告は Web 版の「決算書」の数字を、国税庁の確定申告書等作成コーナーに入れて e-Tax で送ります（65万円控除）。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}

@Composable
private fun Line(no: Int?, name: String, v: Long, strong: Boolean = false) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Text(no?.let { CIRCLED.getOrNull(it)?.toString() ?: "$it" } ?: "", Modifier.width(28.dp), color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(name, Modifier.weight(1f), fontWeight = if (strong) FontWeight.Bold else null)
        Text(yen(v), fontWeight = if (strong) FontWeight.Bold else null)
    }
}
