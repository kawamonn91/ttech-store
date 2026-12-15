package com.ttech.aoiro.data

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * サーバーの場所と端末トークン。トークンは Android Keystore の鍵(端末から取り出せない)で暗号化して保存する。
 * バックアップ・機種変更では持ち出さない(data_extraction_rules)。
 */
class TokenStore(context: Context) {
    private val prefs = context.getSharedPreferences("aoiro", Context.MODE_PRIVATE)

    var server: String
        get() = prefs.getString("server", null) ?: com.ttech.aoiro.BuildConfig.DEFAULT_SERVER
        set(v) = prefs.edit().putString("server", v.trimEnd('/')).apply()

    var token: String?
        get() = prefs.getString("token", null)?.let { runCatching { decrypt(it) }.getOrNull() }
        set(v) {
            if (v == null) prefs.edit().remove("token").apply() else prefs.edit().putString("token", encrypt(v)).apply()
        }

    /** 最後に選んだ口座(取り込み画面・IC 読み取りで使う) */
    var lastSourceId: Int
        get() = prefs.getInt("lastSource", -1)
        set(v) = prefs.edit().putInt("lastSource", v).apply()

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build(),
        )
        return gen.generateKey()
    }

    private fun encrypt(plain: String): String {
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val out = c.iv + c.doFinal(plain.toByteArray())
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    private fun decrypt(enc: String): String {
        val all = Base64.decode(enc, Base64.NO_WRAP)
        val c = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, all, 0, 12)) }
        return String(c.doFinal(all, 12, all.size - 12))
    }

    private companion object {
        const val ALIAS = "aoiro_token"
    }
}
