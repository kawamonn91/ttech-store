package com.ttech.aoiro.data

import android.nfc.Tag
import android.nfc.tech.NfcF
import com.ttech.aoiro.domain.Felica
import java.io.IOException

/** 読み取った交通系 IC の履歴。idm はカードの番号(サーバーにはハッシュにして保存される) */
data class IcRead(val idm: String, val blocks: List<String>)

/** NFC でかざされたカードから利用履歴(最大20件)を読む。読み取りは数十ミリ秒で終わる */
object IcReader {
    fun read(tag: Tag): IcRead {
        val nfc = NfcF.get(tag) ?: throw IOException("交通系 IC(FeliCa)ではありません")
        nfc.use { f ->
            f.connect()
            f.timeout = 1000
            val idm = Felica.idmFromPolling(f.transceive(Felica.polling(Felica.TRANSIT_SYSTEM)))
                ?: throw IOException("交通系 IC として読めませんでした")
            val blocks = ArrayList<String>()
            var no = 0
            while (no < Felica.MAX_HISTORY) {
                // 4件ずつ読み、だめなら1件ずつ(カードによって1回に読める数が違う)
                val chunk = (no until minOf(no + 4, Felica.MAX_HISTORY)).toList()
                val got = Felica.blocksFromResponse(f.transceive(Felica.readWithoutEncryption(idm, Felica.HISTORY_SERVICE, chunk)))
                    ?: Felica.blocksFromResponse(f.transceive(Felica.readWithoutEncryption(idm, Felica.HISTORY_SERVICE, listOf(no))))
                    ?: break
                val nonEmpty = got.filterNot(Felica::isEmpty)
                nonEmpty.forEach { blocks += Felica.hex(it) }
                if (nonEmpty.size < got.size) break
                no += got.size
            }
            if (blocks.isEmpty()) throw IOException("履歴がありませんでした")
            return IcRead(Felica.hex(idm), blocks)
        }
    }
}
