package com.ttech.admin.data

import kotlinx.coroutines.runBlocking
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/** ログインの API の呼び方(パス・本文は GoTrue と同じ。呼び先はストアの /api/v1/auth/) */
class SupabaseAuthApiTest {
    private lateinit var server: MockWebServer
    private lateinit var api: SupabaseAuthApi

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
        api = SupabaseAuthApi(OkHttpClient(), server.url("/api/v1/auth/").toString())
    }

    @After
    fun tearDown() = server.close()

    private fun json(body: String, code: Int = 200) =
        MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build()

    // Better Auth のトークンは JWT ではない(user.id から ID を読む)
    private val sessionJson = """
        {"access_token":"opaque.sig","token_type":"bearer","expires_in":2592000,"expires_at":1790000000,
         "refresh_token":"opaque.sig","user":{"id":"u1","email":"a@example.com","factors":[]}}
    """.trimIndent()

    @Test
    fun `パスワードのログインは token grant_type=password に本文を送り、Authorization を付けない`() = runBlocking {
        server.enqueue(json(sessionJson))
        val tokens = api.signInWithPassword("a@example.com", "pw")
        val req = server.takeRequest()
        assertEquals("POST", req.method)
        assertEquals("/api/v1/auth/token", req.url.encodedPath)
        assertEquals("password", req.url.queryParameter("grant_type"))
        assertNull(req.headers["Authorization"])
        assertNull(req.headers["apikey"])
        val body = req.body!!.utf8()
        assertTrue(body.contains("\"email\":\"a@example.com\""))
        assertTrue(body.contains("\"password\":\"pw\""))
        val session = tokens.toSession(1_000)
        assertEquals("u1", session.userId)
        assertEquals(1790000000L, session.expiresAtEpochSec)
    }

    @Test
    fun `更新は refresh_token を送る`() = runBlocking {
        server.enqueue(json(sessionJson))
        api.refresh("opaque.sig")
        val req = server.takeRequest()
        assertEquals("refresh_token", req.url.queryParameter("grant_type"))
        assertTrue(req.body!!.utf8().contains("\"refresh_token\":\"opaque.sig\""))
    }

    @Test
    fun `TOTP は user の factors を読み、challenge と verify を呼ぶ`() = runBlocking {
        server.enqueue(json("""{"id":"u1","email":"a@example.com","factors":[{"id":"u1","factor_type":"totp","status":"verified"}]}"""))
        server.enqueue(json("""{"id":"ch1","type":"totp","expires_at":1790000000}"""))
        server.enqueue(json(sessionJson))
        assertEquals(listOf(TotpFactor("u1", true)), api.listTotpFactors("t1"))
        assertEquals("ch1", api.challengeTotp("t1", "u1"))
        api.verifyTotp("t1", "u1", "ch1", "123456")

        val user = server.takeRequest()
        assertEquals("GET", user.method)
        assertEquals("/api/v1/auth/user", user.url.encodedPath)
        assertEquals("Bearer t1", user.headers["Authorization"])
        assertEquals("/api/v1/auth/factors/u1/challenge", server.takeRequest().url.encodedPath)
        val verify = server.takeRequest()
        assertEquals("/api/v1/auth/factors/u1/verify", verify.url.encodedPath)
        val body = verify.body!!.utf8()
        assertTrue(body.contains("\"challenge_id\":\"ch1\""))
        assertTrue(body.contains("\"code\":\"123456\""))
    }

    @Test
    fun `ログアウトは logout をトークンつきで呼び、失敗しても例外を投げない`() = runBlocking {
        server.enqueue(MockResponse.Builder().code(500).body("boom").build())
        api.signOut("t1")
        val req = server.takeRequest()
        assertEquals("/api/v1/auth/logout", req.url.encodedPath)
        assertEquals("Bearer t1", req.headers["Authorization"])
    }

    @Test
    fun `400 のエラーはサーバーの msg を利用者向けのメッセージにする`() = runBlocking {
        server.enqueue(json("""{"error":"invalid_grant","error_description":"メールアドレスかパスワードが正しくありません","msg":"メールアドレスかパスワードが正しくありません","error_code":"invalid_credentials"}""", 400))
        try {
            api.signInWithPassword("a@example.com", "bad")
            fail("例外になるはず")
        } catch (e: AuthApiException) {
            assertEquals("メールアドレスかパスワードが正しくありません", e.message)
            assertEquals(400, e.status)
        }
    }
}
