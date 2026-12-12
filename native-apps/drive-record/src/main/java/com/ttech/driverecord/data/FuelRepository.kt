package com.ttech.driverecord.data

import com.ttech.driverecord.domain.DriveJson
import com.ttech.driverecord.domain.FuelEntry
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString

/** 給油の記録の保管庫。件数は多くないので、1つの JSON ファイルにまとめて持つ */
class FuelRepository(private val file: File) {
    private val _entries = MutableStateFlow<List<FuelEntry>>(emptyList())
    /** 新しい順 */
    val entries: StateFlow<List<FuelEntry>> = _entries.asStateFlow()

    suspend fun refresh() = withContext(Dispatchers.IO) {
        _entries.value = read().sortedByDescending { it.timeMs }
    }

    /** 記録する。同じ id の記録があれば置き換える(編集) */
    suspend fun save(entry: FuelEntry) = withContext(Dispatchers.IO) {
        write(read().filter { it.id != entry.id } + entry)
        refresh()
    }

    suspend fun delete(id: String) = withContext(Dispatchers.IO) {
        write(read().filter { it.id != id })
        refresh()
    }

    suspend fun deleteAll() = withContext(Dispatchers.IO) {
        file.delete()
        refresh()
    }

    private fun read(): List<FuelEntry> =
        file.takeIf { it.exists() }?.let { runCatching { DriveJson.decodeFromString<List<FuelEntry>>(it.readText()) }.getOrNull() } ?: emptyList()

    /** 書きかけで壊れないよう、別のファイルに書いてから置き換える */
    private fun write(list: List<FuelEntry>) {
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, file.name + ".tmp")
        tmp.writeText(DriveJson.encodeToString(list.sortedBy { it.timeMs }))
        if (!tmp.renameTo(file)) {
            file.delete()
            tmp.renameTo(file)
        }
    }
}
