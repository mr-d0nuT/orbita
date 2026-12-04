package io.github.mrd0nut.orbita.core

class ShareLink(
    val proto: String, val host: String, val port: Int, val cred: String, val tls: String,
    val sni: String?, val transport: String, val path: String?, val hostHeader: String?,
    val name: String, val raw: String, val params: Map<String, String>,
) {
    companion object {
        fun parse(line: String): ShareLink? = null // RED: aún sin implementar
    }
}
