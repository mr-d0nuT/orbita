// Natural Earth data for the globe: loading, land mask for the dotted sphere, country lookup.
// world-atlas topojson ids are ISO 3166-1 numeric codes; ISO2 is what the rest of the app uses.
import { feature, mesh } from '../../vendor/topojson-client/topojson-client.js';
import { geoContains, geoEquirectangular, geoPath } from '../../vendor/d3-geo/d3-geo.js';

const NUM = `004AF 008AL 010AQ 012DZ 016AS 020AD 024AO 028AG 031AZ 032AR 036AU 040AT 044BS 048BH 050BD 051AM 052BB
056BE 060BM 064BT 068BO 070BA 072BW 076BR 084BZ 086IO 090SB 092VG 096BN 100BG 104MM 108BI 112BY 116KH 120CM 124CA
132CV 136KY 140CF 144LK 148TD 152CL 156CN 158TW 170CO 174KM 178CG 180CD 184CK 188CR 191HR 192CU 196CY 203CZ 204BJ
208DK 212DM 214DO 218EC 222SV 226GQ 231ET 232ER 233EE 234FO 238FK 239GS 242FJ 246FI 248AX 250FR 258PF 260TF 262DJ
266GA 268GE 270GM 275PS 276DE 288GH 296KI 300GR 304GL 308GD 316GU 320GT 324GN 328GY 332HT 334HM 336VA 340HN 344HK
348HU 352IS 356IN 360ID 364IR 368IQ 372IE 376IL 380IT 384CI 388JM 392JP 398KZ 400JO 404KE 408KP 410KR 414KW 417KG
418LA 422LB 426LS 428LV 430LR 434LY 438LI 440LT 442LU 446MO 450MG 454MW 458MY 462MV 466ML 470MT 478MR 480MU 484MX
492MC 496MN 498MD 499ME 500MS 504MA 508MZ 512OM 516NA 520NR 524NP 528NL 531CW 533AW 534SX 540NC 548VU 554NZ 558NI 562NE
566NG 570NU 574NF 578NO 580MP 583FM 584MH 585PW 586PK 591PA 598PG 600PY 604PE 608PH 612PN 616PL 620PT 624GW 626TL
630PR 634QA 642RO 643RU 646RW 652BL 654SH 659KN 660AI 662LC 663MF 666PM 670VC 674SM 678ST 682SA 686SN 688RS 690SC
694SL 702SG 703SK 704VN 705SI 706SO 710ZA 716ZW 724ES 728SS 729SD 732EH 740SR 748SZ 752SE 756CH 760SY 762TJ 764TH
768TG 776TO 780TT 784AE 788TN 792TR 795TM 796TC 800UG 804UA 807MK 818EG 826GB 831GG 832JE 833IM 834TZ 840US 850VI
854BF 858UY 860UZ 862VE 876WF 882WS 887YE 894ZM`;
export const ID_TO_CC = Object.fromEntries(NUM.split(/\s+/).map((s) => [s.slice(0, 3), s.slice(3)]));
const BY_NAME = { Kosovo: 'XK' };

const ccOf = (f) => ID_TO_CC[String(f.id).padStart(3, '0')] || BY_NAME[f.properties?.name] || null;

// topology -> { land, borders, countries: [{ cc, f }] }
export function prepareWorld(topology) {
  const countries = feature(topology, topology.objects.countries).features
    .map((f) => ({ cc: ccOf(f), f })).filter((c) => c.cc);
  return {
    land: feature(topology, topology.objects.land),
    borders: mesh(topology, topology.objects.countries, (a, b) => a !== b),
    countries,
  };
}

export async function loadWorld(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`globe data ${res.status}`);
  return prepareWorld(await res.json());
}

// ISO2 of the country containing [lon, lat], or null (open sea / too small for this resolution).
export function countryAt(world, lon, lat) {
  const pt = [lon, lat];
  for (const c of world.countries) if (geoContains(c.f, pt)) return c.cc;
  return null;
}

// Land bitmap in equirectangular projection (`ppd` pixels per degree) -> isLand(lon, lat).
export function buildLandMask(world, ppd, makeCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h })) {
  const W = 360 * ppd, H = 180 * ppd, c = makeCanvas(W, H);
  const g = c.getContext('2d', { willReadFrequently: true });
  const proj = geoEquirectangular().scale(W / (2 * Math.PI)).translate([W / 2, H / 2]).precision(0.1);
  g.fillStyle = '#000'; g.beginPath(); geoPath(proj, g)(world.land); g.fill();
  const d = g.getImageData(0, 0, W, H).data, m = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) m[i] = d[i * 4 + 3] > 110 ? 1 : 0;
  return (lon, lat) => {
    const x = ((Math.floor((lon + 180) * ppd) % W) + W) % W, y = Math.max(0, Math.min(H - 1, Math.floor((90 - lat) * ppd)));
    return m[y * W + x] === 1;
  };
}
