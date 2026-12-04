package io.github.mrd0nut.orbita.core

import org.json.JSONObject

data class VpnOpts(val logLevel: String = "info")
class ProbePlan(val json: String, val ports: List<Int?>)

object ConfigBuilder {
    fun outbound(s: ShareLink, tag: String): JSONObject? = null // RED
    fun vpn(servers: List<ShareLink>, opts: VpnOpts = VpnOpts()): String = "{}"
    fun probePlan(servers: List<ShareLink>, basePort: Int): ProbePlan = ProbePlan("{}", emptyList())
    fun probe(servers: List<ShareLink>, basePort: Int): String = "{}"
}
