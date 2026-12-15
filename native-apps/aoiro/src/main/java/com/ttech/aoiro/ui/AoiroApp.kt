package com.ttech.aoiro.ui

import android.net.Uri
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Assessment
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.ttech.aoiro.data.Account
import com.ttech.aoiro.data.Api
import com.ttech.aoiro.data.ApiException
import com.ttech.aoiro.data.TokenStore

/** 画面どうしで共有するもの */
class AppEnv(val store: TokenStore, val api: Api, val accounts: Map<String, Account>, val snackbar: SnackbarHostState, val onUnauthorized: () -> Unit) {
    /** API を呼び、失敗したら下に短く知らせる。端末の登録が外れていたら登録画面に戻す */
    suspend fun <T> run(block: suspend (Api) -> T): T? = try {
        block(api)
    } catch (e: ApiException) {
        if (e.status == 401) onUnauthorized()
        snackbar.showSnackbar(e.message ?: "失敗しました")
        null
    }
}

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val TABS = listOf(
    Tab("home", "ホーム", Icons.Filled.Home),
    Tab("swipe", "振り分け", Icons.Filled.SwapHoriz),
    Tab("import", "取り込み", Icons.Filled.UploadFile),
    Tab("report", "決算書", Icons.Filled.Assessment),
)

@Composable
fun AoiroApp(store: TokenStore, shared: Uri?, onSharedHandled: () -> Unit) {
    var token by remember { mutableStateOf(store.token) }
    val current = token
    if (current == null) {
        SetupScreen(store) { token = it }
        return
    }
    val snackbar = remember { SnackbarHostState() }
    val api = remember(current, store.server) { Api(store.server, current) }
    var accounts by remember { mutableStateOf<Map<String, Account>>(emptyMap()) }
    val env = remember(api, accounts) {
        AppEnv(store, api, accounts, snackbar) {
            store.token = null
            token = null
        }
    }
    LaunchedEffect(api) {
        env.run { it.me() }?.let { me -> accounts = me.accounts.associateBy { it.code } }
    }

    val nav = rememberNavController()
    val entry by nav.currentBackStackEntryAsState()
    LaunchedEffect(shared) {
        if (shared != null) nav.navigate("import") { launchSingleTop = true }
    }
    Scaffold(
        snackbarHost = { SnackbarHost(snackbar) },
        bottomBar = {
            NavigationBar {
                TABS.forEach { t ->
                    NavigationBarItem(
                        selected = entry?.destination?.route == t.route,
                        onClick = {
                            nav.navigate(t.route) {
                                popUpTo("home") { saveState = true }
                                launchSingleTop = true
                                restoreState = true
                            }
                        },
                        icon = { Icon(t.icon, contentDescription = null) },
                        label = { Text(t.label) },
                    )
                }
            }
        },
    ) { pad ->
        NavHost(nav, startDestination = "home", modifier = Modifier.padding(pad)) {
            composable("home") { HomeScreen(env, onOpen = { nav.navigate(it) }) }
            composable("swipe") { SwipeScreen(env) }
            composable("import") { ImportScreen(env, shared, onSharedHandled, onOpenIc = { nav.navigate("ic") }) }
            composable("ic") { IcScreen(env) }
            composable("report") { ReportScreen(env) }
            composable("settings") { SettingsScreen(env, onOpenIc = { nav.navigate("ic") }) }
        }
    }
}
