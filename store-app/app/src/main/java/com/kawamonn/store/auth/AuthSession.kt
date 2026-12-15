package com.kawamonn.store.auth

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** 認証トークンの端末内保存。テストで差し替えられるよう、実装(SharedPreferences)と切り離す */
interface AuthSession {
    data class Stored(val accessToken: String, val refreshToken: String, val userId: String, val email: String?)

    fun load(): Stored?
    fun save(session: AuthSessionData)
    fun clear()
}

interface TokenCipher {
    fun encrypt(plain: String): String
    fun decrypt(encoded: String): String
}

class KeystoreTokenCipher(private val alias: String = KEY_ALIAS) : TokenCipher {
    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return gen.generateKey()
    }

    override fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val out = cipher.iv + cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return Base64.encodeToString(out, Base64.NO_WRAP)
    }

    override fun decrypt(encoded: String): String {
        val all = Base64.decode(encoded, Base64.NO_WRAP)
        require(all.size > IV_SIZE) { "Invalid ciphertext" }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply {
            init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(TAG_BITS, all, 0, IV_SIZE))
        }
        return String(cipher.doFinal(all, IV_SIZE, all.size - IV_SIZE), Charsets.UTF_8)
    }

    private companion object {
        const val KEY_ALIAS = "store_auth_session"
        const val IV_SIZE = 12
        const val TAG_BITS = 128
    }
}

/**
 * トークンを Android Keystore の AES-GCM 鍵で暗号化して保存する。
 * 0.7.0 以前の平文トークンが残っている場合は初回読み込み時に自動で暗号化形式へ移行する。
 */
class SharedPreferencesAuthSession(
    private val prefs: SharedPreferences,
    private val cipher: TokenCipher = KeystoreTokenCipher(),
) : AuthSession {

    constructor(context: Context) : this(
        context.getSharedPreferences("auth", Context.MODE_PRIVATE),
        KeystoreTokenCipher(),
    )

    override fun load(): AuthSession.Stored? {
        val userId = prefs.getString(KEY_USER_ID, null) ?: return null
        val email = prefs.getString(KEY_EMAIL, null)
        val encAccess = prefs.getString(KEY_ACCESS_ENC, null)
        val encRefresh = prefs.getString(KEY_REFRESH_ENC, null)
        if (encAccess != null && encRefresh != null) {
            val access = runCatching { cipher.decrypt(encAccess) }.getOrNull()
            val refresh = runCatching { cipher.decrypt(encRefresh) }.getOrNull()
            if (access != null && refresh != null) {
                return AuthSession.Stored(access, refresh, userId, email)
            }
            clear()
            return null
        }

        // 旧バージョンの平文トークンが残っていれば暗号化して移行する
        val plainAccess = prefs.getString(KEY_ACCESS, null) ?: return null
        val plainRefresh = prefs.getString(KEY_REFRESH, null) ?: return null
        runCatching {
            prefs.edit()
                .putString(KEY_ACCESS_ENC, cipher.encrypt(plainAccess))
                .putString(KEY_REFRESH_ENC, cipher.encrypt(plainRefresh))
                .remove(KEY_ACCESS)
                .remove(KEY_REFRESH)
                .apply()
        }
        return AuthSession.Stored(plainAccess, plainRefresh, userId, email)
    }

    override fun save(session: AuthSessionData) {
        prefs.edit()
            .putString(KEY_ACCESS_ENC, cipher.encrypt(session.accessToken))
            .putString(KEY_REFRESH_ENC, cipher.encrypt(session.refreshToken))
            .putString(KEY_USER_ID, session.user.id)
            .putString(KEY_EMAIL, session.user.email)
            .remove(KEY_ACCESS)
            .remove(KEY_REFRESH)
            .apply()
    }

    override fun clear() = prefs.edit().clear().apply()

    private companion object {
        const val KEY_ACCESS = "access_token"
        const val KEY_REFRESH = "refresh_token"
        const val KEY_ACCESS_ENC = "access_token_enc"
        const val KEY_REFRESH_ENC = "refresh_token_enc"
        const val KEY_USER_ID = "user_id"
        const val KEY_EMAIL = "email"
    }
}
