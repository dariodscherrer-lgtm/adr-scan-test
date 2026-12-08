// ===================== Texterkennung: Produktname auf der Verpackung lesen =====================
// Tesseract.js wird erst beim ersten Gebrauch geladen (≈2 MB, braucht Internet).
const OCR_LIB = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let ocrWorker = null, ocrLoading = null;

function loadOcr() {
  if (ocrWorker) return Promise.resolve(ocrWorker);
  if (ocrLoading) return ocrLoading;
  ocrLoading = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = OCR_LIB; s.async = true;
    s.onload = async () => { try { ocrWorker = await Tesseract.createWorker('deu'); await ocrWorker.setParameters({ tessedit_pageseg_mode: '11' }); res(ocrWorker); } catch (e) { rej(e); } };
    s.onerror = rej; document.head.appendChild(s);
  }).catch(e => { ocrLoading = null; throw e; });
  return ocrLoading;
}

// Bild vorbereiten: mittleren Bereich, Graustufen, Kontrast, gross genug
function ocrCanvas(src, w, h, crop, tw) {
  const cw = crop ? w * 0.9 : w, ch = crop ? h * 0.6 : h, cx = (w - cw) / 2, cy = (h - ch) / 2;
  const scale = Math.min(2.5, (tw || 1400) / cw);
  const c = document.createElement('canvas'); c.width = Math.round(cw * scale); c.height = Math.round(ch * scale);
  const g = c.getContext('2d'); g.drawImage(src, cx, cy, cw, ch, 0, 0, c.width, c.height);
  const d = g.getImageData(0, 0, c.width, c.height), a = d.data;
  for (let i = 0; i < a.length; i += 4) {
    let v = 0.299 * a[i] + 0.587 * a[i + 1] + 0.114 * a[i + 2];
    v = Math.max(0, Math.min(255, (v - 128) * 1.4 + 128));
    a[i] = a[i + 1] = a[i + 2] = v;
  }
  g.putImageData(d, 0, 0); return c;
}

// ---------- Abgleich mit der Produktliste ----------
const ocrNorm = s => String(s || '').toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const OCR_STOP = new Set(['und', 'mit', 'fuer', 'der', 'die', 'das', 'oder', 'von', 'the', 'and', 'for', 'ohne', 'nicht', 'gemisch', 'loesung', 'n.a.g', 'nag', 'kanister', 'flasche', 'dose', 'liter', 'stoff', 'stoffe']);
function lev(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const m = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = m[0]; m[0] = i;
    for (let j = 1; j <= b.length; j++) { const t = m[j]; m[j] = Math.min(m[j] + 1, m[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = t; }
  }
  return m[b.length];
}
function ocrTokens(s) { return ocrNorm(s).split(' ').filter(w => w.length >= 3 && !OCR_STOP.has(w)); }
function wordHit(tok, words, joined) {          // 2 = ganzes Wort, 1 = nur als Teil eines längeren Worts
  const max = tok.length >= 8 ? 2 : tok.length >= 5 ? 1 : 0;
  if (words.some(w => w === tok || (max && lev(w, tok) <= max))) return 2;
  return tok.length >= 4 && joined.includes(tok) ? 1 : 0;
}
function ocrMatch(text) {
  const words = ocrTokens(text), joined = words.join('');
  const uns = new Set((String(text).match(/\b\d{4}\b/g) || []));
  const res = [];
  Object.values(families).forEach(f => {
    let score = 0;
    const nameT = ocrTokens(f.name);
    const hitN = nameT.map(t => wordHit(t, words, joined));
    score += hitN.reduce((a, h, i) => { const t = nameT[i]; return a + (h === 2 ? 3 : h === 1 ? (t.length >= 5 ? 2 : 1) : 0); }, 0);
    if (nameT.length && hitN.every(h => h === 2)) score += 3;
    const extra = new Set();
    f.items.forEach(p => { ocrTokens(p.variant).forEach(t => extra.add(t)); ocrTokens(String(p.adr || '').replace(/^UN\s*\d{4}/, '')).filter(t => t.length >= 6).forEach(t => extra.add(t)); });
    nameT.forEach(t => extra.delete(t));
    extra.forEach(t => { if (wordHit(t, words, joined)) score += 1; });
    if (f.items.some(p => { const m = String(p.adr || '').match(/UN\s*(\d{4})/); return m && uns.has(m[1]); })) score += 4;
    if (score >= 3) res.push({ f, score });
  });
  return res.sort((a, b) => b.score - a.score).slice(0, 8);
}

// Mengen wie «5 L», «750 ml», «10,5 kg», «25kg» aus dem Text holen
function ocrAmountsFrom(text) {
  const out = [], re = /(\d{1,4}(?:[.,]\d{1,3})?)\s?(ml|cl|ltr|liter|litre|lt|l|kg|g)\b/gi;
  let m;
  while ((m = re.exec(String(text)))) {
    let v = parseFloat(m[1].replace(',', '.')), u = m[2].toLowerCase(), unit;
    if (u === 'ml') { v /= 1000; unit = 'L'; } else if (u === 'cl') { v /= 100; unit = 'L'; }
    else if (u === 'g') { v /= 1000; unit = 'kg'; } else if (u === 'kg') unit = 'kg'; else unit = 'L';
    v = Math.round(v * 1000) / 1000;
    if (v > 0 && v <= 1000 && !out.some(a => a.u === unit && a.v === v)) out.push({ v, u: unit });
  }
  return out;
}

// ---------- Ablauf ----------
async function ocrRun(src, w, h, crop) {
  setMsg(t('ocrBusy'));
  let text = '';
  try {
    const worker = await loadOcr();
    const r1 = await worker.recognize(ocrCanvas(src, w, h, crop, 1400));   // normale Schrift
    text = r1.data.text || '';
    const r2 = await worker.recognize(ocrCanvas(src, w, h, crop, 600));    // grosse Titel-Schrift
    text += '\n' + (r2.data.text || '');
  } catch (e) { setMsg(t('ocrNA')); return; }
  const hits = ocrMatch(text);
  if (!hits.length) { setMsg(t('ocrNone')); return; }
  try { navigator.vibrate && navigator.vibrate(60); } catch (e) {}
  await closeScanner();
  const am = ocrAmountsFrom(text); ocrAmounts = am.length ? am : null;
  // Eindeutiger Treffer → direkt öffnen
  if (hits.length === 1 || hits[0].score >= hits[1].score + 4) { openAdd(ocrItem(hits[0].f).id); return; }
  showOcrHits(hits, text);
}
async function ocrLive() {
  const v = document.querySelector('#reader video');
  if (!v || !v.videoWidth) { document.getElementById('ocrFile').click(); return; }
  const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  scanBusy = true;                                   // Strichcode-Erkennung kurz anhalten
  await ocrRun(c, c.width, c.height, true);
  scanBusy = false;
}
async function ocrPhoto(inp) {
  const f = inp.files[0]; inp.value = ''; if (!f) return;
  const img = new Image(); img.src = URL.createObjectURL(f);
  try { await img.decode(); } catch (e) { setMsg(t('ocrNone')); return; }
  scanBusy = true; await ocrRun(img, img.naturalWidth, img.naturalHeight, false); scanBusy = false;
  URL.revokeObjectURL(img.src);
}
// Passende Variante wählen, wenn die gelesene Menge zu einer Gebindegrösse passt (z. B. Propan 10,5 kg)
function ocrItem(f) {
  const am = ocrAmounts || [];
  const hit = f.items.find(p => p.kg && am.some(a => a.u === perUnit(p) && Math.abs(a.v - p.kg) < 0.01));
  return hit || defaultOf(f);
}
function ocrPickFam(key) { closeOv('searchOv'); setTimeout(() => openAdd(ocrItem(families[key]).id), 120); }
function showOcrHits(hits, text) {
  learnCode = null;
  document.getElementById('searchTitle').textContent = t('ocrFound');
  const seen = ocrTokens(text).slice(0, 8).join(' ');
  document.getElementById('searchHint').innerHTML = t('ocrPick') + (seen ? `<br><small>${t('ocrRead')}: ${esc(seen)}</small>` : '');
  document.getElementById('q').value = '';
  document.getElementById('searchList').innerHTML = hits.map(({ f }) => {
    const p = defaultOf(f);
    return `<button onclick="ocrPickFam('${f.key}')">${p.bk === 4 ? `<span class="tag bk4">${t('free')}</span>` : `<span class="tag bk${p.bk}">${t('pBk')} ${p.bk}</span>`}<span class="t"><b>${esc(f.name)}</b><small>${p.bk === 4 ? t('freeSdb') : esc(adrText(p, LANG))}</small></span></button>`;
  }).join('');
  openOv('searchOv');
}
// Im Hintergrund vorladen, sobald der Scanner geöffnet wird (spart Wartezeit)
const _openScannerOcr = openScanner;
openScanner = function () {
  _openScannerOcr();
  let used = false; try { used = localStorage.getItem('ocrUsed') === '1'; } catch (e) {}
  if (used && navigator.onLine) setTimeout(() => loadOcr().catch(() => {}), 800);
};
const _loadOcr = loadOcr;
loadOcr = function () { try { localStorage.setItem('ocrUsed', '1'); } catch (e) {} return _loadOcr(); };
