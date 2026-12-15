package com.ttech.aoiro.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import java.io.ByteArrayOutputStream
import java.io.IOException

data class PickedFile(val bytes: ByteArray, val name: String, val mime: String)

/**
 * 選んだ・撮ったファイルを読む。写真は長辺 2000px の JPEG に縮めて送る
 * (AI が読むのに十分で、通信量と AI の料金が減る。上りの細い回線でも速い)。
 */
fun readPicked(context: Context, uri: Uri): PickedFile {
    val cr = context.contentResolver
    val mime = cr.getType(uri) ?: "application/octet-stream"
    val name = cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
        if (c.moveToFirst()) c.getString(0) else null
    } ?: uri.lastPathSegment ?: "file"
    val bytes = cr.openInputStream(uri)?.use { it.readBytes() } ?: throw IOException("ファイルを読めませんでした")
    if (bytes.size > 20_000_000) throw IOException("ファイルが大きすぎます（20MB まで）")
    if (!mime.startsWith("image/")) return PickedFile(bytes, name, mime)
    return shrinkImage(bytes)?.let { PickedFile(it, name.substringBeforeLast('.') + ".jpg", "image/jpeg") } ?: PickedFile(bytes, name, mime)
}

private fun shrinkImage(bytes: ByteArray, maxEdge: Int = 2000): ByteArray? {
    val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
    val w = bounds.outWidth
    val h = bounds.outHeight
    if (w <= 0 || h <= 0) return null
    val long = maxOf(w, h)
    if (long <= maxEdge && bytes.size < 3_000_000) return null
    var sample = 1
    while (long / (sample * 2) >= maxEdge) sample *= 2
    val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size, BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
    val scale = maxEdge.toFloat() / maxOf(decoded.width, decoded.height)
    val bmp = if (scale < 1f) Bitmap.createScaledBitmap(decoded, (decoded.width * scale).toInt(), (decoded.height * scale).toInt(), true) else decoded
    return ByteArrayOutputStream().use { out ->
        bmp.compress(Bitmap.CompressFormat.JPEG, 85, out)
        out.toByteArray()
    }
}
