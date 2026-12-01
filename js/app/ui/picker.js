// Selector de país: la píldora de abajo (chip) y la hoja con búsqueda, filtro «para vídeo» y orden.
// Los nombres de país llegan de geo.js (no de las fuentes); aun así todo va con textContent.
import { h, fill, icon } from './dom.js';
import { countryName, flag, CENTROIDS } from '../../shared/geo.js';
import { plausibleMs, fmtMs } from '../../shared/latency.js';

const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const SORTS = [
  { id: 'ms', label: 'Más rápidos para ti', cmp: (a, b) => (a.ms ?? 1e9) - (b.ms ?? 1e9) || b.responding - a.responding },
  { id: 'n', label: 'Más servidores', cmp: (a, b) => b.responding - a.responding || (a.ms ?? 1e9) - (b.ms ?? 1e9) },
  { id: 'name', label: 'Por nombre', cmp: (a, b) => a.name.localeCompare(b.name, 'es') },
];
const signal = (ms) => (ms == null ? 0 : ms < 80 ? 4 : ms < 160 ? 3 : ms < 320 ? 2 : 1);

export const respText = (n) => `${n} ${n === 1 ? 'responde' : 'responden'}`;

export function viasText(c) {
  const out = [];
  if (c.vias?.vpn > 0) out.push('⚡ VPN');
  if (c.vias?.vpngate > 0) out.push('🛡 VPN Gate');
  if (c.vias?.tor > 0) out.push('🧅 Tor');
  return out.join(' · ');
}
export function videoBadges(c, usable) {
  if (!usable || !c?.video) return [];
  const v = [];
  if (c.video.netflix) v.push('Netflix');
  if (c.video.youtube) v.push('YouTube');
  return v;
}

export function createPicker({ sheets, onSelect, onVideo }) {
  const $ = (id) => document.getElementById(id);
  const chip = $('chip'), list = $('list'), q = $('q'), fVideo = $('fVideo'), sortBtn = $('sort');
  let model = null, sortIdx = 0, video = false, homePick = null;
  const head = { t: $('hP'), p: document.querySelector('#sheetPaises .sh-head p'), f: document.querySelector('#sheetPaises .filters') };
  const T0 = { t: head.t.textContent, p: head.p.textContent };
  sheets.onClose((id) => { if (id === 'sheetPaises' && homePick) setHomeMode(null); });
  function setHomeMode(cb) {
    homePick = cb;
    head.t.textContent = cb ? 'Mi país' : T0.t;
    head.p.textContent = cb ? 'El país desde el que te conectas (donde estás ahora)' : T0.p;
    head.f.hidden = Boolean(cb);
    q.value = '';
  }

  chip.addEventListener('click', () => { sheets.open('sheetPaises'); renderList(); });
  q.addEventListener('input', renderList);
  fVideo.addEventListener('click', () => { video = !video; fVideo.setAttribute('aria-pressed', String(video)); onVideo(video); renderList(); });
  sortBtn.addEventListener('click', () => { sortIdx = (sortIdx + 1) % SORTS.length; $('sortTxt').textContent = SORTS[sortIdx].label; renderList(); });

  function renderChip() {
    const { countries, selected, eff, robotUsable, connected } = model;
    const c = countries.find((x) => x.cc === eff);
    $('chipFlag').textContent = eff ? flag(eff) : '🌐';
    if (!eff) { fill($('chipTitle'), 'Elegir país'); $('chipMeta').textContent = model.loading ? 'Buscando servidores…' : 'Sin servidores todavía'; fill($('chipTags')); return; }
    fill($('chipTitle'), selected === 'AUTO' ? [h('em', {}, 'Automático'), ` → ${countryName(eff)}`] : countryName(eff));
    $('chipMeta').textContent = c
      ? `${connected ? 'Saliendo por ' + countryName(eff) + ' · ' : ''}${respText(c.responding)}${plausibleMs(c.bestMs, model.lat, c.cc) != null ? ` · ${fmtMs(c.bestMs, model.lat, c.cc)}` : ''}`
      : 'Sin datos aún';
    const via = c ? viasText(c) : '';
    fill($('chipTags'), via ? h('span', { class: 'route' }, via) : null, ...(c ? videoBadges(c, robotUsable).map((t) => h('span', { class: 'vid' }, t)) : []));
  }

  function row(c) {
    const on = model.selected === c.cc;
    const vids = videoBadges(c, model.robotUsable);
    const s = signal(c.ms);
    return h('li', {}, h('button', { class: 'row', type: 'button', 'aria-pressed': on, 'data-cc': c.cc, onclick: () => { onSelect(c.cc); sheets.close(); } },
      h('span', { class: 'flag-ball' }, flag(c.cc)),
      h('span', { class: 'row-main' },
        h('span', { class: 'row-name' }, countryName(c.cc)),
        h('span', { class: 'row-meta' }, `${respText(c.responding)} · ${viasText(c) || 'sin vías'}`),
        vids.length ? h('span', { class: 'row-vid' }, vids.join(' · ')) : null),
      h('span', { class: 'row-ms' }, h('b', {}, fmtMs(c.bestMs, model.lat, c.cc)), h('span', { class: `sig s${s}` }, h('i'), h('i'), h('i'), h('i'))),
      icon('M4 10.5l4 4 8-9', { size: 20, stroke: 1.8, cls: 'tick' })));
  }

  function renderHomeList() {
    const text = norm(q.value.trim());
    const rows = Object.keys(CENTROIDS).map((cc) => ({ cc, name: countryName(cc) }))
      .filter((c) => !text || norm(c.name).includes(text) || c.cc.toLowerCase() === text).sort((a, b) => a.name.localeCompare(b.name, 'es'));
    fill(list, rows.map((c) => h('li', {}, h('button', { class: 'row', type: 'button', 'aria-pressed': model.home === c.cc, 'data-cc': c.cc, onclick: () => { const cb = homePick; cb(c.cc); sheets.close(); } },
      h('span', { class: 'flag-ball' }, flag(c.cc)), h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, c.name)), icon('M4 10.5l4 4 8-9', { size: 20, stroke: 1.8, cls: 'tick' })))));
  }

  function renderList() {
    if (!model || sheets.current !== 'sheetPaises') return;
    if (homePick) return renderHomeList();
    const text = norm(q.value.trim());
    let rows = model.countries.filter((c) => c.responding > 0 || c.vias?.vpn > 0 || c.vias?.vpngate > 0 || c.vias?.tor > 0);
    if (text) rows = rows.filter((c) => norm(countryName(c.cc)).includes(text) || c.cc.toLowerCase() === text);
    if (video) rows = rows.filter((c) => c.video?.netflix || c.video?.youtube);
    rows = rows.map((c) => ({ ...c, name: countryName(c.cc), ms: plausibleMs(c.bestMs, model.lat, c.cc) })).sort(SORTS[sortIdx].cmp);
    const items = [];
    if (!text && !video) {
      const auto = model.countries.find((c) => c.cc === model.autoPick);
      items.push(h('li', {}, h('button', { class: 'row auto', type: 'button', 'aria-pressed': model.selected === 'AUTO', onclick: () => { onSelect('AUTO'); sheets.close(); } },
        h('span', { class: 'flag-ball' }, '✦'),
        h('span', { class: 'row-main' }, h('span', { class: 'row-name' }, 'Automático'), h('span', { class: 'row-meta' }, auto ? `Ahora: ${flag(auto.cc)} ${countryName(auto.cc)}, el mejor para ti` : 'Elige el mejor país por ti')),
        h('span', { class: 'row-ms' }))));
    }
    for (const c of rows) items.push(row(c));
    if (!rows.length) items.push(h('li', {}, h('p', { class: 'empty' }, 'Ningún país coincide.')));
    fill(list, items);
  }

  return {
    render(m) { model = m; renderChip(); renderList(); },
    refreshList: renderList,
    // «Mi país»: elegir a mano el país real (gana a la detección automática)
    openHome(cb) { setHomeMode(cb); sheets.open('sheetPaises'); renderList(); },
  };
}
