package com.ttech.aoiro.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.FilledTonalButton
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable
fun SettingsScreen(env: AppEnv, onOpenIc: () -> Unit) {
    val context = LocalContext.current
    var confirm by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("設定", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("サーバー", style = MaterialTheme.typography.labelLarge)
                Text(env.store.server)
                Text(
                    "口座・カードの追加、AI の API キー（自分の Anthropic のキー）、事業の内容、仕訳帳と決算書の書き出しは Web 版で行います。",
                    style = MaterialTheme.typography.bodySmall,
                )
                FilledTonalButton(onClick = {
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${env.store.server}/settings")))
                }, modifier = Modifier.fillMaxWidth()) { Text("Web 版の設定を開く") }
            }
        }
        OutlinedButton(onClick = onOpenIc, modifier = Modifier.fillMaxWidth()) { Text("交通系 IC の駅名を登録する") }
        OutlinedButton(onClick = { confirm = true }, modifier = Modifier.fillMaxWidth()) {
            Text("この端末の登録を外す", color = MaterialTheme.colorScheme.error)
        }
    }
    if (confirm) {
        AlertDialog(
            onDismissRequest = { confirm = false },
            title = { Text("登録を外しますか？") },
            text = { Text("帳簿のデータはサーバーに残ります。もう一度使うには、Web 版で登録コードを出してください。") },
            confirmButton = {
                TextButton(onClick = {
                    confirm = false
                    env.onUnauthorized()
                }) { Text("外す") }
            },
            dismissButton = { TextButton(onClick = { confirm = false }) { Text("やめる") } },
        )
    }
}
