Vendored, pinned, unmodified except where noted (no runtime CDN).

| Path | Package | Version | Source | Note |
|---|---|---|---|---|
| d3-geo/d3-geo.js | d3-geo | 3.1.2 | https://cdn.jsdelivr.net/npm/d3-geo@3.1.2/+esm | only change: its `/npm/d3-array@…/+esm` import rewritten to `../d3-array/d3-array.js` |
| d3-array/d3-array.js | d3-array | 3.2.5 | https://cdn.jsdelivr.net/npm/d3-array@3.2.5/+esm | dependency of d3-geo |
| topojson-client/topojson-client.js | topojson-client | 3.1.0 | https://cdn.jsdelivr.net/npm/topojson-client@3.1.0/+esm | |
| world-atlas/countries-110m.json | world-atlas | 2.0.2 | https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json | Natural Earth (public domain); default view |
| world-atlas/countries-50m.json | world-atlas | 2.0.2 | https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-50m.json | loaded lazily when zoomed in past ~3x |

Each package keeps its LICENSE in its folder.
