package com.ttech.aoiro.domain

/**
 * 交通系 IC(FeliCa)の利用履歴を読むコマンドの組み立てと、応答の読み取り。
 * 履歴の中身(日付・駅・残高)の解釈はサーバーで行う。ここでは16バイトのブロックを取り出すだけ。
 */
object Felica {
    /** 交通系 IC のシステムコード */
    const val TRANSIT_SYSTEM = 0x0003

    /** 利用履歴のサービスコード(暗号化なしで読める) */
    const val HISTORY_SERVICE = 0x090F

    /** 交通系 IC が持つ履歴の最大件数 */
    const val MAX_HISTORY = 20

    /** Polling(システムコードを指定して、そのシステムの IDm を得る) */
    fun polling(systemCode: Int): ByteArray =
        byteArrayOf(6, 0x00, (systemCode shr 8).toByte(), (systemCode and 0xff).toByte(), 0x01, 0x0F)

    /** Polling の応答から IDm(8バイト)を取り出す */
    fun idmFromPolling(res: ByteArray): ByteArray? {
        if (res.size < 10 || res[1] != 0x01.toByte()) return null
        return res.copyOfRange(2, 10)
    }

    /** Read Without Encryption。blocks は読むブロック番号(1回に4つまで) */
    fun readWithoutEncryption(idm: ByteArray, service: Int, blocks: List<Int>): ByteArray {
        require(idm.size == 8 && blocks.isNotEmpty() && blocks.size <= 4)
        val body = ArrayList<Byte>()
        body += 0x06
        idm.forEach { body += it }
        body += 1 // サービスの数
        body += (service and 0xff).toByte() // リトルエンディアン
        body += (service shr 8).toByte()
        body += blocks.size.toByte()
        blocks.forEach {
            body += 0x80.toByte() // 2バイトのブロックリスト要素
            body += it.toByte()
        }
        return byteArrayOf((body.size + 1).toByte()) + body.toByteArray()
    }

    /** Read Without Encryption の応答からブロック(16バイトずつ)を取り出す。読めない(範囲外など)ときは null */
    fun blocksFromResponse(res: ByteArray): List<ByteArray>? {
        if (res.size < 13 || res[1] != 0x07.toByte()) return null
        if (res[10] != 0.toByte()) return null // ステータスフラグ1(0 が正常)
        val n = res[12].toInt() and 0xff
        if (res.size < 13 + n * 16) return null
        return (0 until n).map { i -> res.copyOfRange(13 + i * 16, 13 + (i + 1) * 16) }
    }

    fun hex(b: ByteArray): String = b.joinToString("") { "%02x".format(it.toInt() and 0xff) }

    /** 空き(全部0)のブロックか */
    fun isEmpty(b: ByteArray) = b.all { it == 0.toByte() }
}
