package com.ttech.aoiro.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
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
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.content.FileProvider
import com.ttech.aoiro.data.IngestResult
import com.ttech.aoiro.data.Source
import com.ttech.aoiro.data.readPicked
import com.ttech.aoiro.domain.yen
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException

@Composable
fun ImportScreen(env: AppEnv, shared: Uri?, onSharedHandled: () -> Unit, onOpenIc: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var sources by remember { mutableStateOf<List<Source>>(emptyList()) }
    var sourceId by rememberSaveable { mutableStateOf(env.store.lastSourceId.takeIf { it > 0 }) }
    var busy by remember { mutableStateOf<String?>(null) }
    var result by remember { mutableStateOf<IngestResult?>(null) }
    var cameraUri by rememberSaveable { mutableStateOf<String?>(null) }
    var askShared by remember { mutableStateOf<Uri?>(null) }

    LaunchedEffect(Unit) { env.run { it.sources() }?.let { sources = it } }
    LaunchedEffect(shared) {
        if (shared != null) {
            askShared = shared
            onSharedHandled()
        }
    }

    fun upload(uri: Uri, receipt: Boolean) {
        if (!receipt && sourceId == null) {
            scope.launch { env.snackbar.showSnackbar("先に口座・カードを選んでください") }
            return
        }
        busy = if (receipt) "レシートを AI が読んでいます…" else "明細を取り込んでいます…"
        result = null
        scope.launch {
            try {
                val f = withContext(Dispatchers.IO) { readPicked(context, uri) }
                result = env.run { it.ingest(f.bytes, f.name, f.mime, receipt, if (receipt) null else sourceId) }
            } catch (e: IOException) {
                env.snackbar.showSnackbar(e.message ?: "読めませんでした")
            } finally {
                busy = null
            }
        }
    }

    val takePicture = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val u = cameraUri
        if (ok && u != null) upload(Uri.parse(u), receipt = true)
    }
    val pickReceipt = rememberLauncherForActivityResult(ActivityResultContracts.GetContent()) { it?.let { u -> upload(u, receipt = true) } }
    val pickStatement = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { it?.let { u -> upload(u, receipt = false) } }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text("取り込み", style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
        busy?.let {
            Text(it)
            LinearProgressIndicator(Modifier.fillMaxWidth())
        }
        result?.let { r ->
            Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(14.dp)) {
                    r.receipt?.let { Text("${it.date} ${it.vendor} ${yen(it.total)}", fontWeight = FontWeight.Bold) }
                    if (r.receipt == null) Text("新しく ${r.inserted} 件（取り込み済み ${r.duplicated} 件は除外）", fontWeight = FontWeight.Bold)
                    Text(r.detail, style = MaterialTheme.typography.bodySmall)
                    r.receipt?.invoiceNumber?.let { Text("適格請求書の登録番号 $it", style = MaterialTheme.typography.bodySmall) }
                }
            }
        }

        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("レシート・領収書", style = MaterialTheme.typography.titleMedium)
                Text("AI が読み取り、カード・電子マネーの同じ金額の明細に紐づけます。無ければ現金払いとして足します。", style = MaterialTheme.typography.bodySmall)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(enabled = busy == null, modifier = Modifier.weight(1f), onClick = {
                        val dir = File(context.cacheDir, "receipts").apply { mkdirs() }
                        val file = File(dir, "receipt_${System.currentTimeMillis()}.jpg")
                        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
                        cameraUri = uri.toString()
                        takePicture.launch(uri)
                    }) {
                        Icon(Icons.Filled.CameraAlt, null)
                        Text(" 撮る")
                    }
                    FilledTonalButton(enabled = busy == null, modifier = Modifier.weight(1f), onClick = { pickReceipt.launch("image/*") }) {
                        Icon(Icons.Filled.PhotoLibrary, null)
                        Text(" 写真から")
                    }
                }
            }
        }

        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("明細（どの銀行・カード・電子マネーでも）", style = MaterialTheme.typography.titleMedium)
                Text("CSV・PDF の明細書・アプリの明細画面のスクリーンショット。モバイル Suica・PASMO は利用履歴の画面を撮って入れてください。", style = MaterialTheme.typography.bodySmall)
                SourcePicker(sources, sourceId, onSelect = {
                    sourceId = it
                    env.store.lastSourceId = it
                })
                FilledTonalButton(enabled = busy == null, modifier = Modifier.fillMaxWidth(), onClick = {
                    pickStatement.launch(arrayOf("text/csv", "text/comma-separated-values", "text/plain", "application/pdf", "image/*", "application/vnd.ms-excel"))
                }) {
                    Icon(Icons.Filled.Description, null)
                    Text(" ファイルを選ぶ")
                }
                Text("銀行・カードのアプリの「共有」から、このアプリへ直接送ることもできます。", style = MaterialTheme.typography.bodySmall)
            }
        }

        Card(Modifier.fillMaxWidth()) {
            Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("交通系 IC カード（Suica・PASMO・ICOCA など）", style = MaterialTheme.typography.titleMedium)
                Text("カードをスマホの背面にかざすと、直近20件の利用履歴を読みます。", style = MaterialTheme.typography.bodySmall)
                FilledTonalButton(onClick = onOpenIc, modifier = Modifier.fillMaxWidth()) {
                    Icon(Icons.Filled.Contactless, null)
                    Text(" カードを読む")
                }
            }
        }
    }

    askShared?.let { uri ->
        AlertDialog(
            onDismissRequest = { askShared = null },
            title = { Text("共有されたファイル") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("明細として取り込むときは、口座・カードを選んでください。")
                    SourcePicker(sources, sourceId, onSelect = {
                        sourceId = it
                        env.store.lastSourceId = it
                    })
                }
            },
            confirmButton = {
                TextButton(enabled = sourceId != null, onClick = {
                    askShared = null
                    upload(uri, receipt = false)
                }) { Text("明細として") }
            },
            dismissButton = {
                TextButton(onClick = {
                    askShared = null
                    upload(uri, receipt = true)
                }) { Text("レシートとして") }
            },
        )
    }
}
