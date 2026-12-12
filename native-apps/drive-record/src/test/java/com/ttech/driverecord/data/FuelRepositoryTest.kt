package com.ttech.driverecord.data

import com.ttech.driverecord.domain.FuelEntry
import java.io.File
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class FuelRepositoryTest {
    @get:Rule
    val dir = TemporaryFolder()

    private fun entry(id: String, liters: Double) = FuelEntry(id = id, timeMs = id.toLong(), liters = liters, pricePerLiter = 170.0)

    @Test
    fun `同じ id で保存すると、件数を増やさずに置き換える`() = runTest {
        val file = File(dir.root, "fuel.json")
        val repo = FuelRepository(file)
        repo.save(entry("1", 30.0))
        repo.save(entry("2", 40.0))
        repo.save(entry("1", 35.5).copy(fullTank = false))

        // ファイルから読み直しても同じ
        val reread = FuelRepository(file).also { it.refresh() }
        assertEquals(listOf(entry("2", 40.0), entry("1", 35.5).copy(fullTank = false)), reread.entries.value)
    }
}
