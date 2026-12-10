// ADR Scan – App-Logik
// Produkte kommen aus der Datenbank der Firma (cloud.js) oder im Demo-Modus aus demo.js.
// Rechnung entspricht der Excel «ADR_Befoerderungspapier» (Blatt «Eingabe & Berechnung»).

const QR_PREFIX = "ADR:";
const QR_PREFIXES = ["ADR:", "KIBAG-ADR:"];   // alte KIBAG-Etiketten funktionieren weiter

// Speicher auf dem Handy, getrennt pro Firma (SCOPE), damit Demo und Firmen sich nicht mischen
const gstore = {
  get(k, d){ try{ const v = localStorage.getItem('adr_'+k); return v ? JSON.parse(v) : d; }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem('adr_'+k, JSON.stringify(v)); }catch(e){} }
};
let SCOPE = 'demo';
const store = { get:(k,d)=>gstore.get(SCOPE+'_'+k, d), set:(k,v)=>gstore.set(SCOPE+'_'+k, v) };
let PRODUCTS = [], families = {};
let positions = [], head = {}, learned = {}, lastPer = {}, codePer = {}, settings = {};
// ADR-Beschreibung in der gewünschten Sprache, falls vorhanden (z.B. adr_fr), sonst Original
const adrText = (p, lang) => p['adr_'+lang] || p.adr || '';
const slug = s => s.normalize('NFD').replace(/[̀-ͯ]/g,'').toUpperCase().replace(/[^A-Z0-9]+/g,'-').replace(/^-|-$/g,'');

function setProducts(list){
  PRODUCTS = (list||[]).map((p,i)=>({...p, id:i, fam:String(p.n).split(' – ')[0].trim(), variant: String(p.n).includes(' – ') ? String(p.n).split(' – ').slice(1).join(' – ') : ''}));
  families = {};
  PRODUCTS.forEach(p=>{ const k = slug(p.fam); (families[k] = families[k] || {key:k, name:p.fam, items:[]}).items.push(p); });
  // Erfasste Positionen über den Produktnamen neu zuordnen (Liste kann sich geändert haben)
  positions = positions.map(x=>{
    const i = x.name ? PRODUCTS.findIndex(p=>p.n===x.name) : (PRODUCTS[x.pid] ? x.pid : -1);
    return i<0 ? null : {...x, pid:i, name:PRODUCTS[i].n};
  }).filter(Boolean);
}
// Daten einer Firma (oder der Demo) laden
function loadScope(scope, products, firm){
  SCOPE = scope;
  positions = store.get('positions', []); head = store.get('head', {});
  learned = store.get('learned', {}); lastPer = store.get('lastPer', {}); codePer = store.get('codePer', {});
  const addr = (firm && firm.address) || '';
  settings = store.get('settings', null) || {abs:addr, emp:addr, bef:addr, plang:(firm && firm.paper_lang) || 'de'};
  if(!settings.plang) settings.plang = 'de';
  setProducts(products);
  loadHead(); render();
}
const defaultOf = fam => fam.items.find(p=>/Grundklassierung/i.test(p.variant)) || fam.items.find(p=>p.frei!=='BEDINGT') || fam.items[0];
const isManualL = p => p.modus === 'Manuell Liter';
const isKg = p => p.basis === 'kg';
const perUnit = p => isManualL(p) ? 'L' : 'kg';
const esc = s => String(s??'').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const r2 = x => Math.round(x*100)/100;
const fmt = (x, d=2, lang) => (x===null||x===undefined||isNaN(x)) ? '' : Number(x).toLocaleString(LOCALES[lang||LANG]||'de-CH',{maximumFractionDigits:d});

// ---------- Rechnen (gleiche Logik wie Excel) ----------
function calc(pos){
  const p = PRODUCTS[pos.pid];
  const out = {p, n:pos.n, per:pos.per, netto:null, menge:null, unit:p.basis, punkte:null, errors:[]};
  if(!pos.n || pos.n<=0) out.errors.push(t('eQty'));
  if(!pos.per || pos.per<=0) out.errors.push(t(isManualL(p) ? 'ePerL' : 'ePerKg'));
  else if(pos.n>0){
    if(isManualL(p)) out.menge = r2(pos.n*pos.per);
    else {
      out.netto = r2(pos.n*pos.per);
      if(isKg(p)) out.menge = out.netto;
      else if(p.d>0) out.menge = r2(out.netto/p.d);
      else out.errors.push(t('eDens'));
    }
  }
  if(out.menge!==null && p.f!=null) out.punkte = r2(out.menge*p.f);
  if(p.max && out.menge!==null && pos.n>0 && out.menge/pos.n > p.max) out.errors.push(t('eMax',{x:p.max}));
  if(p.frei==='NEIN') out.errors.push(t('eNotRel'));
  return out;
}
// Liefert Schlüssel statt Text, damit Bildschirm und Papier je eigene Sprache haben können
function assess(rows){
  const pts = r2(rows.reduce((s,r)=>s+(r.punkte||0),0));
  const A = (cls, tag, text, sub) => ({cls, tag, text, sub, pts,
    T:(l)=>t(text,null,l), S:(l)=>Array.isArray(sub) ? sub.map(k=>t(k,null,l)).join('. ').replace(/\.\./g,'.') : t(sub,null,l)});
  if(!rows.length) return A('info','tReady','aEmpty','aEmptyS');
  if(rows.some(r=>r.errors.length)) return A('bad','tStop','aIncomplete','aIncompleteS');
  if(rows.some(r=>r.p.bk===0)) return A('bad','tFull','aBk0','askBoss');
  if(rows.some(r=>r.p.frei==='BEDINGT')) return A('warn','tCheck','aSpecial',[pts<=1000?'aSpecialOk':'aSpecialOver','aSpecialS']);
  if(rows.every(r=>r.p.bk===4)) return A('ok','tFree','aAllFree','aAllFreeS');
  if(pts<=1000) return A('ok','tExempt','aOk','aOkS');
  return A('bad','tFull','aOver','aOverS');
}

// ---------- Anzeige ----------
function gauge(pts, cls){
  const R=48, C=2*Math.PI*R, frac=Math.min(pts/1000,1);
  const col = {ok:'#22c55e', warn:'#ffb347', bad:'#ff5a4f', info:'#3a3d44'}[cls];
  return `<div class="gauge"><svg viewBox="0 0 112 112"><circle cx="56" cy="56" r="${R}" stroke="#2f3238" stroke-width="10" fill="none"/>
    <circle cx="56" cy="56" r="${R}" stroke="${col}" stroke-width="10" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C*(1-frac)}" style="transition:stroke-dashoffset .6s"/></svg>
    <div class="val"><b>${fmt(Math.round(pts),0)}</b><span>${t('of1000')}</span></div></div>`;
}
function render(){
  store.set('positions', positions);
  const rows = positions.map(calc);
  const a = assess(rows);
  document.getElementById('hero').innerHTML = gauge(a.pts||0, a.cls) +
    `<div class="st"><span class="pill ${a.cls}">${t(a.tag)}</span><h2>${a.T()}</h2><p>${a.S()}</p></div>`;
  const tot = rows.reduce((s,r)=>s+(r.n||0),0);
  document.getElementById('cnt').textContent = rows.length ? t(tot===1?'g1':'gN',{n:tot})+' · '+t(rows.length===1?'p1':'pN',{n:rows.length}) : '';
  const el = document.getElementById('positions');
  if(!rows.length){
    el.innerHTML = `<div class="empty"><svg viewBox="0 0 120 90" fill="none" stroke="#c9c5bc" stroke-width="2.5" stroke-linejoin="round"><path d="M20 30 60 14l40 16-40 16z" fill="#efece6"/><path d="M20 30v34l40 16 40-16V30M60 46v34"/><path d="M78 52v14M83 50v14M88 48v14" stroke="#ff8a00"/></svg><b>${t('emptyT')}</b>${t('emptyS')}</div>`;
    return;
  }
  el.innerHTML = rows.map((r,i)=>`
    <div class="item ${r.errors.length?'has-err':''}">
      <div class="qty" onclick="editPos(${i})"><b>${r.n}</b><span>${esc((r.p.vp||t('pkg')).slice(0,7))}</span></div>
      <div class="txt" onclick="editPos(${i})">
        <div class="nm">${esc(r.p.n)}</div>
        <div class="meta">
          ${r.p.bk===4?`<span class="tag bk4">${t('adrFree')}</span>`:`<span class="tag bk${r.p.bk}">${t('pBk')} ${r.p.bk}</span>`}
          ${r.menge!==null?`<span class="tag">${fmt(r.menge)} ${r.unit==='kg'?'kg':'L'}</span>`:''}
          ${r.p.bk!==4&&r.punkte!==null?`<span class="tag">${fmt(r.punkte)} ${t('pts')}</span>`:''}
        </div>
        ${r.errors.map(e=>`<div class="err">${e}</div>`).join('')}
      </div>
      <button class="del" onclick="delPos(${i})" aria-label="Entfernen">${ic('x')}</button>
    </div>`).join('');
}
function toast(msg){ const t=document.getElementById('toast'); t.innerHTML = ic('check')+esc(msg); t.classList.add('show'); clearTimeout(toast._t); toast._t=setTimeout(()=>t.classList.remove('show'),1800); }
function delPos(i){ const n = positions[i]; positions.splice(i,1); render(); toast(t('removed',{x:PRODUCTS[n.pid].fam})); }
function newTransport(){
  dialog(t('newTrQ'), t('newTrText'), t('deleteAll'), ()=>{
    positions = []; head = {datum: today(), plang: settings.plang}; loadHead(); saveHead(); render();
  });
}
function dialog(title, text, okText, onOk){
  document.getElementById('dlgSheet').innerHTML = `<div class="grab"></div><h2>${title}</h2><div class="lead">${text}</div>
    <button class="btn danger" id="dlgOk">${okText}</button><button class="btn ghost" onclick="closeOv('dlgOv')">${t('cancel')}</button>`;
  document.getElementById('dlgOk').onclick = ()=>{ closeOv('dlgOv'); onOk(); };
  openOv('dlgOv');
}
const today = () => { const d=new Date(); return new Date(d-d.getTimezoneOffset()*6e4).toISOString().slice(0,10); };
function fillSelect(sel, opts, val){ sel.innerHTML = opts.map(o=>`<option value="${o.value}">${esc(o.label)}</option>`).join(''); sel.value = val; }
function loadHead(){
  ['fz','ort','datum'].forEach(k=>document.getElementById(k).value = head[k]||''); if(!head.datum) document.getElementById('datum').value = today();
  fillSelect(document.getElementById('plang'), PAPER_LANG_OPTIONS, head.plang || settings.plang);
}
function saveHead(){ ['fz','ort','datum','plang'].forEach(k=>head[k]=document.getElementById(k).value); store.set('head', head); }
function openOv(id){
  const o = document.getElementById(id); o.classList.add('open');
  const s = o.querySelector('.sheet');
  if (s && !s.querySelector(':scope > .xclose') && !o.classList.contains('page')) {          // ✕ oben rechts in jedem Fenster
    const b = document.createElement('button'); b.className = 'xclose'; b.setAttribute('aria-label', 'Schliessen');
    b.innerHTML = '<svg class="i"><use href="#i-x"/></svg>'; b.onclick = () => closeOv(id); s.prepend(b);
  }
  if (s) { s.style.transform = ''; s.scrollTop = 0; }
}
function closeOv(id){ document.getElementById(id).classList.remove('open'); }

// ---------- Scanner ----------
let scanner = null, scanBusy = false;
function setMsg(h){ document.getElementById('scanMsg').innerHTML = h; }
function openScanner(){
  document.getElementById('scanOv').classList.add('open'); scanBusy = false;
  setMsg(t('camStart'));
  try{
    const F = Html5QrcodeSupportedFormats;
    scanner = new Html5Qrcode('reader', {formatsToSupport:[F.QR_CODE,F.EAN_13,F.EAN_8,F.CODE_128,F.CODE_39,F.UPC_A,F.UPC_E,F.ITF,F.DATA_MATRIX], experimentalFeatures:{useBarCodeDetectorIfSupported:true}, verbose:false});
    scanner.start({facingMode:'environment'}, {fps:12, qrbox:(w,h)=>{ const s=Math.floor(Math.min(w,h)*0.7); return {width:s, height:Math.floor(s*0.75)}; }}, onCode, ()=>{})
      .then(()=>setMsg(t('scanHint')))
      .catch(()=>setMsg(t('camNA')));
  }catch(e){ setMsg(t('scanFail')); }
}
async function stopScanner(){ try{ if(scanner){ if(scanner.isScanning) await scanner.stop(); scanner.clear(); } }catch(e){} scanner = null; }
async function closeScanner(){ await stopScanner(); document.getElementById('scanOv').classList.remove('open'); }
async function scanPhoto(inp){
  const f = inp.files[0]; inp.value=''; if(!f) return;
  await stopScanner();
  try{ const s = new Html5Qrcode('reader'); const txt = await s.scanFile(f, false); s.clear(); onCode(txt); }
  catch(e){ setMsg(t('noCode')); }
}
async function onCode(text){
  if(scanBusy) return; scanBusy = true;
  try{ navigator.vibrate && navigator.vibrate(60); }catch(e){}
  await closeScanner();
  text = String(text).trim();
  const pre = QR_PREFIXES.find(x=>text.startsWith(x));
  let famKey = pre ? text.slice(pre.length) : learned[text];
  if(pre && famKey.includes('|')){ const [k, v] = famKey.split('|'); famKey = k; const n = parseFloat(String(v).replace(',','.')); if(n>0) scanPer = {v:n, src:'qr'}; }
  if(famKey && families[famKey]){
    if(!pre){ scanCode = text; if(codePer[text]) scanPer = {v:codePer[text], src:'code'}; }
    openAdd(defaultOf(families[famKey]).id);
  }
  else openSearch(text);
}

// ---------- Suche ----------
let learnCode = null;
function openSearch(code){
  learnCode = (typeof code==='string') ? code : null; ocrAmounts = null;
  document.getElementById('searchTitle').textContent = t(learnCode ? 'newCode' : 'searchTitle');
  document.getElementById('searchHint').innerHTML = learnCode ? t('newCodeHint',{x:esc(learnCode)}) : t('searchHint');
  document.getElementById('q').value=''; renderSearch(); openOv('searchOv');
}
function renderSearch(){
  const q = document.getElementById('q').value.toLowerCase().trim();
  const list = Object.values(families).filter(f=>!q || f.name.toLowerCase().includes(q) || f.items.some(p=>(p.adr||'').toLowerCase().includes(q)));
  document.getElementById('searchList').innerHTML = list.map(f=>{
    const p = defaultOf(f);
    return `<button onclick="pickFam('${f.key}')">${p.bk===4?`<span class="tag bk4">${t('free')}</span>`:`<span class="tag bk${p.bk}">${t('pBk')} ${p.bk}</span>`}<span class="t"><b>${esc(f.name)}</b><small>${p.bk===4?t('freeSdb'):esc(adrText(p,LANG))}</small></span></button>`;
  }).join('') || `<div class="empty"><b>${t('notFound')}</b>${t('notFoundS')}</div>`;
}
function pickFam(key){
  if(learnCode){ learned[learnCode] = key; store.set('learned', learned); if(window.onLearn) onLearn(learnCode, key); scanCode = learnCode; learnCode = null; }
  closeOv('searchOv'); setTimeout(()=>openAdd(defaultOf(families[key]).id), 120);
}

// ---------- Menge erfassen ----------
let draft = null;
// Menge vom Scan: QR-Etikett «ADR:produkt|5», gelernter Strichcode oder vom Etikett gelesener Text
let scanPer = null, scanCode = null, ocrAmounts = null;
function scanPerFor(p){
  if(ocrAmounts){ const u = perUnit(p); const hit = ocrAmounts.find(a=>a.u===u); if(hit) return {v:hit.v, src:'ocr'}; }
  return scanPer;
}
function openAdd(pid, editIndex){
  const p = PRODUCTS[pid];
  const ex = editIndex!==undefined ? positions[editIndex] : null;
  const sp = ex ? null : scanPerFor(p);
  draft = {pid, n: ex ? ex.n : 1, per: ex ? ex.per : (sp ? sp.v : (lastPer[p.n] ?? (isManualL(p) ? null : (p.kg ?? null)))), editIndex, code: ex ? null : scanCode, auto: sp ? sp.src : null};
  scanPer = null; scanCode = null; ocrAmounts = null;
  renderAdd(); openOv('addOv');
}
function editPos(i){ openAdd(positions[i].pid, i); }
function renderAdd(){
  const p = PRODUCTS[draft.pid];
  const fam = families[slug(p.fam)];
  const vp = p.vp || t('pkg');
  const unit = perUnit(p);
  const chips = [...new Set([p.kg, lastPer[p.n]].filter(x=>x && !isManualL(p)))];
  const variants = fam.items.length>1 ? `<details class="var" ${p.frei==='BEDINGT'?'open':''}><summary>${t('variants')}</summary>
      ${fam.items.map(v=>`<label class="radio"><input type="radio" name="var" ${v.id===p.id?'checked':''} onchange="switchVar(${v.id})">${esc(v.variant||t('standard'))}</label>`).join('')}
      <div class="note">${t('varNote')}</div></details>` : '';
  document.getElementById('addSheet').innerHTML = `
    <div class="grab"></div>
    <h2>${esc(p.fam)}</h2>
    ${p.variant?`<div class="lead">${esc(p.variant)}</div>`:''}
    ${p.bk===4 ? `<div class="okbadge">${ic('check')} ${t('freeBadge')}</div>` : `<div class="adr">${esc(adrText(p,LANG))}</div>`}
    <span class="lbl">${t('qtyOf',{x:esc(vp)})}</span>
    <div class="stepper">
      <button onclick="step(-1)" aria-label="Weniger">${ic('minus')}</button>
      <input id="nIn" type="number" inputmode="numeric" value="${draft.n}" oninput="draft.n=parseInt(this.value)||0;upd()">
      <button onclick="step(1)" aria-label="Mehr">${ic('plus')}</button>
    </div>
    <span class="lbl">${t(unit==='L'?'litersPer':'kgPer',{x:esc(vp)})}</span>
    <div class="inp" id="perBox"><input id="perIn" type="text" inputmode="decimal" value="${draft.per??''}" placeholder="${t('perPh')}" oninput="draft.per=parseFloat(this.value.replace(',','.'))||null;upd()"><span>${unit}</span></div>
    ${draft.auto ? `<div class="autoper">${ic('check')} ${t(draft.auto==='ocr'?'perOcr':'perScan')}</div>` : ''}
    ${chips.length?`<div class="chips">${chips.map(c=>`<button class="chip" onclick="setPer(${c})">${fmt(c)} ${unit}</button>`).join('')}</div>`:''}
    ${p.geb||p.geb2 ? `<div class="note">${t('usualPkg')} ${esc([p.geb,p.geb2].filter(Boolean).join(' · '))}</div>`:''}
    ${variants}
    <div id="prev"></div>
    <button class="btn pri" onclick="saveDraft()">${ic('check')} ${t(draft.editIndex!==undefined?'save':'addToLoad')}</button>
    <button class="btn ghost" onclick="closeOv('addOv')">${t('cancel')}</button>`;
  upd();
}
function upd(){
  const r = calc({pid:draft.pid, n:draft.n, per:draft.per});
  const el = document.getElementById('prev'); if(!el) return;
  el.innerHTML = r.errors.length ? `<div class="result e">${r.errors.join('<br>')}</div>`
    : `<div class="result"><div><b>${fmt(r.menge)} ${r.unit==='kg'?'kg':t('liters')}</b></div><span>${r.p.bk===4?t('adrFree'):fmt(r.punkte)+' '+t('points')}</span></div>`;
}
function setPer(v){ draft.per=v; document.getElementById('perIn').value=v; upd(); }
function step(d){ draft.n = Math.max(1,(draft.n||0)+d); document.getElementById('nIn').value = draft.n; upd(); }
function switchVar(id){ draft.pid = id; renderAdd(); }
function saveDraft(){
  if(!draft.n || draft.n<1){ document.getElementById('nIn').focus(); return; }
  if(!draft.per){ document.getElementById('perBox').classList.add('miss'); document.getElementById('perIn').focus(); return; }
  lastPer[PRODUCTS[draft.pid].n] = draft.per; store.set('lastPer', lastPer);
  if(draft.code){ codePer[draft.code] = draft.per; store.set('codePer', codePer); }   // Strichcode merkt sich seine Grösse
  const name = PRODUCTS[draft.pid].n;
  if(draft.editIndex!==undefined) positions[draft.editIndex] = {pid:draft.pid, name:name, n:draft.n, per:draft.per};
  else {
    const same = positions.find(x=>x.pid===draft.pid && x.per===draft.per);
    if(same) same.n += draft.n; else positions.push({pid:draft.pid, name:name, n:draft.n, per:draft.per});
  }
  closeOv('addOv'); render(); toast(draft.editIndex!==undefined ? t('saved') : t('added',{n:draft.n,x:PRODUCTS[draft.pid].fam}));
}

// ---------- Beförderungspapier ----------
function showPaper(){ buildPaper(); showView('paperView'); }
function buildPaper(){
  saveHead();
  const L = (head.plang || settings.plang || 'de').split('+');           // z.B. ['de'] oder ['de','fr']
  const P = (k, v) => L.map((l,i)=> i ? `<span class="tr2">${t(k,v,l)}</span>` : t(k,v,l)).join('');   // Beschriftung, 2. Sprache darunter
  const PI = (k, v) => L.map(l=>t(k,v,l)).join(' / ');                  // Beschriftung in einer Zeile
  const F = (x) => fmt(x, 2, L[0]);
  const rows = positions.map(calc), a = assess(rows);
  const adrRows = rows.filter(r=>r.p.bk!==4);
  const dt = head.datum ? head.datum.split('-').reverse().join('.') : '';
  const sum = bk => r2(rows.filter(r=>r.p.bk===bk).reduce((s,r)=>s+(r.menge||0),0));
  const sumP = bk => r2(rows.filter(r=>r.p.bk===bk).reduce((s,r)=>s+(r.punkte||0),0));
  const netto = r2(rows.reduce((s,r)=>s+(r.netto||0),0));
  const desc = p => [...new Set(L.map(l=>adrText(p,l)))].map((d,i)=> i ? `<span class="tr2">${esc(d)}</span>` : esc(d)).join('');
  document.getElementById('paper').innerHTML = `<div class="paper">
    <div class="ph"><div class="plate"></div><h1>${P('pTitle')}</h1></div>
    <div class="assess">${L.map((l,i)=> i ? `<span class="tr2">${esc(a.T(l))}</span>` : esc(a.T(l))).join('')}</div>
    <table>
      <tr><th style="width:18%">${P('pVehicle')}</th><td style="width:32%">${esc(head.fz)}</td><th style="width:18%">${P('date')}</th><td>${esc(dt)}</td></tr>
      <tr><th>${P('sender')}</th><td class="addr">${esc(settings.abs)}</td><th>${P('consignee')}</th><td class="addr">${esc(settings.emp)}</td></tr>
      <tr><th>${P('carrier')}</th><td class="addr">${esc(settings.bef)}</td><th>${P('place')}</th><td>${esc(head.ort)}</td></tr>
    </table>
    <table>
      <tr><th>${P('pPos')}</th><th>${P('pDesc')}</th><th>${P('pNum')}</th><th>${P('pKind')}</th><th>${P('pTotal')}</th><th>${P('pUnit')}</th><th>${PI('pBk')}</th><th>${P('pValue')}</th></tr>
      ${adrRows.map((r,i)=>`<tr><td>${i+1}</td><td>${desc(r.p)}<br><span style="color:#555">(${esc(r.p.n)})</span></td><td class="num">${r.n}</td><td>${esc(r.p.vp||PI('pkg'))}</td><td class="num">${F(r.menge)}</td><td>${esc(r.unit)}</td><td>${r.p.bk}</td><td class="num">${F(r.punkte)}</td></tr>`).join('') || `<tr><td colspan="8">${PI('pNone')}</td></tr>`}
    </table>
    <h4>${PI('pSummary')}</h4>
    <table>
      <tr><th>${PI('pBk')}</th><th>${P('pTotal')}</th><th>${P('pValue')}</th><th>${P('pHint')}</th></tr>
      ${[0,1,2,3,4].map(b=>`<tr><td>${b}</td><td class="num">${F(sum(b))}</td><td class="num">${F(sumP(b))}</td><td>${PI('bk'+b)}</td></tr>`).join('')}
      <tr><th colspan="2">${P('pNetto')}</th><td class="num">${F(netto)}</td><td></td></tr>
      <tr><th colspan="2">${P('pPoints')}</th><td class="num"><b>${F(a.pts||0)}</b></td><td>${PI('pLimit')}</td></tr>
    </table>
    ${L.map(l=>`<p style="font-size:9.5px;line-height:1.35">${t('pControl',null,l)}</p>`).join('')}
    <table class="sign"><tr><th style="width:20%">${P('pChecked')}</th><td></td><th style="width:20%">${P('pSign')}</th><td></td></tr></table>
  </div>`;
}
// ---------- Papier-Ansicht: ganze Seite, zoomen (Knöpfe + zwei Finger), PDF speichern ----------
const PAPER_W = 760;                // Breite der Seite (inkl. Rand) in Pixeln
let pScale = 1;
function paperFitScale(){ const z = document.getElementById('pzoom'); return Math.min(1, (z.clientWidth - 16) / PAPER_W); }
function setZoom(s, keepCenter){
  const z = document.getElementById('pzoom'), st = document.getElementById('pstage'), sp = st.querySelector('.sheetpaper');
  const fit = paperFitScale(); s = Math.max(fit * 0.6, Math.min(4, s));
  const cx = keepCenter ? (z.scrollLeft + z.clientWidth / 2) / pScale : 0, cy = keepCenter ? (z.scrollTop + z.clientHeight / 2) / pScale : 0;
  pScale = s;
  sp.style.transform = 'scale(' + s + ')';
  st.style.width = (PAPER_W * s) + 'px'; st.style.height = (sp.offsetHeight * s) + 'px';
  if (keepCenter) { z.scrollLeft = cx * s - z.clientWidth / 2; z.scrollTop = cy * s - z.clientHeight / 2; }
  document.getElementById('zval').textContent = Math.round(s / fit * 100) + '%';
}
function zoomBy(f){ setZoom(pScale * f, true); }
function zoomFit(){ setZoom(paperFitScale()); const z = document.getElementById('pzoom'); z.scrollTop = 0; z.scrollLeft = 0; }
function fitPaper(){ if (document.getElementById('paperView').style.display === 'flex') zoomFit(); }
window.addEventListener('resize', fitPaper);
(function pinch(){
  let d0 = 0, s0 = 1;
  const dist = t => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  document.addEventListener('touchstart', e => { if (e.touches.length === 2 && e.target.closest('#pzoom')) { d0 = dist(e.touches); s0 = pScale; } }, {passive:true});
  document.addEventListener('touchmove', e => { if (d0 && e.touches.length === 2) { e.preventDefault(); setZoom(s0 * dist(e.touches) / d0, true); } }, {passive:false});
  document.addEventListener('touchend', e => { if (e.touches.length < 2) d0 = 0; });
})();

function loadScript(src){ return new Promise((ok, no) => { if (document.querySelector('script[data-src="'+src+'"]')) return ok(); const s = document.createElement('script'); s.src = src; s.dataset.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); }
// PDF aus der aktuellen Seite erzeugen (wird auch für das Cloud-Archiv verwendet)
async function makePdfBlob(){
  await loadScript('html2canvas.min.js'); await loadScript('jspdf.umd.min.js');
  const src = document.querySelector('#paper .paper') || document.getElementById('paper');
  const clone = src.cloneNode(true); const box = document.createElement('div');
  box.style.cssText = 'position:fixed;left:-10000px;top:0;width:720px;background:#fff;padding:0';
  clone.style.zoom = 1; clone.style.width = '720px'; box.appendChild(clone); document.body.appendChild(box);
  try {
    const canvas = await html2canvas(box, { scale: 2.5, backgroundColor: '#ffffff', useCORS: true });
    const { jsPDF } = window.jspdf; const pdf = new jsPDF({ unit: 'mm', format: 'a4' });
    const m = 10, pw = 210 - 2 * m, ph = 297 - 2 * m, pxPerMm = canvas.width / pw, sliceH = Math.floor(ph * pxPerMm);
    for (let y = 0, page = 0; y < canvas.height; y += sliceH, page++) {
      const h = Math.min(sliceH, canvas.height - y), part = document.createElement('canvas');
      part.width = canvas.width; part.height = h; part.getContext('2d').drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
      if (page) pdf.addPage();
      pdf.addImage(part.toDataURL('image/jpeg', 0.92), 'JPEG', m, m, pw, h / pxPerMm);
    }
    return pdf.output('blob');
  } finally { box.remove(); }
}
async function savePdf(){
  const btn = document.getElementById('pdfBtn'); if (btn.disabled) return; btn.disabled = true;
  toast(t('pdfMaking'));
  try {
    const blob = await makePdfBlob();
    const name = 'Befoerderungspapier_' + (head.datum || new Date().toISOString().slice(0,10)) + (head.fz ? '_' + head.fz.replace(/[^\w-]+/g, '') : '') + '.pdf';
    const file = new File([blob], name, { type: 'application/pdf' });
    if (window.onPaperPrinted) onPaperPrinted(blob);
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) {
      try { await navigator.share({ files: [file], title: name }); } catch (e) { /* abgebrochen */ }
    } else {
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    }
  } catch (e) { console.error(e); toast(t('pdfErr')); }
  btn.disabled = false;
}
function showView(id){ document.querySelectorAll('.view').forEach(v=>v.style.display='none'); document.getElementById(id).style.display=(id==='paperView'?'flex':'block'); ['app'].forEach(x=>document.getElementById(x).style.display='none'); document.querySelector('.appbar').style.display='none'; document.querySelector('.dock').style.display='none'; const fb=document.getElementById('firmBar'); if(fb) fb.style.display='none'; window.scrollTo(0,0); if(id==='paperView') requestAnimationFrame(zoomFit); }
function hideView(){ document.querySelectorAll('.view').forEach(v=>v.style.display='none'); document.getElementById('app').style.display=''; document.querySelector('.appbar').style.display=''; document.querySelector('.dock').style.display='';  const fb=document.getElementById('firmBar'); if(fb) fb.style.display='';}
function doPrint(kind){ document.body.className = 'print-'+kind; if(kind==='paper' && window.onPaperPrinted) onPaperPrinted(); try{ window.print(); }catch(e){} }

// ---------- Etiketten ----------
function qrSvg(text){ const q = qrcode(0,'M'); q.addData(text); q.make(); return q.createSvgTag({cellSize:4, margin:2, scalable:true}); }
function showLabels(){
  closeOv('menuOv');
  document.getElementById('labelGrid').innerHTML = Object.values(families).map(f=>{
    const p = defaultOf(f);
    return `<div class="lab"><div class="hd">ADR SCAN</div>${qrSvg(QR_PREFIX+f.key)}<b>${esc(f.name)}</b><span>${p.bk===4?t('adrFree'):esc(adrText(p,LANG).split(',')[0])}</span></div>`;
  }).join('');
  showView('labelView');
}

// ---------- Menü ----------
function refreshMenuTexts(){
  learnSum.textContent = t('learned',{x:Object.keys(learned).length});
  masterNote.textContent = t('masterData',{x:PRODUCTS.length});
  if(window.renderAccount) renderAccount();
}
function openMenu(){
  sAbs.value = settings.abs; sEmp.value = settings.emp; sBef.value = settings.bef;
  fillSelect(sLang, [{value:'auto', label:t('auto')}, ...LANGS.map(l=>({value:l, label:LANG_NAMES[l]}))], appLangSetting);
  fillSelect(sPlang, PAPER_LANG_OPTIONS, settings.plang);
  learnTxt.value = JSON.stringify(learned); refreshMenuTexts();
  openOv('menuOv');
}
function saveSettings(){
  const oldDef = settings.plang;
  settings = {abs:sAbs.value, emp:sEmp.value, bef:sBef.value, plang:sPlang.value}; store.set('settings', settings);
  // Laufender Transport übernimmt die neue Standard-Sprache, wenn er noch die alte hatte
  if(!head.plang || head.plang===oldDef){ head.plang = settings.plang; store.set('head', head); }
  appLangSetting = sLang.value; store.set('appLang', appLangSetting);
  LANG = appLangSetting==='auto' ? phoneLang() : appLangSetting;
  applyI18n(); loadHead(); render(); refreshMenuTexts();
  closeOv('menuOv'); toast(t('saved'));
}
function importLearned(){ try{ Object.assign(learned, JSON.parse(learnTxt.value)); store.set('learned', learned); refreshMenuTexts(); toast(t('codesImported')); }catch(e){ toast(t('textInvalid')); } }
document.querySelectorAll('.ov').forEach(o=>o.addEventListener('click', e=>{ if(e.target===o) closeOv(o.id); }));
// Fenster nach unten wegziehen zum Schliessen (Handy)
(function swipeClose(){
  let s = null, y0 = 0, dy = 0, drag = false;
  document.addEventListener('touchstart', e => {
    const sh = e.target.closest('.ov.open:not(.page) .sheet'); if (!sh || e.touches.length !== 1) { s = null; return; }
    s = sh; y0 = e.touches[0].clientY; dy = 0; drag = false;
  }, {passive:true});
  document.addEventListener('touchmove', e => {
    if (!s) return;
    dy = e.touches[0].clientY - y0;
    const fromTop = s.scrollTop <= 0, onGrab = e.target.closest('.grab');
    if (!drag && dy > 8 && (fromTop || onGrab) && !e.target.closest('input,textarea,select')) drag = true;
    if (drag) { e.preventDefault(); s.style.transition = 'none'; s.style.transform = 'translateY(' + Math.max(0, dy) + 'px)'; }
  }, {passive:false});
  document.addEventListener('touchend', () => {
    if (!s) return;
    const ov = s.closest('.ov'); s.style.transition = '';
    if (drag && dy > 90) { s.style.transform = ''; closeOv(ov.id); } else s.style.transform = '';
    s = null; drag = false;
  });
})();

applyI18n(); setMsg(t('scanHint'));
if('serviceWorker' in navigator && (location.protocol==='https:' || location.hostname==='localhost')){ navigator.serviceWorker.register('sw.js').catch(()=>{}); }
// Start: siehe cloud.js (boot)
