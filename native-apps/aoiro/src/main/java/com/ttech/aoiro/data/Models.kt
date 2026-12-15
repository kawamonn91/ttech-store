package com.ttech.aoiro.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// サーバー(あおいろ帳簿)の /api/v1 の形

@Serializable
data class Account(val code: String, val name: String, val type: String, val hint: String? = null)

@Serializable
data class Me(val actor: String, val accounts: List<Account>)

@Serializable
data class AiUsage(val calls: Int = 0, val usd: Double = 0.0)

@Serializable
data class Summary(
    val year: Int,
    val pending: Int,
    val sales: Long,
    val expenses: Long,
    val beforeDeduction: Long,
    val income: Long,
    val monthlySales: List<Long>,
    val ai: AiUsage = AiUsage(),
)

@Serializable
data class Source(
    val id: Int,
    val name: String,
    val kind: String,
    @SerialName("is_business") val isBusiness: Boolean,
    @SerialName("account_code") val accountCode: String,
)

/** 明細の扱い。kind は business / private / advance / transfer */
@Serializable
data class Classification(val kind: String, val account: String? = null, val ratio: Int? = null)

@Serializable
data class PendingTx(
    val id: Long,
    @SerialName("source_id") val sourceId: Int,
    val date: String,
    val amount: Long,
    val description: String,
    val memo: String = "",
    val origin: String = "",
    @SerialName("document_id") val documentId: Long? = null,
    @SerialName("receipt_id") val receiptId: Long? = null,
    val suggestion: Classification? = null,
    val suggestionFrom: String? = null,
    val confidence: String? = null,
    val reason: String? = null,
    val source: Source,
)

@Serializable
data class PendingList(val items: List<PendingTx>, val total: Int)

@Serializable
data class HistoryTx(
    val id: Long,
    val date: String,
    val amount: Long,
    val description: String,
    val status: String,
    val classification: Classification? = null,
    @SerialName("source_name") val sourceName: String = "",
)

@Serializable
data class ReceiptInfo(
    val date: String,
    val vendor: String,
    val total: Long,
    @SerialName("invoice_number") val invoiceNumber: String? = null,
    val matchedTxId: Long? = null,
    val createdTxId: Long? = null,
)

@Serializable
data class IngestResult(val kind: String, val inserted: Int, val duplicated: Int, val detail: String, val receipt: ReceiptInfo? = null)

@Serializable
data class IcResult(
    val inserted: Int,
    val duplicated: Int,
    val noAmount: Int,
    val balance: Int? = null,
    val unknownStations: List<String> = emptyList(),
    val detail: String = "",
)

@Serializable
data class UnknownStation(val code: String, val uses: Int, @SerialName("last_date") val lastDate: String, val sample: String)

@Serializable
data class Suggested(val suggested: Int)

@Serializable
data class Confirmed(val confirmed: Int, val failed: Int)

@Serializable
data class ExpenseLine(val line: Int, val name: String, val amount: Long)

@Serializable
data class BlueReturn(
    val year: Int,
    val sales: Long,
    val expenses: List<ExpenseLine>,
    val expenseTotal: Long,
    val beforeDeduction: Long,
    val deduction: Long,
    val income: Long,
    val monthlySales: List<Long>,
)

@Serializable
data class NameAmount(val name: String, val amount: Long)

@Serializable
data class BalanceSheet(val assets: List<NameAmount>, val liabilities: List<NameAmount>, val capital: Long, val profit: Long, val balanced: Boolean)

@Serializable
data class Report(val blue: BlueReturn, val bs: BalanceSheet)

@Serializable
data class PairResponse(val token: String)

@Serializable
data class ErrorResponse(val error: String)
