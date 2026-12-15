package com.ttech.aoiro.domain

import com.ttech.aoiro.data.Account
import com.ttech.aoiro.data.Classification
import java.text.NumberFormat
import java.util.Locale

private val yenFormat = NumberFormat.getIntegerInstance(Locale.JAPAN)

fun yen(n: Long): String = (if (n < 0) "−" else "") + "¥" + yenFormat.format(kotlin.math.abs(n))

/** 振り分けの表示名 */
fun label(c: Classification?, accounts: Map<String, Account>): String = when (c?.kind) {
    null -> "候補なし"
    "business" -> "事業: " + (accounts[c.account]?.name ?: c.account) + (c.ratio?.takeIf { it < 100 }?.let { "（$it%）" } ?: "")
    "private" -> "私用"
    "advance" -> "立替（後で精算）"
    "transfer" -> "振替: " + (accounts[c.account]?.name ?: c.account)
    else -> c.kind
}

fun confidenceLabel(c: String?): String? = when (c) {
    "high" -> "確度 高"
    "medium" -> "確度 中"
    "low" -> "確度 低"
    else -> null
}

fun fromLabel(from: String?): String? = when (from) {
    "ai" -> "AI"
    "rule" -> "学習"
    "builtin" -> "辞書"
    else -> null
}

/** 事業にするときの初期の科目(候補が無ければ、入金は売上、支払いは雑費) */
fun defaultChoice(c: Classification?, amount: Long): Classification = when (c?.kind) {
    "business", "transfer", "advance" -> c
    else -> Classification("business", if (amount > 0) "400" else "599")
}
