package com.ttech.aoiro

import com.ttech.aoiro.data.Classification
import com.ttech.aoiro.domain.Felica
import com.ttech.aoiro.domain.defaultChoice
import com.ttech.aoiro.domain.yen
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class FelicaTest {
    private val idm = ByteArray(8) { (it + 1).toByte() }

    @Test
    fun 履歴を読むコマンド() {
        val cmd = Felica.readWithoutEncryption(idm, Felica.HISTORY_SERVICE, listOf(0, 1))
        val expected = byteArrayOf(18, 0x06, 1, 2, 3, 4, 5, 6, 7, 8, 1, 0x0F, 0x09, 2, 0x80.toByte(), 0, 0x80.toByte(), 1)
        assertArrayEquals(expected, cmd)
        assertEquals(cmd.size, cmd[0].toInt())
    }

    @Test
    fun 応答からブロックを取り出す() {
        val data = ByteArray(32) { it.toByte() }
        val res = byteArrayOf(45, 0x07) + idm + byteArrayOf(0, 0, 2) + data
        val blocks = Felica.blocksFromResponse(res)!!
        assertEquals(2, blocks.size)
        assertEquals("000102030405060708090a0b0c0d0e0f", Felica.hex(blocks[0]))
        // ステータスがエラーなら null
        val err = byteArrayOf(13, 0x07) + idm + byteArrayOf(1, 0xA8.toByte(), 0)
        assertNull(Felica.blocksFromResponse(err))
    }

    @Test
    fun Pollingの応答からIDm() {
        val res = byteArrayOf(18, 0x01) + idm + ByteArray(8)
        assertArrayEquals(idm, Felica.idmFromPolling(res))
        assertNull(Felica.idmFromPolling(byteArrayOf(1, 2)))
    }

    @Test
    fun 表示() {
        assertEquals("¥1,234", yen(1234))
        assertEquals("−¥500", yen(-500))
        assertEquals(Classification("business", "400"), defaultChoice(null, 100))
        assertEquals(Classification("business", "599"), defaultChoice(Classification("private"), -100))
    }
}
