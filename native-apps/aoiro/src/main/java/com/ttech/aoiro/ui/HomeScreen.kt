package com.ttech.aoiro.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ttech.aoiro.data.Summary
import com.ttech.aoiro.domain.yen
import java.time.LocalDate

@Composable
fun HomeScreen(env: AppEnv, onOpen: (String) -> Unit) {
    val year = remember { LocalDate.now().year }
    var s by remember { mutableStateOf<Summary?>(null) }
    LaunchedEffect(Unit) { s = env.run { it.summary(year) } }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("${year}年の帳簿", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold, modifier = Modifier.weight(1f))
            IconButton(onClick = { onOpen("settings") }) { Icon(Icons.Filled.Settings, contentDescription = "設定") }
        }
        Card(
            Modifier.fillMaxWidth().clickable { onOpen("swipe") },
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
        ) {
            Column(Modifier.padding(20.dp)) {
                Text("未処理の明細", style = MaterialTheme.typography.labelLarge)
                Text("${s?.pending ?: "–"} 件", style = MaterialTheme.typography.displaySmall, fontWeight = FontWeight.Bold)
                Text("スワイプで振り分ける →", color = MaterialTheme.colorScheme.primary)
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            FilledTonalButton(onClick = { onOpen("import") }, modifier = Modifier.weight(1f)) {
                Icon(Icons.Filled.CameraAlt, null)
                Text("  レシート")
            }
            FilledTonalButton(onClick = { onOpen("ic") }, modifier = Modifier.weight(1f)) {
                Icon(Icons.Filled.Contactless, null)
                Text("  IC をかざす")
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Stat("売上", s?.sales, Modifier.weight(1f))
            Stat("経費", s?.expenses, Modifier.weight(1f))
        }
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Stat("控除前の所得", s?.beforeDeduction, Modifier.weight(1f))
            Stat("控除後（65万円）", s?.income, Modifier.weight(1f))
        }
        s?.let { MonthlyBars(it.monthlySales) }
        s?.ai?.let { Text("今月の AI 利用: ${it.calls} 回・約 ${"%.0f".format(it.usd * 155)} 円", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
    }
}

@Composable
fun Stat(label: String, value: Long?, modifier: Modifier = Modifier) {
    Card(modifier) {
        Column(Modifier.padding(14.dp)) {
            Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(value?.let(::yen) ?: "–", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        }
    }
}
