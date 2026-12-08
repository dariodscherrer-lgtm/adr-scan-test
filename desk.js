// ---------- Laptop / PC: eigene Anordnung (Handy bleibt unverändert) ----------
// Links: alle Produkte mit Suche und Filter · Mitte: Status, Ladung, Transport · Rechts: Beförderungspapier live
// Kein Scannen auf dem Laptop. Tastatur: «/» = Suchen, Enter = erstes Produkt, Esc = Fenster schliessen.
const DESK_MQ = matchMedia('(min-width: 1000px) and (hover: hover) and (pointer: fine)');
let DESK = false, deskFilter = 'all';

function setDesk() {
  DESK = DESK_MQ.matches;
  document.body.classList.toggle('desk', DESK);
  if (DESK) { ensureDesk(); deskRefresh(); }
}
function ensureDesk() {
  if (document.getElementById('deskCat')) return;
  const app = document.getElementById('app');
  const mid = document.createElement('div'); mid.className = 'dmid';
  while (app.firstChild) mid.appendChild(app.firstChild);
  const left = document.createElement('aside'); left.className = 'dleft'; left.id = 'deskCat';
  left.innerHTML = `<div class="dhd"><h3>${t('deskProducts')}</h3><span id="dcatN"></span></div>
    <div class="search"><svg class="i"><use href="#i-search"/></svg><input id="dq" placeholder="${t('deskSearchPh')}" oninput="renderCat()" onkeydown="if(event.key==='Enter'){const b=document.querySelector('#dcat button');if(b)b.click();}" autocomplete="off"></div>
    <div class="dfilt" id="dfilt"></div>
    <div class="dcat" id="dcat"></div>`;
  const right = document.createElement('aside'); right.className = 'dright';
  right.innerHTML = `<div class="dhd"><h3>${t('paperTitle')}</h3></div>
    <div class="dbtns"><button class="btn pri" id="dPdf" onclick="deskPdf()">${ic('doc')} ${t('savePdf')}</button>
      <button class="btn ghost" onclick="deskPrint()">${ic('print')} ${t('print')}</button>
      <button class="btn ghost" onclick="showPaper()">${t('deskBig')}</button></div>
    <div class="dprev" id="dprevBox"><div class="dprevin" id="dprev"></div></div>`;
  app.append(left, mid, right);
  new ResizeObserver(deskScale).observe(document.getElementById('dprevBox'));
}
function famBk(f) { return defaultOf(f).bk; }
function renderCat() {
  if (!DESK || !document.getElementById('dcat')) return;
  const q = (document.getElementById('dq').value || '').toLowerCase().trim();
  const fams = Object.values(families);
  const inLoad = new Set(positions.map(p => PRODUCTS[p.pid] && slug(PRODUCTS[p.pid].fam)));
  const groups = [['all', t('deskAll'), () => true], ['1', t('pBk') + ' 1', f => famBk(f) === 1], ['2', t('pBk') + ' 2', f => famBk(f) === 2],
    ['3', t('pBk') + ' 3', f => famBk(f) === 3], ['4', t('adrFree'), f => famBk(f) === 4], ['load', t('deskInLoad'), f => inLoad.has(f.key)]];
  if (fams.some(f => famBk(f) === 0)) groups.splice(1, 0, ['0', t('pBk') + ' 0', f => famBk(f) === 0]);
  document.getElementById('dfilt').innerHTML = groups.map(([k, l, fn]) => {
    const n = fams.filter(fn).length; if (!n && k !== 'all' && k !== deskFilter) return '';
    return `<button class="${deskFilter === k ? 'on' : ''}" onclick="deskFilter='${k}';renderCat()">${esc(l)} <span>${n}</span></button>`;
  }).join('');
  const fn = (groups.find(g => g[0] === deskFilter) || groups[0])[2];
  const list = fams.filter(fn).filter(f => !q || f.name.toLowerCase().includes(q) || f.items.some(p => (p.adr || '').toLowerCase().includes(q) || (p.n || '').toLowerCase().includes(q)));
  document.getElementById('dcatN').textContent = list.length + ' / ' + fams.length;
  document.getElementById('dcat').innerHTML = list.map(f => {
    const p = defaultOf(f);
    return `<button onclick="openAdd(${p.id})" class="${inLoad.has(f.key) ? 'inl' : ''}">
      ${p.bk === 4 ? `<span class="tag bk4">${t('free')}</span>` : `<span class="tag bk${p.bk}">${t('pBk')} ${p.bk}</span>`}
      <span class="t"><b>${esc(f.name)}</b><small>${p.bk === 4 ? t('freeSdb') : esc(adrText(p, LANG))}</small></span>
      <span class="add">${inLoad.has(f.key) ? ic('check') : ic('plus')}</span></button>`;
  }).join('') || `<div class="empty"><b>${t('notFound')}</b>${t('notFoundS')}</div>`;
}
function deskScale() {
  const box = document.getElementById('dprevBox'), inner = document.getElementById('dprev'); if (!box || !inner) return;
  const s = Math.min(1, (box.clientWidth - 2) / PAPER_W);
  inner.style.transform = `scale(${s})`;
  box.style.height = Math.ceil(inner.offsetHeight * s) + 'px';
}
function deskRefresh() {
  if (!DESK) return;
  renderCat();
  try { buildPaper(); document.getElementById('dprev').innerHTML = `<div class="sheetpaper">${document.getElementById('paper').innerHTML}</div>`; deskScale(); } catch (e) { console.error(e); }
}
async function deskPdf() {
  buildPaper(); if (typeof _paperTracked !== 'undefined') _paperTracked = false;
  const b = document.getElementById('dPdf'); b.disabled = true;
  try { await savePdf(); } finally { b.disabled = false; }
}
function deskPrint() { buildPaper(); if (typeof _paperTracked !== 'undefined') _paperTracked = false; doPrint('paper'); }

// Bei jeder Änderung auch Katalog und Papier-Vorschau aktualisieren
const _deskRender = render; render = function () { _deskRender(); deskRefresh(); };
const _deskSaveHead = saveHead; saveHead = function () { _deskSaveHead(); if (DESK) { clearTimeout(saveHead._t); saveHead._t = setTimeout(deskRefresh, 250); } };
const _deskSaveSettings = saveSettings; saveSettings = function () { _deskSaveSettings(); deskRefresh(); };

document.addEventListener('keydown', e => {
  if (!DESK) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '');
  if (e.key === '/' && !typing) { e.preventDefault(); const q = document.getElementById('dq'); q.focus(); q.select(); }
  if (e.key === 'Escape') {
    const open = [...document.querySelectorAll('.ov.open')].pop();
    if (open) closeOv(open.id);
    else if (document.getElementById('paperView').style.display === 'flex') hideView();
  }
  if (e.key === 'Enter' && document.getElementById('addOv').classList.contains('open') && document.activeElement && document.activeElement.tagName === 'INPUT' && document.getElementById('addOv').contains(document.activeElement)) { e.preventDefault(); saveDraft(); }
});
DESK_MQ.addEventListener('change', setDesk);
window.addEventListener('afterprint', () => { document.body.className = document.body.className.replace(/\bprint-\w+\b/g, '').trim(); setDesk(); });
setDesk();
