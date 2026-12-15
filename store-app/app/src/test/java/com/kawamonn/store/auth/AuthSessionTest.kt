package com.kawamonn.store.auth

import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import java.util.Base64

class AuthSessionTest {
    private class FakeCipher : TokenCipher {
        override fun encrypt(plain: String): String =
            "enc:" + Base64.getEncoder().encodeToString(plain.toByteArray(Charsets.UTF_8))

        override fun decrypt(encoded: String): String {
            require(encoded.startsWith("enc:")) { "corrupt" }
            return String(Base64.getDecoder().decode(encoded.removePrefix("enc:")), Charsets.UTF_8)
        }
    }

    private class InMemorySharedPreferences : SharedPreferences {
        val map = mutableMapOf<String, Any?>()
        override fun getAll(): MutableMap<String, *> = map
        override fun getString(key: String?, defValue: String?): String? = map[key] as? String ?: defValue
        override fun getStringSet(key: String?, defValues: MutableSet<String>?): MutableSet<String>? = defValues
        override fun getInt(key: String?, defValue: Int): Int = map[key] as? Int ?: defValue
        override fun getLong(key: String?, defValue: Long): Long = map[key] as? Long ?: defValue
        override fun getFloat(key: String?, defValue: Float): Float = map[key] as? Float ?: defValue
        override fun getBoolean(key: String?, defValue: Boolean): Boolean = map[key] as? Boolean ?: defValue
        override fun contains(key: String?): Boolean = map.containsKey(key)
        override fun edit(): SharedPreferences.Editor = Editor(map)
        override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}
        override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener?) {}

        private class Editor(private val target: MutableMap<String, Any?>) : SharedPreferences.Editor {
            private val ops = mutableListOf<() -> Unit>()
            override fun putString(key: String?, value: String?) = apply { ops += { if (key != null) target[key] = value } }
            override fun putStringSet(key: String?, values: MutableSet<String>?) = this
            override fun putInt(key: String?, value: Int) = apply { ops += { if (key != null) target[key] = value } }
            override fun putLong(key: String?, value: Long) = apply { ops += { if (key != null) target[key] = value } }
            override fun putFloat(key: String?, value: Float) = apply { ops += { if (key != null) target[key] = value } }
            override fun putBoolean(key: String?, value: Boolean) = apply { ops += { if (key != null) target[key] = value } }
            override fun remove(key: String?) = apply { ops += { if (key != null) target.remove(key) } }
            override fun clear() = apply { ops += { target.clear() } }
            override fun commit(): Boolean { apply(); return true }
            override fun apply() { ops.forEach { it() }; ops.clear() }
        }
    }

    @Test
    fun saveAndLoadEncryptsTokens() {
        val prefs = InMemorySharedPreferences()
        val store = SharedPreferencesAuthSession(prefs, FakeCipher())
        store.save(AuthSessionData("acc-123", "ref-456", 3600L, AuthUser("u1", "a@example.com")))

        assertNull(prefs.getString("access_token", null))
        assertNull(prefs.getString("refresh_token", null))
        assertEquals(AuthSession.Stored("acc-123", "ref-456", "u1", "a@example.com"), store.load())
    }

    @Test
    fun migratesLegacyPlaintextTokensOnLoad() {
        val prefs = InMemorySharedPreferences()
        prefs.map["access_token"] = "old-acc"
        prefs.map["refresh_token"] = "old-ref"
        prefs.map["user_id"] = "u2"
        prefs.map["email"] = "old@example.com"

        val store = SharedPreferencesAuthSession(prefs, FakeCipher())
        val loaded = store.load()

        assertEquals(AuthSession.Stored("old-acc", "old-ref", "u2", "old@example.com"), loaded)
        assertNull(prefs.getString("access_token", null))
        assertNull(prefs.getString("refresh_token", null))
        assertEquals("enc:" + Base64.getEncoder().encodeToString("old-acc".toByteArray()), prefs.getString("access_token_enc", null))
    }

    @Test
    fun clearsCorruptedEncryptedTokens() {
        val prefs = InMemorySharedPreferences()
        prefs.map["access_token_enc"] = "broken"
        prefs.map["refresh_token_enc"] = "broken"
        prefs.map["user_id"] = "u3"

        val store = SharedPreferencesAuthSession(prefs, FakeCipher())
        assertNull(store.load())
        assertNull(prefs.getString("access_token_enc", null))
    }
}
