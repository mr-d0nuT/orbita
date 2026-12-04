// Pinta un plan de handoffPlan(): pasos numerados, botón principal, texto para copiar (plan B) y enlace de instalación.
import { h } from './dom.js';
import { copyText, openLink, downloadOvpn } from '../deliver.js';
import { nativeConnect } from '../native.js';

// run(plan.primary) según su tipo. Devuelve { copied, opened }.
export async function runPrimary(primary, { download } = {}) {
  let copied = false, opened = false;
  if (primary.kind === 'clipboard' || primary.kind === 'clipboard+open') copied = await copyText(primary.text || '');
  if (primary.kind === 'clipboard+open' && copied) { openLink(primary.href); opened = true; }
  else if (primary.kind === 'link' || primary.kind === 'store') { openLink(primary.href); opened = true; }
  else if (primary.kind === 'native') opened = nativeConnect({ cc: primary.cc, name: primary.name, links: primary.links });
  else if (primary.kind === 'download') { opened = await downloadOvpn(primary.href); if (!opened) { openLink(primary.href); opened = true; } }
  return { copied, opened };
}

export function planView(plan, { onDone, note } = {}) {
  const kids = [];
  if (note) kids.push(h('p', { class: 'plan-note' }, note));
  kids.push(h('ol', { class: 'steps' }, plan.steps.map((s) => h('li', {}, s))));
  const btns = [];
  const p = plan.primary;
  const label = { 'clipboard+open': 'Copiar y abrir la app', clipboard: 'Copiar enlaces', link: 'Abrir la app', store: 'Abrir tienda', download: 'Descargar perfil' }[p.kind] || 'Continuar';
  btns.push(h('button', { class: 'btn primary', type: 'button', onclick: async (e) => { const b = e.currentTarget; const r = await runPrimary(p); b.textContent = r.copied ? 'Copiado ✓' : label; onDone?.(r); } }, label));
  if (plan.install) btns.push(h('a', { class: 'btn ghost linkbtn', href: plan.install.href, target: '_blank', rel: 'noopener' }, `Instalar ${plan.install.name}`));
  kids.push(h('div', { class: 'btns' }, btns));
  if (plan.fallback?.kind === 'show-text' && plan.fallback.text) {
    kids.push(h('details', { class: 'plan-text' }, h('summary', {}, 'Si no se abre solo: copia el texto a mano'),
      h('textarea', { readonly: true, rows: 5, 'aria-label': 'Enlaces para copiar', onfocus: (e) => e.currentTarget.select() }, plan.fallback.text),
      h('button', { class: 'btn ghost', type: 'button', onclick: async (e) => { e.currentTarget.textContent = (await copyText(plan.fallback.text)) ? 'Copiado ✓' : 'Selecciona y copia a mano'; } }, 'Copiar')));
    if (plan.fallback.openInSafari) kids.push(h('p', { class: 'plan-note' }, 'Estás en la app instalada: si no se abre, abre Órbita en Safari y repite.'));
  } else if (plan.fallback?.kind === 'download') {
    kids.push(h('p', { class: 'plan-note' }, h('button', { class: 'btn ghost', type: 'button', onclick: async () => { if (!(await downloadOvpn(plan.fallback.href))) openLink(plan.fallback.href); } }, 'Descargar el archivo')));
  }
  return h('div', { class: 'plan' }, kids);
}

