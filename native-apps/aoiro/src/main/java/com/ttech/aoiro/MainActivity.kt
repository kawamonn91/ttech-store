package com.ttech.aoiro

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.graphics.Color
import com.ttech.aoiro.data.TokenStore
import com.ttech.aoiro.ui.AoiroApp
import com.ttech.common.theme.TtechTheme
import com.ttech.common.theme.TtechTintedSurfaces

class MainActivity : ComponentActivity() {
    /** 他のアプリ(銀行・カードのアプリ、写真)から共有されたファイル */
    private val shared = mutableStateOf<Uri?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val store = TokenStore(applicationContext)
        shared.value = sharedUri(intent)
        setContent {
            val seed = Color(0xFF1F6F5C)
            TtechTheme(seed = seed) {
                TtechTintedSurfaces(seed = seed, accent = Color(0xFFE0A030)) {
                    AoiroApp(store = store, shared = shared.value, onSharedHandled = { shared.value = null })
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        sharedUri(intent)?.let { shared.value = it }
    }

    private fun sharedUri(intent: Intent?): Uri? {
        if (intent?.action != Intent.ACTION_SEND) return null
        return if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_STREAM)
    }
}
