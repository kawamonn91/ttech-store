package com.ttech.aoiro.ui

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import com.ttech.aoiro.data.Api
import com.ttech.aoiro.data.ApiException
import com.ttech.aoiro.data.TokenStore
import kotlinx.coroutines.launch

/** 初回: Web の設定画面で出した8文字のコードで、この端末を登録する */
@Composable
fun SetupScreen(store: TokenStore, onPaired: (String) -> Unit) {
    var server by remember { mutableStateOf(store.server) }
    var code by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(
        Modifier.fillMaxSize().safeDrawingPadding().verticalScroll(rememberScrollState()).padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text("あおいろ帳簿", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text("パソコンの Web 版で「設定 → スマホアプリ → 登録コードを出す」を押し、表示された8文字を入れてください。")
        OutlinedTextField(server, { server = it.trim() }, label = { Text("サーバー") }, singleLine = true, modifier = Modifier.fillMaxWidth())
        OutlinedTextField(
            code,
            { code = it.uppercase().filter { c -> c.isLetterOrDigit() }.take(8) },
            label = { Text("登録コード（8文字）") },
            singleLine = true,
            keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Characters),
            modifier = Modifier.fillMaxWidth(),
        )
        error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
        Button(
            enabled = !busy && code.length == 8 && server.startsWith("https://"),
            onClick = {
                busy = true
                error = null
                scope.launch {
                    try {
                        val token = Api(server, null).pair(code, Build.MODEL ?: "スマホ")
                        store.server = server
                        store.token = token
                        onPaired(token)
                    } catch (e: ApiException) {
                        error = e.message
                    } finally {
                        busy = false
                    }
                }
            },
            modifier = Modifier.fillMaxWidth(),
        ) { Text(if (busy) "登録しています…" else "この端末を登録") }
    }
}
