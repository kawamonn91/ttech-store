package com.ttech.aoiro.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.KSerializer
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

class ApiException(val status: Int, message: String) : Exception(message)

val AoiroJson = Json {
    ignoreUnknownKeys = true
    explicitNulls = false
    encodeDefaults = false
}

/** あおいろ帳簿サーバーの /api/v1。token は端末登録で受け取ったもの */
class Api(
    private val baseUrl: String,
    private val token: String?,
    private val http: OkHttpClient = defaultClient,
) {
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    private suspend fun <T> call(method: String, path: String, body: RequestBody?, ser: KSerializer<T>): T = withContext(Dispatchers.IO) {
        val req = Request.Builder()
            .url("${baseUrl.trimEnd('/')}/api/v1/$path")
            .method(method, body)
            .apply { token?.let { header("Authorization", "Bearer $it") } }
            .build()
        try {
            http.newCall(req).execute().use { res ->
                val text = res.body.string()
                if (!res.isSuccessful) {
                    val msg = runCatching { AoiroJson.decodeFromString(ErrorResponse.serializer(), text).error }.getOrNull()
                    throw ApiException(res.code, msg ?: "サーバーの応答が正しくありません（${res.code}）")
                }
                AoiroJson.decodeFromString(ser, text)
            }
        } catch (e: IOException) {
            throw ApiException(0, "サーバーにつながりません。電波の状態を確かめてください")
        }
    }

    private suspend fun <T> get(path: String, ser: KSerializer<T>) = call("GET", path, null, ser)
    private suspend fun <T> post(path: String, json: String, ser: KSerializer<T>) = call("POST", path, json.toRequestBody(jsonType), ser)

    suspend fun pair(code: String, name: String): String =
        post("pair", buildJsonObject { put("code", code); put("name", name) }.toString(), PairResponse.serializer()).token

    suspend fun me() = get("me", Me.serializer())
    suspend fun summary(year: Int) = get("summary?year=$year", Summary.serializer())
    suspend fun sources() = get("sources", ListSerializer(Source.serializer()))
    suspend fun pending() = get("pending", PendingList.serializer())
    suspend fun history() = get("history", ListSerializer(HistoryTx.serializer()))
    suspend fun report(year: Int) = get("report?year=$year", Report.serializer())

    suspend fun classify(id: Long, c: Classification, memo: String?) {
        val body = buildJsonObject {
            put("classification", AoiroJson.encodeToJsonElement(Classification.serializer(), c))
            put("learn", true)
            if (!memo.isNullOrBlank()) put("memo", memo.take(200))
        }
        post("tx/$id/classify", body.toString(), Ok.serializer())
    }

    suspend fun skip(id: Long) = post("tx/$id/skip", "{}", Ok.serializer())
    suspend fun unclassify(id: Long) = post("tx/$id/unclassify", "{}", Ok.serializer())
    suspend fun aiSuggest() = post("ai/suggest", "{}", Suggested.serializer())
    suspend fun confirmConfident() = post("confirm-confident", "{}", Confirmed.serializer())

    /** レシート(kind = receipt)か、明細のファイル(CSV・PDF・画像) */
    suspend fun ingest(bytes: ByteArray, fileName: String, mime: String, receipt: Boolean, sourceId: Int?): IngestResult {
        val body = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", fileName, bytes.toRequestBody(mime.toMediaType()))
            .apply {
                if (receipt) addFormDataPart("kind", "receipt")
                sourceId?.let { addFormDataPart("sourceId", it.toString()) }
            }
            .build()
        return call("POST", "ingest", body, IngestResult.serializer())
    }

    suspend fun icHistory(sourceId: Int, idm: String, blocks: List<String>): IcResult {
        val body = buildJsonObject {
            put("sourceId", sourceId)
            put("idm", idm)
            putJsonArray("blocks") { blocks.forEach { add(JsonPrimitive(it)) } }
        }
        return post("ic/history", body.toString(), IcResult.serializer())
    }

    suspend fun unknownStations() = get("stations/unknown", ListSerializer(UnknownStation.serializer()))
    suspend fun registerStation(code: String, name: String) =
        post("stations", buildJsonObject { put("code", code); put("name", name) }.toString(), Updated.serializer())

    fun documentUrl(id: Long) = "${baseUrl.trimEnd('/')}/api/v1/documents/$id"

    companion object {
        val defaultClient: OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            // AI の読み取りは時間がかかることがある
            .readTimeout(150, TimeUnit.SECONDS)
            .writeTimeout(60, TimeUnit.SECONDS)
            .build()
    }
}

@kotlinx.serialization.Serializable
data class Ok(val ok: Boolean = true)

@kotlinx.serialization.Serializable
data class Updated(val updated: Int = 0)
