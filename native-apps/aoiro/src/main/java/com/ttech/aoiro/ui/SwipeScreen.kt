package com.ttech.aoiro.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.animation.core.Animatable
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.DoneAll
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Slider
import androidx.compose.material3.SnackbarDuration
import androidx.compose.material3.SnackbarResult
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import com.ttech.aoiro.data.Classification
import com.ttech.aoiro.data.PendingTx
import com.ttech.aoiro.domain.confidenceLabel
import com.ttech.aoiro.domain.defaultChoice
import com.ttech.aoiro.domain.fromLabel
import com.ttech.aoiro.domain.label
import com.ttech.aoiro.domain.yen
import kotlinx.coroutines.launch
import kotlin.math.abs
import kotlin.math.roundToInt

@Composable
fun SwipeScreen(env: AppEnv) {
    var items by remember { mutableStateOf<List<PendingTx>>(emptyList()) }
    var total by remember { mutableStateOf(0) }
    var loading by remember { mutableStateOf(true) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    suspend fun reload() {
        env.run { it.pending() }?.let {
            items = it.items
            total = it.total
        }
        loading = false
    }
    LaunchedEffect(Unit) { reload() }

    fun act(tx: PendingTx, c: Classification?, memo: String) {
        if (busy) return
        busy = true
        scope.launch {
            val ok = env.run { api -> if (c == null) api.skip(tx.id) else api.classify(tx.id, c, memo) } != null
            busy = false
            if (!ok) return@launch
            items = items.drop(1)
            total -= 1
            if (items.size < 5) reload()
            val text = "${tx.description.take(16)} → " + if (c == null) "対象外" else label(c, env.accounts)
            if (env.snackbar.showSnackbar(text, actionLabel = "取り消す", duration = SnackbarDuration.Short) == SnackbarResult.ActionPerformed) {
                env.run { it.unclassify(tx.id) }
                reload()
            }
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("残り $total 件", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            Text("← 私用 ｜ 事業 →", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilledTonalButton(enabled = !busy && total > 0, modifier = Modifier.weight(1f), onClick = {
                busy = true
                scope.launch {
                    env.run { it.aiSuggest() }?.let { env.snackbar.showSnackbar("AI が ${it.suggested} 件に候補を付けました") }
                    reload()
                    busy = false
                }
            }) {
                Icon(Icons.Filled.AutoAwesome, null)
                Text(" AI に候補")
            }
            FilledTonalButton(enabled = !busy && total > 0, modifier = Modifier.weight(1f), onClick = {
                busy = true
                scope.launch {
                    env.run { it.confirmConfident() }?.let { env.snackbar.showSnackbar("確度の高い ${it.confirmed} 件を確定しました") }
                    reload()
                    busy = false
                }
            }) {
                Icon(Icons.Filled.DoneAll, null)
                Text(" まとめて確定")
            }
        }
        val cur = items.firstOrNull()
        when {
            loading -> Text("読み込んでいます…")
            cur == null -> Card(Modifier.fillMaxWidth()) {
                Column(Modifier.padding(28.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("未処理の明細はありません 🎉", style = MaterialTheme.typography.titleLarge)
                    Text("「取り込み」から明細・レシートを入れると、ここに出てきます。", color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
            }
            else -> TxCard(env, cur, busy, onAct = { c, memo -> act(cur, c, memo) })
        }
    }
}

@Composable
private fun TxCard(env: AppEnv, tx: PendingTx, busy: Boolean, onAct: (Classification?, String) -> Unit) {
    // 明細ごとに状態を作り直す
    var choice by remember(tx.id) { mutableStateOf(defaultChoice(tx.suggestion, tx.amount)) }
    var ratio by remember(tx.id) { mutableStateOf((tx.suggestion?.ratio ?: 100).toFloat()) }
    var memo by remember(tx.id) { mutableStateOf("") }
    var picking by remember { mutableStateOf(false) }
    val offset = remember(tx.id) { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val inflow = tx.amount > 0
    val businessChoice = if (choice.kind == "business" && ratio < 100f) choice.copy(ratio = ratio.roundToInt()) else choice
    val bizColor = MaterialTheme.colorScheme.primary
    val privColor = MaterialTheme.colorScheme.error

    Card(
        modifier = Modifier
            .fillMaxWidth()
            .offset { IntOffset(offset.value.roundToInt(), 0) }
            .graphicsLayer { rotationZ = offset.value / 40f }
            .pointerInput(tx.id, busy) {
                if (busy) return@pointerInput
                detectHorizontalDragGestures(
                    onDragEnd = {
                        val x = offset.value
                        scope.launch {
                            when {
                                x > size.width * 0.3f -> onAct(businessChoice, memo)
                                x < -size.width * 0.3f -> onAct(Classification("private"), memo)
                                else -> offset.animateTo(0f)
                            }
                        }
                    },
                    onDragCancel = { scope.launch { offset.animateTo(0f) } },
                    onHorizontalDrag = { change, d ->
                        change.consume()
                        scope.launch { offset.snapTo(offset.value + d) }
                    },
                )
            },
        border = when {
            offset.value > 80 -> BorderStroke(2.dp, bizColor)
            offset.value < -80 -> BorderStroke(2.dp, privColor)
            else -> null
        },
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainerHigh),
    ) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row {
                Text(tx.date, style = MaterialTheme.typography.labelLarge, modifier = Modifier.weight(1f))
                Text(tx.source.name + if (tx.source.isBusiness) "（事業用）" else "", style = MaterialTheme.typography.labelLarge, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(tx.description.ifBlank { "（内容なし）" }, style = MaterialTheme.typography.titleLarge)
            Text(
                (if (inflow) "+" else "") + yen(tx.amount),
                style = MaterialTheme.typography.displaySmall,
                fontWeight = FontWeight.Bold,
                color = if (inflow) bizColor else MaterialTheme.colorScheme.onSurface,
            )
            val meta = listOfNotNull(fromLabel(tx.suggestionFrom), confidenceLabel(tx.confidence)).joinToString("・")
            Text("候補: " + label(tx.suggestion, env.accounts) + if (meta.isNotEmpty()) "（$meta）" else "")
            tx.reason?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
            if (tx.memo.isNotBlank()) Text("メモ: ${tx.memo}", style = MaterialTheme.typography.bodySmall)
            (tx.receiptId ?: tx.documentId)?.let { id ->
                TextButton(onClick = {
                    // 証憑はサーバーにある。ブラウザで開く(端末トークンが要るので Web の画面から開く)
                    context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("${env.store.server}/api/documents/$id")))
                }) { Text(if (tx.receiptId != null) "レシートを見る" else "元の明細を見る") }
            }
        }
    }

    Card(Modifier.fillMaxWidth()) {
        Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("事業にするときの扱い", style = MaterialTheme.typography.labelLarge)
            OutlinedButton(onClick = { picking = true }, modifier = Modifier.fillMaxWidth()) { Text(label(choice, env.accounts)) }
            if (choice.kind == "business" && env.accounts[choice.account]?.type == "expense") {
                Text("事業で使った割合（家事按分）: ${ratio.roundToInt()}%", style = MaterialTheme.typography.bodySmall)
                Slider(value = ratio, onValueChange = { ratio = it }, valueRange = 10f..100f, steps = 8)
            }
            OutlinedTextField(memo, { memo = it.take(200) }, label = { Text("メモ（例: 横浜→仙台の回送の帰り）") }, modifier = Modifier.fillMaxWidth(), singleLine = true)
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedButton(enabled = !busy, onClick = { onAct(Classification("private"), memo) }, modifier = Modifier.weight(1f)) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, null)
                    Text(" 私用", color = privColor)
                }
                TextButton(enabled = !busy, onClick = { onAct(null, memo) }) { Text("対象外") }
                Button(enabled = !busy, onClick = { onAct(businessChoice, memo) }, modifier = Modifier.weight(1f)) {
                    Text("事業 ")
                    Icon(Icons.AutoMirrored.Filled.ArrowForward, null)
                }
            }
            if (abs(offset.value) < 1f) Spacer(Modifier.height(0.dp))
        }
    }
    if (picking) {
        ChoiceDialog(env.accounts, inflow, onPick = {
            choice = it
            picking = false
        }, onDismiss = { picking = false })
    }
}
