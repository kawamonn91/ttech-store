package com.ttech.aoiro.ui

import android.app.Activity
import android.nfc.NfcAdapter
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Contactless
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.ttech.aoiro.data.IcRead
import com.ttech.aoiro.data.IcReader
import com.ttech.aoiro.data.IcResult
import com.ttech.aoiro.data.Source
import com.ttech.aoiro.data.UnknownStation
import com.ttech.aoiro.domain.yen
import kotlinx.coroutines.launch

/** 交通系 IC カードをかざして利用履歴を読む。駅名が未登録の駅はここで名前を付けられる */
@Composable
fun IcScreen(env: AppEnv) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val adapter = remember { NfcAdapter.getDefaultAdapter(context) }
    var sources by remember { mutableStateOf<List<Source>>(emptyList()) }
    var sourceId by remember { mutableStateOf(env.store.lastSourceId.takeIf { it > 0 }) }
    var status by remember { mutableStateOf("カードをスマホの背面にかざしてください") }
    var result by remember { mutableStateOf<IcResult?>(null) }
    var unknown by remember { mutableStateOf<List<UnknownStation>>(emptyList()) }
    val names = remember { mutableStateMapOf<String, String>() }

    suspend fun loadUnknown() {
        env.run { it.unknownStations() }?.let { unknown = it }
    }
    LaunchedEffect(Unit) {
        env.run { it.sources() }?.let { list ->
            sources = list
            if (sourceId == null || list.none { it.id == sourceId && it.kind == "ewallet" }) sourceId = list.firstOrNull { it.kind == "ewallet" }?.id
        }
        loadUnknown()
    }

    val currentSource by rememberUpdatedState(sourceId)
    val onRead: (IcRead) -> Unit = { read ->
        val sid = currentSource
        scope.launch {
            if (sid == null) {
                status = "先に、取り込む先の口座（電子マネー）を選んでください"
                return@launch
            }
            status = "送っています…（${read.blocks.size} 件）"
            env.run { it.icHistory(sid, read.idm, read.blocks) }?.let {
                result = it
                status = "読み取りました。続けて別のカードもかざせます"
                loadUnknown()
            } ?: run { status = "取り込めませんでした" }
        }
    }
    val latestOnRead by rememberUpdatedState(onRead)

    // この画面を開いている間だけ、カードの読み取りを有効にする
    DisposableEffect(adapter) {
        val activity = context as? Activity
        if (adapter != null && activity != null) {
            adapter.enableReaderMode(
                activity,
                { tag ->
                    val read = runCatching { IcReader.read(tag) }
                    activity.runOnUiThread {
                        read.onSuccess { latestOnRead(it) }.onFailure { status = it.message ?: "読めませんでした。もう一度かざしてください" }
                    }
                },
                NfcAdapter.FLAG_READER_NFC_F or NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK,
                null,
            )
        }
        onDispose { if (adapter != null && activity != null) adapter.disableReaderMode(activity) }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("交通系 IC カード", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        when {
            adapter == null -> Text("この端末は NFC に対応していません。モバイル Suica などは、利用履歴のスクリーンショットを「取り込み」から入れてください。")
            !adapter.isEnabled -> Text("NFC がオフです。端末の設定で NFC をオンにしてください。", color = MaterialTheme.colorScheme.error)
        }
        Text("取り込む先（電子マネーの口座）", style = MaterialTheme.typography.labelLarge)
        SourcePicker(sources, sourceId, onSelect = {
            sourceId = it
            env.store.lastSourceId = it
        }, filter = { it.kind == "ewallet" })
        if (sources.none { it.kind == "ewallet" }) {
            Text("Web 版の「設定」で、種類「電子マネー・交通系IC」の口座（例: Suica）を先に作ってください。", style = MaterialTheme.typography.bodySmall)
        }
        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(24.dp).fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Icon(Icons.Filled.Contactless, null, Modifier.size(56.dp), tint = MaterialTheme.colorScheme.primary)
                Text(status)
                result?.let { r ->
                    Text("新しく ${r.inserted} 件（取り込み済み ${r.duplicated} 件）", fontWeight = FontWeight.Bold)
                    r.balance?.let { Text("残高 ${yen(it.toLong())}") }
                    if (r.detail.isNotBlank()) Text(r.detail, style = MaterialTheme.typography.bodySmall)
                }
            }
        }
        Text("モバイル Suica・PASMO は同じスマホでは読めません。アプリの利用履歴の画面を撮って「取り込み」から入れてください。", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)

        if (unknown.isNotEmpty()) {
            Text("駅名の登録（${unknown.size} 駅）", style = MaterialTheme.typography.titleMedium)
            Text("駅は番号で入ります。乗った日の記憶で駅名を付けてください。一度付ければ次から自動です。", style = MaterialTheme.typography.bodySmall)
            unknown.forEach { u ->
                Card(Modifier.fillMaxWidth()) {
                    Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text("${u.lastDate}  ${u.sample}（${u.uses} 回）", style = MaterialTheme.typography.bodySmall)
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(names[u.code] ?: "", { names[u.code] = it.take(40) }, label = { Text("駅[${u.code}]") }, singleLine = true, modifier = Modifier.weight(1f))
                            Button(enabled = !names[u.code].isNullOrBlank(), onClick = {
                                scope.launch {
                                    env.run { it.registerStation(u.code, names[u.code]!!.trim()) }?.let { loadUnknown() }
                                }
                            }) { Text("登録") }
                        }
                    }
                }
            }
        }
    }
}
