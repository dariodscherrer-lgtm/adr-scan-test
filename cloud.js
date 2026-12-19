// ADR Scan – Login, Firmen, Einladungen, Verwaltung (Supabase)
// Ohne SUPABASE_URL/KEY in config.js läuft nur die Demo.

const sb = (typeof SUPABASE_URL === 'string' && SUPABASE_URL && SUPABASE_KEY && window.supabase)
  ? supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } })
  : null;

let CTX = gstore.get('ctx', null);          // {is_super, member:{role, display_name, firm:{id,name,address,paper_lang}}}
let MODE = 'demo';                          // 'demo' | 'firm'
let OFFLINE = false;
let ARCHIVE_VIEW = false;
const APP_URL = location.origin + location.pathname;
const firm = () => CTX && CTX.member && CTX.member.firm;
const isAdmin = () => !!(CTX && CTX.member && CTX.member.role === 'admin');
const isSuper = () => !!(CTX && CTX.is_super);
const inviteLink = code => APP_URL + '?invite=' + encodeURIComponent(code);

function errText(e) {
  const m = String((e && (e.message || e.error_description)) || e || '');
  if (m.includes('invite_invalid')) return t('invInvalid');
  if (m.includes('admin_needs_email')) return t('inviteAdmin', { x: '' }).replace(/<[^>]+>/g, '');
  if (/invalid login|invalid_credentials/i.test(m)) return t('loginFailed');
  return t('errGeneric', { x: esc(m) });
}

// ---------- Start ----------
async function boot() {
  const url = new URL(location.href);
  const inv = url.searchParams.get('invite');
  if (inv) { gstore.set('pendingInvite', inv); history.replaceState(null, '', location.pathname); }
  // Firmen-Zugang ohne Login nur über den speziellen Link (z.B. ?zugang=kibag). Normale Besucher sehen die allgemeine Seite.
  const zug = url.searchParams.get('zugang');
  // Der Link bleibt in der Adresse stehen: Wer die App so zum Home-Bildschirm hinzufügt, startet sie immer mit dem Firmen-Zugang
  // (die installierte App hat auf dem iPhone einen eigenen Speicher und wüsste sonst nichts davon).
  if (zug !== null) { gstore.set('openAccess', zug !== 'aus'); if (zug === 'aus') history.replaceState(null, '', location.pathname); }
  if (gstore.get('openAccess', null) === null && gstore.get('openData', null)) gstore.set('openAccess', true);   // Handys, die schon mit KIBAG arbeiten, bleiben dabei
  if (!inv && !gstore.get('pendingInvite', null) && gstore.get('useOwn', false) && gstore.get('ownList', []).length) { startOwn(); return; }   // eigene Liste auf diesem Handy

  if (!sb) { startDemo(); return; }
  sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') setTimeout(() => showAuth('newpw'), 50); });

  let session = null;
  try { session = (await sb.auth.getSession()).data.session; } catch (e) {}
  const pending = gstore.get('pendingInvite', null);
  if (pending) { await handleInvite(pending, session); return; }
  if (session || (CTX && CTX.member && !CTX.member._view)) { await startFirm(); return; }
  if (gstore.get('openAccess', false) && await startOpenMode()) return;   // nur mit Firmen-Link → freigegebene Firma
  startDemo();                                                            // alle anderen: allgemeine ADR-Scan-Seite
}

function startDemo() {
  MODE = 'demo'; gstore.set('mode', 'demo'); hideAuth();
  loadScope('demo', DEMO_PRODUCTS, { address: '', paper_lang: 'de' });
  renderFirmBar();
}

function enterFirm(list) {
  MODE = 'firm'; gstore.set('mode', 'firm'); hideAuth();
  LOCS = gstore.get('loc_' + firm().id, []);
  loadScope('f_' + firm().id, list, firm());
  applyLocToSettings(); renderFirmBar(); renderLoc();
}

async function startFirm() {
  if (CTX && CTX.member && !CTX.member._view) enterFirm(gstore.get('prod_' + firm().id, []));     // sofort aus dem Handy-Speicher
  try {
    const { data, error } = await sb.rpc('my_context'); if (error) throw error;
    CTX = data; gstore.set('ctx', CTX);
    if (!CTX.member) {
      if (CTX.is_super) { await startSuperView(gstore.get('superFirm', null)); openDash(); return; }   // Super-Admin: hochgeladene Produkte einer Firma ansehen
      showAuth('nofirm'); return;
    }
    const { data: rows, error: e2 } = await sb.from('products').select('data,pos').order('pos'); if (e2) throw e2;
    const list = rows.map(r => r.data);
    gstore.set('prod_' + firm().id, list);
    OFFLINE = false;
    enterFirm(list);
    loadLocations();
    syncCodes(); flushPapers();
  } catch (e) {
    if (CTX && CTX.member) { OFFLINE = true; renderFirmBar(); }
    else showAuth('start', errText(e), true);
  }
}

// ---------- Firmenleiste ----------
function renderFirmBar() {
  // Keine eigene Leiste mehr oben (Firma/Demo/Konto stehen im Menü ⚙︎). Nur «Offline» klein in der Kopfzeile.
  const fb = document.getElementById('firmBar'); if (fb) fb.innerHTML = '';
  const nb = document.getElementById('netBadge'); if (nb) nb.textContent = (MODE === 'firm' && OFFLINE) ? t('offShort') : '';
}
window.addEventListener('online', () => { if (MODE === 'firm' && sb) startFirm(); });

// ---------- Login-Ansichten ----------
function hideAuth() { document.getElementById('authOv').classList.remove('open'); }
function authMsg(msg, isErr) { return msg ? `<div class="msg ${isErr ? 'err' : ''}">${msg}</div>` : ''; }
const field = (id, label, type, ph, val) => `<span class="lbl">${label}</span><div class="inp sm"><input id="${id}" type="${type}" placeholder="${ph || ''}" value="${esc(val || '')}" autocomplete="${type === 'password' ? 'current-password' : type === 'email' ? 'email' : 'name'}"></div>`;

function showAuth(view, msg, isErr, info) {
  const b = document.getElementById('authBody');
  const demoBtn = `<button class="tlink" onclick="startDemo()">${t('demo')}</button>`;
  if (view === 'start' || view === 'register') {
    const reg = view === 'register';
    b.innerHTML = `<p>${t('authSub')}</p>
      ${field('aEmail', t('email'), 'email')}
      ${field('aPw', t('password'), 'password')}
      <button class="btn pri" onclick="doLogin(${reg})">${t(reg ? 'register' : 'loginBtn')}</button>
      ${authMsg(msg, isErr)}
      <button class="tlink" onclick="showAuth('${reg ? 'start' : 'register'}')">${t(reg ? 'haveAccount' : 'noAccount')}</button>
      ${reg ? '' : `<button class="tlink" onclick="doReset()">${t('forgot')}</button>`}
      ${demoBtn}`;
  } else if (view === 'newpw') {
    b.innerHTML = `<p>${t('newPw')}</p>${field('aPw', t('password'), 'password')}
      <button class="btn pri" onclick="doNewPw()">${t('save')}</button>${authMsg(msg, isErr)}`;
  } else if (view === 'nofirm') {
    b.innerHTML = `${authMsg(t('noFirm'))}<button class="btn ghost" onclick="doLogout(true)">${t('logout')}</button>${demoBtn}`;
  } else if (view === 'joinWorker') {
    b.innerHTML = `<p>${t('inviteText', { x: esc(info.firm) })}</p>
      ${field('aName', t('yourName'), 'text', '', gstore.get('pendingName', ''))}
      <button class="btn pri" onclick="joinWorker()">${t('join')}</button>${authMsg(msg, isErr)}
      <button class="tlink" onclick="cancelInvite()">${t('cancel')}</button>`;
  } else if (view === 'joinAdmin') {
    b.innerHTML = `<p>${t('inviteAdmin', { x: esc(info.firm) })}</p>
      ${field('aName', t('yourName'), 'text', '', gstore.get('pendingName', ''))}
      ${field('aEmail', t('email'), 'email')}
      ${field('aPw', t('password'), 'password')}
      <div class="btn2"><button class="btn pri" onclick="joinAdmin(true)">${t('register')}</button><button class="btn ghost" onclick="joinAdmin(false)">${t('loginBtn')}</button></div>
      ${authMsg(msg, isErr)}
      <button class="tlink" onclick="cancelInvite()">${t('cancel')}</button>`;
  } else if (view === 'joinAdminLogged') {
    b.innerHTML = `<p>${t('inviteText', { x: esc(info.firm) })} (${t('roleAdmin')})</p>
      ${field('aName', t('yourName'), 'text', '', gstore.get('pendingName', '') || (CTX && CTX.member && CTX.member.display_name) || '')}
      <button class="btn pri" onclick="joinWithCode()">${t('join')}</button>${authMsg(msg, isErr)}
      <button class="tlink" onclick="cancelInvite()">${t('cancel')}</button>`;
  } else if (view === 'msg') {
    b.innerHTML = authMsg(msg, isErr) + `<button class="btn ghost" onclick="cancelInvite()">${t('close')}</button>`;
  }
  document.getElementById('authOv').classList.add('open');
}

async function doLogin(register) {
  const email = aEmail.value.trim(), password = aPw.value;
  if (!email || !password) return;
  try {
    await signOutAnon();
    const r = register
      ? await sb.auth.signUp({ email, password, options: { emailRedirectTo: APP_URL } })
      : await sb.auth.signInWithPassword({ email, password });
    if (r.error) throw r.error;
    if (!r.data.session) { showAuth('register', t('confirmEmail')); return; }
    await startFirm();
  } catch (e) { showAuth(register ? 'register' : 'start', errText(e), true); }
}
async function doReset() {
  const email = (document.getElementById('aEmail') || {}).value;
  if (!email) { aEmail.focus(); return; }
  const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: APP_URL });
  showAuth('start', error ? errText(error) : t('resetSent'), !!error);
}
async function doNewPw() {
  const { error } = await sb.auth.updateUser({ password: aPw.value });
  if (error) { showAuth('newpw', errText(error), true); return; }
  toast(t('saved')); await startFirm();
}
async function signOutAnon() {
  const s = (await sb.auth.getSession()).data.session;
  if (s && s.user && s.user.is_anonymous) await sb.auth.signOut();
}

// ---------- Einladungen annehmen ----------
async function handleInvite(code, session) {
  let info = null;
  try { const r = await sb.rpc('invite_info', { p_code: code }); if (r.error) throw r.error; info = r.data; }
  catch (e) { showAuth('msg', errText(e), true); return; }
  if (!info) { gstore.set('pendingInvite', null); showAuth('msg', t('invInvalid'), true); return; }
  const realUser = session && session.user && !session.user.is_anonymous;
  if (info.role === 'worker') {
    // Ein Admin-Konto soll nicht aus Versehen zum Arbeiter werden
    if (realUser) { gstore.set('pendingInvite', null); showAuth('msg', t('invWorkerNote') + '<br><br>' + t('inviteText', { x: esc(info.firm) }), false); return; }
    showAuth('joinWorker', null, false, info);
  } else {
    if (realUser) {
      if (gstore.get('pendingName', null)) { await joinWithCode(); return; }     // zurück nach E-Mail-Bestätigung
      showAuth('joinAdminLogged', null, false, info);
    } else showAuth('joinAdmin', null, false, info);
  }
  showAuth._info = info;
}
function cancelInvite() { gstore.set('pendingInvite', null); gstore.set('pendingName', null); boot(); }

async function joinWorker() {
  const name = aName.value.trim(); if (!name) { aName.focus(); return; }
  try {
    let s = (await sb.auth.getSession()).data.session;
    if (!s) { const r = await sb.auth.signInAnonymously(); if (r.error) throw r.error; }
    await joinWithCode(name);
  } catch (e) { showAuth('joinWorker', errText(e), true, showAuth._info); }
}
async function joinAdmin(register) {
  const name = aName.value.trim(), email = aEmail.value.trim(), password = aPw.value;
  if (!name) { aName.focus(); return; }
  if (!email || !password) return;
  gstore.set('pendingName', name);
  try {
    await signOutAnon();
    const r = register
      ? await sb.auth.signUp({ email, password, options: { emailRedirectTo: APP_URL } })
      : await sb.auth.signInWithPassword({ email, password });
    if (r.error) throw r.error;
    if (!r.data.session) { showAuth('msg', t('confirmEmail')); return; }   // Einladung bleibt gespeichert
    await joinWithCode(name);
  } catch (e) { showAuth('joinAdmin', errText(e), true, showAuth._info); }
}
async function joinWithCode(nameArg) {
  const code = gstore.get('pendingInvite', null);
  const name = nameArg || (document.getElementById('aName') || {}).value || gstore.get('pendingName', '') || '';
  try {
    const { data, error } = await sb.rpc('join_firm', { p_code: code, p_name: name.trim() }); if (error) throw error;
    CTX = data; gstore.set('ctx', CTX);
    gstore.set('pendingInvite', null); gstore.set('pendingName', null);
    await startFirm();
  } catch (e) { gstore.set('pendingInvite', null); showAuth('msg', errText(e), true); }
}

function doLogout(force) {
  const go = async () => {
    try { if (sb) await sb.auth.signOut(); } catch (e) {}
    if (firm()) gstore.set('prod_' + firm().id, null);
    CTX = null; gstore.set('ctx', null); gstore.set('mode', null);
    closeOv('menuOv'); showAuth('start');
  };
  if (force === true) go(); else dialog(t('logout') + '?', t('logoutText'), t('logout'), go);
}

// ---------- Gelernte Codes & Archiv teilen ----------
async function syncCodes() {
  if (MODE !== 'firm' || !sb || isView()) return;
  try {
    const { data, error } = await sb.from('learned_codes').select('code,family'); if (error) throw error;
    const server = {}; data.forEach(r => server[r.code] = r.family);
    const missing = Object.keys(learned).filter(c => !(c in server)).map(c => ({ firm_id: firm().id, code: c, family: learned[c] }));
    if (missing.length) await sb.from('learned_codes').upsert(missing);
    learned = Object.assign({}, learned, server); store.set('learned', learned);
  } catch (e) {}
}
window.onLearn = async (code, family) => {
  if (MODE !== 'firm' || !sb || isView()) return;
  try { await sb.from('learned_codes').upsert({ firm_id: firm().id, code, family }); } catch (e) {}   // sonst beim nächsten Sync
};
// Jedes Papier wird gespeichert: Daten + PDF in der Cloud (auch im offenen Modus für die freigegebene Firma)
const canSavePapers = () => MODE === 'firm' && sb && firm() && (!isView() || isOpen());
window.onPaperPrinted = (blob) => {
  if (!canSavePapers() || ARCHIVE_VIEW) return;
  const pts = r2(positions.map(calc).reduce((s, r) => s + (r.punkte || 0), 0));
  const rec = { firm_id: firm().id, vehicle: head.fz || '', points: pts,
    data: { html: document.getElementById('paper').innerHTML, place: head.ort || '', date: head.datum || '', location: (curLoc() || {}).name || '' } };
  savePaperCloud(rec, blob);
};
async function savePaperCloud(rec, blob) {
  let path = null;
  try {
    if (!blob) blob = await makePdfBlob();
    if (blob && navigator.onLine) {
      const id = (crypto.randomUUID ? crypto.randomUUID() : Date.now() + '-' + Math.random().toString(36).slice(2));
      path = `${rec.firm_id}/${new Date().toISOString().slice(0, 7)}/${id}.pdf`;
      const { error } = await sb.storage.from('papers').upload(path, blob, { contentType: 'application/pdf' });
      if (error) { console.warn(error); path = null; }
    }
  } catch (e) { console.warn(e); path = null; }
  rec.pdf_path = path;
  const q = store.get('pendingPapers', []); q.push(rec); store.set('pendingPapers', q);
  flushPapers();
}
async function flushPapers() {
  if (!canSavePapers()) return;
  const q = store.get('pendingPapers', []); if (!q.length) return;
  const left = [];
  for (const r of q) {
    try {
      const { error } = await sb.rpc('save_paper', { p_firm: r.firm_id, p_vehicle: r.vehicle, p_points: r.points, p_data: r.data, p_pdf: r.pdf_path || null });
      if (error) throw error;
    } catch (e) { left.push(r); }
  }
  store.set('pendingPapers', left);
}
async function openPdf(path) {
  const w = window.open('', '_blank');
  const { data, error } = await sb.storage.from('papers').createSignedUrl(path, 600);
  if (error || !data) { if (w) w.close(); toast(errText(error || {}).replace(/<[^>]+>/g, '')); return; }
  if (w) w.location = data.signedUrl; else location.href = data.signedUrl;
}
const _showPaper = showPaper;
showPaper = function () { ARCHIVE_VIEW = false; _showPaper(); };

// ---------- Menü: Konto & Verwaltung ----------
function info(html) { document.getElementById('infoSheet').innerHTML = '<div class="grab"></div>' + html; openOv('infoOv'); }
const rowbtn = (fn, icon, title, sub) => `<button class="rowbtn" onclick="${fn}">${ic(icon)}<span class="t">${title}${sub ? `<small>${sub}</small>` : ''}</span></button>`;

function renderAccount() {
  const a = document.getElementById('acctBox'), ad = document.getElementById('adminBox');
  if (MODE === 'own') {
    a.innerHTML = `<div class="acct"><div class="t"><b>${t('ownT')}</b>${t('ownSub', { x: PRODUCTS.length })}</div><button onclick="leaveOwn()">${t('ownLeave')}</button></div>`;
    ad.innerHTML = ownRows(); return;
  }
  if (!sb) { a.innerHTML = ''; ad.innerHTML = ownRows(); return; }
  if (MODE === 'firm' && isOpen()) {
    a.innerHTML = `<div class="acct"><div class="t"><b>${esc(firm().name)}</b>${t('openMode')}</div><button onclick="closeOv('menuOv');showAuth('start')">${t('loginBtn')}</button></div>`;
  } else if (MODE === 'firm' && isView()) {
    a.innerHTML = `<div class="acct"><div class="t"><b>${esc(firm().name)}</b>${t('superAdmin')} · ${t('viewOnly')}</div><button onclick="doLogout()">${t('logout')}</button></div>`;
  } else if (MODE === 'firm') {
    const m = CTX.member;
    a.innerHTML = `<div class="acct"><div class="t"><b>${esc(m.firm.name)}</b>${esc(m.display_name || '')} · ${t(m.role === 'admin' ? 'roleAdmin' : 'roleWorker')}</div><button onclick="doLogout()">${t('logout')}</button></div>`;
  } else if (isSuper()) {
    a.innerHTML = `<div class="acct"><div class="t"><b>${t('superAdmin')}</b>${t('demoBanner')}</div><button onclick="doLogout()">${t('logout')}</button></div>`;
  } else {
    a.innerHTML = `<div class="acct"><div class="t"><b>${t('demoBanner')}</b></div><button onclick="closeOv('menuOv');showAuth('start')">${t('loginBtn')}</button></div>`;
  }
  let f = '', h = '', su = '';
  if (MODE === 'firm' && LOCS.length) { const l = curLoc(); f += rowbtn("closeOv('menuOv');openLocPicker()", 'search', t('locChange'), l ? esc(l.name) : t('locNone')); }
  if (MODE === 'firm' && !isView()) f += rowbtn('openArchive()', 'doc', t('archive'));
  if (isAdmin() && MODE === 'firm') {
    h += rowbtn("makeInvite('worker')", 'qr', t('invWorker')) +
      rowbtn("makeInvite('admin')", 'plus', t('invAdmin')) +
      rowbtn('openMembers()', 'gear', t('membersT', { x: '…' })) +
      rowbtn("closeOv('menuOv');openLocAdmin()", 'search', t('locsT', { x: LOCS.length })) +
      rowbtn('exportProducts()', 'print', t('exportList')) +
      `<label class="rowbtn">${ic('plus')}<span class="t">${t('importList')}<small>${t('importNote')}</small></span><input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="importProducts(this)"></label>` +
      rowbtn('saveFirmAddress()', 'check', t('saveFirmAddr'));
  }
  if (isSuper()) su += rowbtn('openDash()', 'gear', t('mOverview')) + (isView() ? rowbtn('pickViewFirm()', 'search', t('firmSwitch'), esc(firm().name)) : '') + rowbtn('openStats()', 'search', t('statsT')) + rowbtn('openFirms()', 'gear', t('firmsT', { x: '…' })) + rowbtn('newFirmForm()', 'plus', t('newFirm'));
  ad.innerHTML = mcard(t('superAdmin'), su) + mcard(MODE === 'firm' ? esc(firm().name) : t('mFirm'), f) + mcard(t('adminArea'), h) + ownRows();
}

function showLink(link, note) {
  info(`<h2>${t(note === 'admin' ? 'invAdmin' : 'invWorker')}</h2><div class="lead">${t(note === 'admin' ? 'invAdminNote' : 'invWorkerNote')}</div>
    <div class="qrbox">${qrSvg(link)}<code>${esc(link)}</code></div>
    <div class="btn2"><button class="btn pri" onclick="shareLink('${link}')">${t('share')}</button><button class="btn ghost" onclick="copyLink('${link}')">${t('copy')}</button></div>
    <button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
}
async function shareLink(link) { try { await navigator.share({ title: 'ADR Scan', url: link }); } catch (e) { copyLink(link); } }
async function copyLink(link) { try { await navigator.clipboard.writeText(link); toast(t('copied')); } catch (e) { prompt('', link); } }

async function makeInvite(role) {
  try { const { data, error } = await sb.rpc('create_invite', { p_role: role }); if (error) throw error; showLink(inviteLink(data), role); }
  catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}

async function openMembers() {
  try {
    const me = (await sb.auth.getUser()).data.user.id;
    const { data, error } = await sb.from('members').select('user_id,display_name,role,created_at').order('created_at'); if (error) throw error;
    info(`<h2>${t('membersT', { x: data.length })}</h2><div class="mlist">${data.map(m => `<div class="mrow"><div class="t">${esc(m.display_name || t('noName'))}${m.user_id === me ? ' (' + t('you') + ')' : ''}<br><small>${t(m.role === 'admin' ? 'roleAdmin' : 'roleWorker')} · ${new Date(m.created_at).toLocaleDateString(LOCALES[LANG])}</small></div>${m.user_id === me ? '' : `<button onclick="removeMember('${m.user_id}','${esc(m.display_name || t('noName')).replace(/'/g, '')}')">${t('remove')}</button>`}</div>`).join('')}</div>
      <button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}
function removeMember(id, name) {
  dialog(t('removeQ', { x: name }), t('removeText'), t('remove'), async () => {
    const { error } = await sb.from('members').delete().eq('user_id', id);
    if (error) toast(errText(error).replace(/<[^>]+>/g, '')); else openMembers();
  });
}

async function saveFirmAddress() {
  const addr = document.getElementById('sAbs').value;
  const { error } = await sb.from('firms').update({ address: addr, paper_lang: document.getElementById('sPlang').value }).eq('id', firm().id);
  if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
  CTX.member.firm.address = addr; gstore.set('ctx', CTX); toast(t('saved'));
}

async function openArchive() {
  try {
    const [{ data, error }, mem] = await Promise.all([
      sb.from('papers').select('id,created_at,vehicle,points,user_id,pdf_path').order('created_at', { ascending: false }).limit(60),
      sb.from('members').select('user_id,display_name')]);
    if (error) throw error;
    const names = {}; (mem.data || []).forEach(m => names[m.user_id] = m.display_name);
    info(`<h2>${t('archive')}</h2>` + (data.length ? `<div class="mlist">${data.map(p => `<div class="mrow" onclick="openPaper(${p.id})" style="cursor:pointer"><div class="t"><b>${new Date(p.created_at).toLocaleString(LOCALES[LANG], { dateStyle: 'short', timeStyle: 'short' })}</b> · ${esc(p.vehicle || '–')}<br><small>${esc(names[p.user_id] || t('noName'))} · ${fmt(p.points)} ${t('points')}</small></div>${p.pdf_path ? `<button onclick="event.stopPropagation();openPdf('${p.pdf_path}')">PDF</button>` : ic('doc')}</div>`).join('')}</div>` : `<div class="lead">${t('archiveEmpty')}</div>`) +
      `<button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}
async function openPaper(id) {
  const { data, error } = await sb.from('papers').select('data').eq('id', id).single();
  if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
  closeOv('infoOv'); closeOv('menuOv');
  ARCHIVE_VIEW = true;
  document.getElementById('paper').innerHTML = data.data.html;   // eigenes, von der App erzeugtes HTML
  showView('paperView');
}

// ---------- Super-Admin (Dario) ----------
async function openFirms() {
  try {
    const { data, error } = await sb.rpc('list_firms'); if (error) throw error;
    info(`<h2>${t('firmsT', { x: data.length })}</h2><div class="mlist">${data.map(f => `<div class="mrow"><div class="t"><b>${esc(f.name)}</b><br><small>${t('firmStats', { m: f.members, p: f.products })}</small></div><button style="background:var(--orange);color:var(--ink)" onclick="startSuperView('${f.id}')">${t('viewBtn')}</button><button style="background:var(--bg);color:var(--ink)" onclick="superInvite('${f.id}')">${t('adminLink')}</button><button style="background:var(--bg);color:var(--ink)" onclick="superExport('${f.id}','${esc(f.name).replace(/'/g, '')}')">${t('exportShort')}</button><label class="firmimp">${t('importShort')}<input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="superImport(this,'${f.id}','${esc(f.name).replace(/'/g, '')}')"></label><label class="firmimp">${t('locShort')} ↑<input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="importLocs(this,'${f.id}','${esc(f.name).replace(/'/g, '')}')"></label><button style="background:var(--bg);color:var(--ink)" onclick="superExportLocs('${f.id}','${esc(f.name).replace(/'/g, '')}')">${t('locShort')} ↓</button><button onclick="deleteFirm('${f.id}','${esc(f.name).replace(/'/g, '')}')">${t('deleteFirm')}</button></div>`).join('')}</div>
      <button class="btn pri" onclick="newFirmForm()">${t('newFirm')}</button><button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}
function newFirmForm() {
  info(`<h2>${t('newFirm')}</h2>
    <span class="lbl">${t('firmName')}</span><div class="inp sm"><input id="nfName"></div>
    <span class="lbl">${t('firmAddr')}</span><div class="inp"><textarea id="nfAddr" rows="3" style="flex:1;border:0;background:transparent;font:inherit;font-size:15px;padding:12px 0;resize:vertical"></textarea></div>
    <button class="btn pri" onclick="createFirm()">${t('create')}</button><button class="btn ghost" onclick="closeOv('infoOv')">${t('cancel')}</button>`);
}
async function createFirm() {
  const name = nfName.value.trim(); if (!name) { nfName.focus(); return; }
  try {
    const { data, error } = await sb.rpc('create_firm', { p_name: name, p_address: nfAddr.value }); if (error) throw error;
    showLink(inviteLink(data), 'admin');
    document.querySelector('#infoSheet .lead').innerHTML = t('firmCreated');
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}
function deleteFirm(fid, name) {
  dialog(t('deleteFirmQ', { x: name }), t('deleteFirmText'), t('deleteFirm'), async () => {
    const { error } = await sb.rpc('delete_firm', { p_firm: fid });
    if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
    toast(t('deleted')); openFirms();
  });
}
async function superInvite(fid) {
  try { const { data, error } = await sb.rpc('super_admin_invite', { p_firm: fid }); if (error) throw error; showLink(inviteLink(data), 'admin'); }
  catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}

// ---------- Produktliste Excel ----------
const COLS = [['n', 'Produkt'], ['adr', 'ADR-Beschreibung'], ['bk', 'BK'], ['f', 'Faktor'], ['basis', 'Basis (Liter/kg)'],
  ['d', 'Dichte kg/L'], ['kg', 'Netto je Gebinde'], ['vp', 'Verpackung'], ['frei', 'Freigabe (JA/BEDINGT/NEIN)'],
  ['modus', 'Mengenmodus'], ['max', 'Max. je Verpackung'], ['regel', 'Sonderregel'], ['hinweis', 'Hinweis'],
  ['geb', 'Gebinde 1'], ['geb2', 'Gebinde 2'], ['adr_fr', 'ADR-Beschreibung FR'], ['adr_it', 'ADR-Beschreibung IT'], ['adr_en', 'ADR-Beschreibung EN']];
const NUM = ['bk', 'f', 'd', 'kg', 'max'];
const BK_FACTOR = { 0: null, 1: 50, 2: 3, 3: 1, 4: 0 };
function loadXLSX() {
  return window.XLSX ? Promise.resolve() : new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'xlsx.full.min.js'; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
}
async function exportProducts() {
  await loadXLSX();
  const src = PRODUCTS.length ? PRODUCTS : DEMO_PRODUCTS;
  const rows = src.map(p => { const o = {}; COLS.forEach(([k, h]) => o[h] = p[k] ?? ''); return o; });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows, { header: COLS.map(c => c[1]) }), 'Produkte');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([
    ['Spalte', 'Erklärung'],
    ['Produkt', 'Name. Varianten so: «Produkt – Variante» (z.B. «Lack – Grundklassierung»). Gleicher Name vor « – » = ein QR-Etikett.'],
    ['BK', 'Beförderungskategorie 0–4 (4 = ADR-frei, kommt nicht aufs Papier)'],
    ['Faktor', 'Faktor nach ADR 1.1.3.6 (leer = automatisch: BK1=50, BK2=3, BK3=1, BK4=0)'],
    ['Basis', 'Liter oder kg – in welcher Einheit die Menge zählt'],
    ['Mengenmodus', '«Manuell Liter» = Arbeiter gibt Liter ein · «Gewicht kg» / «kg netto» = Arbeiter gibt kg ein · «Auto kg→L» = kg eingeben, Umrechnung mit Dichte'],
    ['Freigabe', 'JA, BEDINGT (Sonderregel, App warnt) oder NEIN (App blockiert)'],
    ['ADR-Beschreibung FR/IT/EN', 'Optional: offizielle Benennung für Papiere in anderen Sprachen']]), 'Erklärung');
  XLSX.writeFile(wb, 'adr-scan-produktliste.xlsx');
}
// Excel-Datei lesen und prüfen → Liste der Produkte
// ---------- Produktliste einlesen: versteht auch Firmen-Excel mit eigenen Spaltennamen, Titelzeilen und mehreren Blättern ----------
const IMP_SYN = {
  n: ['produkt', 'produktname', 'artikel', 'artikelbezeichnung', 'artikelname', 'bezeichnung', 'name', 'handelsname', 'material', 'materialbezeichnung', 'aktuellerproduktname'],
  adr: ['adrbeschreibung', 'adrbezeichnung', 'beschreibunggemässadr', 'adrtext', 'eintragbeförderungspapier', 'beförderungspapiertext'],
  bk: ['bk', 'beförderungskategorie', 'befkat', 'transportkategorie', 'kategorie'],
  f: ['faktor', 'faktor1136', 'multiplikator', 'punktefaktor'],
  basis: ['basis', 'basisliterkg', 'adrbasis', 'einheit', 'mengeneinheit', 'basiseinheit'],
  d: ['dichte', 'dichtekgl', 'dichtegml', 'dichtekgdm3'],
  kg: ['nettojegebinde', 'standardnettokggebinde', 'nettokggebinde', 'nettokg', 'nettoinhalt', 'nettoinhaltjegebinde', 'nettoinhaltjegebindekg', 'inhalt', 'füllmenge', 'gebindegrösse', 'nettomenge'],
  vp: ['verpackung', 'standardverpackung', 'verpackungsart', 'artderversandstücke', 'gebindeart'],
  frei: ['freigabe', 'freigabejabedingtnein', 'freigegeben', 'status'],
  modus: ['mengenmodus', 'modus', 'eingabeart'],
  max: ['maxjeverpackung', 'maximaljeverpackung', 'maxverpackung', 'maxprogebinde'],
  regel: ['sonderregel', 'sonderregelcode', 'sondervorschrift'],
  hinweis: ['hinweis', 'hinweissonderregel', 'bemerkung', 'bemerkungen', 'notiz', 'kommentar'],
  geb: ['gebinde1', 'standardgebinde', 'gebinde'],
  geb2: ['gebinde2', 'weiteregebinde'],
  adr_fr: ['adrbeschreibungfr', 'descriptionadr'], adr_it: ['adrbeschreibungit', 'descrizioneadr'], adr_en: ['adrbeschreibungen', 'adrdescription'],
  // Nur zum Zusammensetzen der ADR-Beschreibung, wenn keine fertige Spalte da ist
  _un: ['unnummer', 'un', 'unnr', 'unno', 'unnumber'],
  _ben: ['offiziellebenennung', 'benennung', 'versandbezeichnung', 'offiziellebenennungfürdenversand', 'unversandbezeichnung'],
  _tech: ['technischebenennung', 'technischerName'.toLowerCase()],
  _kl: ['klasse', 'klassegefahrzettel', 'gefahrklasse', 'adrklasse'],
  _neben: ['nebengefahr', 'nebengefahren'],
  _vg: ['vg', 'verpackungsgruppe'],
  _tun: ['tunnel', 'tunnelcode', 'tunnelbeschränkungscode'],
  _umw: ['umweltgefährdend', 'umweltgefahr', 'meeresschadstoff']
};
const impNorm = s => String(s ?? '').toLowerCase().replace(/\[.*?\]|\(.*?\)/g, ' ').replace(/[^a-z0-9äöüéèàç]/g, '');
const IMP_MAP = {}; Object.entries(IMP_SYN).forEach(([k, arr]) => arr.forEach(s => { IMP_MAP[impNorm(s)] = k; }));
if (typeof COLS !== 'undefined') COLS.forEach(([k, h]) => { IMP_MAP[impNorm(h)] = k; IMP_MAP[k] = k; });
function impKey(h) {
  const x = impNorm(h); if (!x) return null;
  if (IMP_MAP[x]) return IMP_MAP[x];
  if (/^faktor/.test(x)) return 'f';
  if (/^dichte/.test(x)) return 'd';
  if (/^adrbeschreibung/.test(x)) return 'adr';
  if (/^freigabe/.test(x)) return 'frei';
  if (/^(netto|standardnetto).*(gebinde|kg)/.test(x)) return 'kg';
  return null;
}
const impNum = v => { if (typeof v === 'number') return v; const m = String(v ?? '').replace(/'/g, '').replace(',', '.').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : NaN; };
const FACTOR_BK = { 50: 1, 3: 2, 1: 3, 0: 4 };
// Liefert { rows, skipped, sheet } – wählt automatisch das Blatt und die Kopfzeile mit den meisten erkannten Spalten
function productsFromWorkbook(XLSX, wb) {
  let best = null;
  wb.SheetNames.forEach(name => {
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: true });
    for (let r = 0; r < Math.min(aoa.length, 25); r++) {
      const keys = (aoa[r] || []).map(impKey);
      const set = new Set(keys.filter(Boolean));
      if (!set.has('n') || !(set.has('bk') || set.has('adr') || set.has('_un') || set.has('f'))) continue;
      const data = aoa.slice(r + 1).filter(row => row[keys.indexOf('n')] !== '' && row[keys.indexOf('n')] != null).length;
      const score = set.size * 10 + Math.min(data, 200);
      if (!best || score > best.score) best = { score, name, r, keys, aoa };
    }
  });
  if (!best) throw new Error(typeof t === 'function' ? t('impNoHead') : 'no header');
  const rows = [], skipped = [];
  for (let i = best.r + 1; i < best.aoa.length; i++) {
    const row = best.aoa[i] || [], p = {}, x = {};
    best.keys.forEach((k, c) => {
      if (!k || (k in p) || (k in x)) return;                     // erste passende Spalte gewinnt
      let v = row[c]; if (v === '' || v == null) return;
      if (v instanceof Date) return;
      if (k[0] === '_') { x[k] = String(v).trim(); return; }
      if (['bk', 'f', 'd', 'kg', 'max'].includes(k)) { v = impNum(v); if (isNaN(v)) return; } else v = String(v).trim();
      if (v === '' || v === '--' || v === '-') return;
      p[k] = v;
    });
    if (!p.n) { if (Object.keys(p).length > 2) skipped.push({ r: i + 1, why: 'name' }); continue; }
    if (/^(total|summe|gesamt)\b/i.test(p.n)) continue;
    if (p.bk === undefined && p.f !== undefined && FACTOR_BK[p.f] !== undefined) p.bk = FACTOR_BK[p.f];
    if (p.bk === undefined && /adr-?frei|nicht geregelt|kein gefahrgut|nicht gefährlich/i.test((p.adr || '') + ' ' + (x._kl || '') + ' ' + (x._ben || '') + ' ' + (p.hinweis || ''))) p.bk = 4;
    if (!(Number.isInteger(p.bk) && p.bk >= 0 && p.bk <= 4)) { skipped.push({ r: i + 1, n: p.n, why: 'bk' }); continue; }
    if (p.f === undefined && BK_FACTOR[p.bk] !== null) p.f = BK_FACTOR[p.bk];
    // ADR-Beschreibung zusammensetzen, falls nur Einzelspalten vorhanden sind
    if (!p.adr && x._un && /\d{4}/.test(x._un) && x._ben) {
      const un = 'UN ' + x._un.match(/\d{4}/)[0];
      let s = un + ' ' + x._ben.toUpperCase();
      if (x._tech) s += ' (' + x._tech.toUpperCase() + ')';
      if (x._kl) s += ', ' + x._kl + (x._neben ? ' (' + x._neben + ')' : '');
      if (x._vg && !/^[-–]$/.test(x._vg)) s += ', VG ' + x._vg.replace(/^VG\s*/i, '');
      if (x._tun) s += ', ' + (/^\(/.test(x._tun) ? x._tun : '(' + x._tun + ')');
      if (x._umw && /^(ja|yes|x|true|1)/i.test(x._umw)) s += ', UMWELTGEFÄHRDEND';
      p.adr = s;
    }
    if (!p.adr && p.bk === 4) p.adr = 'ADR-frei';
    if (p.basis) p.basis = /^k/i.test(p.basis) ? 'kg' : 'Liter'; else p.basis = 'Liter';
    p.frei = String(p.frei || 'JA').toUpperCase(); if (!['JA', 'BEDINGT', 'NEIN'].includes(p.frei)) p.frei = /bed/i.test(p.frei) ? 'BEDINGT' : /nein|no/i.test(p.frei) ? 'NEIN' : 'JA';
    if (!p.modus) p.modus = p.basis === 'kg' ? 'Gewicht kg' : (p.d > 0 ? 'Auto kg→L' : 'Manuell Liter');
    if (!p.vp) p.vp = 'Gebinde';
    rows.push(p);
  }
  if (!rows.length) throw new Error(typeof t === 'function' ? t('impNoRows') : 'no rows');
  return { rows, skipped, sheet: best.name };
}

// Datei → Arbeitsmappe (CSV mit ; oder , wird erkannt)
function readProductsWorkbook(XLSX, buf, fname) {
  const isCsv = /\.(csv|txt)$/i.test(fname || '');
  if (isCsv) {
    let txt = new TextDecoder('utf-8').decode(buf);
    if (txt.includes('\uFFFD')) txt = new TextDecoder('windows-1252').decode(buf);
    const first = txt.split(/\r?\n/)[0] || '';
    const fs = (first.split(';').length >= first.split(',').length && first.includes(';')) ? ';' : (first.includes('\t') ? '\t' : ',');
    return XLSX.read(txt.replace(/^\uFEFF/, ''), { type: 'string', FS: fs, raw: true });
  }
  return XLSX.read(buf, { type: 'array', cellDates: true });
}

async function parseProductsFile(f) {
  await loadXLSX();
  const wb = readProductsWorkbook(XLSX, new Uint8Array(await f.arrayBuffer()), f.name);
  const res = productsFromWorkbook(XLSX, wb);
  const out = res.rows; out.sheet = wb.SheetNames.length > 1 ? res.sheet : ''; out.skipped = res.skipped;
  return out;
}
// Zusatzzeile für den Bestätigungs-Dialog: aus welchem Blatt, welche Zeilen übersprungen
function importInfo(out) {
  let s = '<br><small>' + (out.sheet ? t('impFrom', { s: esc(out.sheet) }) : '');
  if (out.skipped && out.skipped.length) {
    const ex = out.skipped.slice(0, 5).map(k => t('rowErr', { r: k.r, x: (k.n ? esc(k.n) + ' – ' : '') + t(k.why === 'bk' ? 'impNoBk' : 'needName') })).join('<br>');
    s += '<br><b>' + t('impSkip', { x: out.skipped.length }) + '</b><br>' + ex + (out.skipped.length > 5 ? '<br>…' : '');
  }
  return s + '</small>';
}
function writeProductsXlsx(src, filename) {
  const rows = src.map(p => { const o = {}; COLS.forEach(([k, h]) => o[h] = p[k] ?? ''); return o; });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows, { header: COLS.map(c => c[1]) }), 'Produkte');
  XLSX.writeFile(wb, filename);
}

// Firmen-Admin: eigene Firma
async function importProducts(inp) {
  const f = inp.files[0]; inp.value = ''; if (!f) return;
  try {
    const out = await parseProductsFile(f);
    dialog(t('importQ'), t('importText', { x: out.length }) + importInfo(out), t('replace'), async () => {
      const { data, error } = await sb.rpc('replace_products', { p_rows: out });
      if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
      gstore.set('prod_' + firm().id, out); setProducts(out); store.set('positions', positions); render();
      closeOv('menuOv'); toast(t('imported', { x: data }));
    });
  } catch (e) { toast(t('importErr', { x: e.message })); }
}

// Super-Admin: Produktliste einer beliebigen Firma ersetzen
async function superImport(inp, fid, name) {
  const f = inp.files[0]; inp.value = ''; if (!f) return;
  try {
    const out = await parseProductsFile(f);
    dialog(t('importQ'), `<b>${esc(name)}</b><br>` + t('importText', { x: out.length }) + importInfo(out), t('replace'), async () => {
      const { data, error } = await sb.rpc('super_replace_products', { p_firm: fid, p_rows: out });
      if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
      toast(t('imported', { x: data })); openFirms();
    });
  } catch (e) { toast(t('importErr', { x: e.message })); }
}

// Super-Admin: Produktliste einer beliebigen Firma als Excel herunterladen
async function superExport(fid, name) {
  try {
    await loadXLSX();
    const { data, error } = await sb.rpc('super_firm_products', { p_firm: fid }); if (error) throw error;
    writeProductsXlsx(data || [], 'produktliste-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.xlsx');
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}

// ---------- Eigene Produktliste (privat, nur auf diesem Handy, nichts geht in die Datenbank) ----------
function ownRows() {
  const has = gstore.get('ownList', []).length;
  let h = `<label class="rowbtn">${ic('plus')}<span class="t">${t('ownUpload')}<small>${t('ownNote')}</small></span><input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="importOwn(this)"></label>`;
  if (MODE === 'own') h += rowbtn('exportProducts()', 'print', t('ownDownload'));
  else {
    if (has) h += rowbtn('startOwn(true)', 'check', t('ownUse'), t('ownSub', { x: has }));
    h += rowbtn('exportProducts()', 'print', t('ownTemplate'));
  }
  if (has) h += rowbtn('deleteOwn()', 'trash', t('ownDelete'));
  return mcard(t('ownT'), h);
}
const mcard = (title, inner) => inner ? `<div class="mcard"><div class="mhd">${title}</div>${inner}</div>` : '';
async function importOwn(inp) {
  const f = inp.files[0]; inp.value = ''; if (!f) return;
  try {
    const out = await parseProductsFile(f);
    dialog(t('ownQ'), t('ownText', { x: out.length }) + importInfo(out), t('ownUseBtn'), () => {
      gstore.set('ownList', out); startOwn(true); toast(t('imported', { x: out.length }));
    });
  } catch (e) { toast(t('importErr', { x: e.message })); }
}
function startOwn(fromMenu) {
  const list = gstore.get('ownList', []); if (!list.length) return;
  if (!gstore.get('own_settings', null) && settings && settings.abs !== undefined) gstore.set('own_settings', settings);   // Absender usw. übernehmen
  MODE = 'own'; gstore.set('useOwn', true); hideAuth();
  loadScope('own', list, { address: '', paper_lang: (settings && settings.plang) || 'de' });
  renderFirmBar(); renderLoc();
  if (fromMenu) { closeOv('menuOv'); closeOv('infoOv'); }
}
function leaveOwn() {
  gstore.set('useOwn', false); MODE = 'demo'; closeOv('menuOv');
  boot();
}
function deleteOwn() {
  dialog(t('ownDelQ'), t('ownDelText'), t('delete'), () => {
    gstore.set('ownList', []); gstore.set('own_positions', []);
    if (MODE === 'own') leaveOwn(); else renderAccount();
  });
}

// ---------- Offener Modus (Login ausgeschaltet, Schalter in der Datenbank: app_settings 'open_firm') ----------
const isOpen = () => !!(CTX && CTX.member && CTX.member._open);
async function startOpenMode() {
  let d = null;
  try { const r = await sb.rpc('open_mode'); if (r.error) throw r.error; d = r.data; gstore.set('openData', d); }
  catch (e) { d = gstore.get('openData', null); }          // offline: letzter Stand
  if (!d || !d.firm) return false;
  CTX = { is_super: false, member: { role: 'open', display_name: '', location_id: gstore.get('vloc_' + d.firm.id, null), _view: true, _open: true, firm: d.firm } };
  gstore.set('loc_' + d.firm.id, d.locations || []);
  enterFirm(d.products || []);
  if (LOCS.length && !curLoc()) openLocPicker(true);
  return true;
}

// ---------- Super-Admin: hochgeladene Produkte einer Firma ansehen (nur lesen, nichts wird gespeichert) ----------
const isView = () => !!(CTX && CTX.member && CTX.member._view);
async function startSuperView(fid) {
  try {
    const { data: firms, error } = await sb.from('firms').select('id,name,address,paper_lang').order('created_at'); if (error) throw error;
    if (!firms.length) { startDemo(); return; }
    const f = firms.find(x => x.id === fid) || firms.find(x => !/demo/i.test(x.name)) || firms[0];
    const { data: prods, error: e2 } = await sb.rpc('super_firm_products', { p_firm: f.id }); if (e2) throw e2;
    gstore.set('superFirm', f.id);
    CTX.member = { role: 'super', display_name: t('superAdmin'), location_id: gstore.get('vloc_' + f.id, null), _view: true,
                   firm: { id: f.id, name: f.name, address: f.address || '', paper_lang: f.paper_lang || 'de' } };
    OFFLINE = false; closeOv('infoOv'); closeOv('menuOv');
    enterFirm(prods || []);
    loadLocations();
    toast(f.name);
  } catch (e) { startDemo(); toast(errText(e).replace(/<[^>]+>/g, '')); }
}
async function pickViewFirm() {
  try {
    const { data, error } = await sb.from('firms').select('id,name').order('created_at'); if (error) throw error;
    info(`<h2>${t('firmSwitch')}</h2><div class="res">${data.map(f => `<button onclick="startSuperView('${f.id}')"><span class="tag ${f.id === firm().id ? 'bk4' : ''}">${f.id === firm().id ? '✓' : '🏢'}</span><span class="t"><b>${esc(f.name)}</b></span></button>`).join('')}</div>
      <button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}

// ---------- Standorte (Werke) ----------
let LOCS = [];
const curLoc = () => (MODE === 'firm' && CTX && CTX.member) ? LOCS.find(l => l.id === CTX.member.location_id) || null : null;
async function loadLocations() {
  if (isOpen()) { renderLoc(); return; }
  try {
    const { data, error } = await sb.from('locations').select('id,name,address,pos').eq('firm_id', firm().id).order('pos'); if (error) throw error;
    LOCS = data || []; gstore.set('loc_' + firm().id, LOCS);
  } catch (e) { /* offline: gespeicherte Liste */ }
  applyLocToSettings(); renderLoc();
  if (LOCS.length && !curLoc()) openLocPicker(true);
}
function renderLoc() {
  const chip = document.getElementById('locChip'), title = document.getElementById('appTitle'); if (!chip) return;
  const l = curLoc();
  const show = MODE === 'firm' && LOCS.length;
  chip.style.display = show ? 'block' : 'none';
  title.classList.toggle('hasloc', !!show);
  chip.textContent = show ? '📍 ' + (l ? l.name : t('locNone')) + ' ▾' : '';
}
// Absender auf dem Papier = Adresse des Standorts
function applyLocToSettings() {
  const l = curLoc(); if (!l) return;
  const a = l.address || (firm().name + '\n' + l.name);
  if (settings.abs !== a) { settings.abs = a; store.set('settings', settings); }
}
function openLocPicker(first) {
  if (MODE !== 'firm' || !LOCS.length) return;
  info(`<h2>${t('chooseLoc')}</h2><div class="lead">${t('chooseLocLead')}</div>
    ${LOCS.length > 6 ? `<div class="search"><svg class="i"><use href="#i-search"/></svg><input id="locQ" placeholder="${t('locSearch')}" oninput="renderLocList()" autocomplete="off"></div>` : ''}
    <div class="res" id="locList"></div>
    ${first ? '' : `<button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`}`);
  renderLocList();
}
function renderLocList() {
  const q = ((document.getElementById('locQ') || {}).value || '').toLowerCase().trim(), cur = curLoc();
  document.getElementById('locList').innerHTML = LOCS.filter(l => !q || (l.name + ' ' + l.address).toLowerCase().includes(q)).map(l =>
    `<button onclick="pickLoc('${l.id}')"><span class="tag ${cur && cur.id === l.id ? 'bk4' : ''}">${cur && cur.id === l.id ? '✓' : '📍'}</span><span class="t"><b>${esc(l.name)}</b><small>${esc((l.address || '').replace(/\n/g, ', '))}</small></span></button>`).join('');
}
async function pickLoc(id) {
  CTX.member.location_id = id; if (isView()) gstore.set('vloc_' + firm().id, id); else gstore.set('ctx', CTX);
  applyLocToSettings(); renderLoc(); closeOv('infoOv');
  const l = curLoc(); toast(t('location') + ': ' + (l ? l.name : ''));
  if (!isView()) try { await sb.rpc('set_my_location', { p_loc: id }); } catch (e) { }
}

// Admin: Standorte verwalten
async function openLocAdmin() {
  await loadLocations();
  info(`<h2>${t('locsT', { x: LOCS.length })}</h2>
    <div class="mlist">${LOCS.map(l => `<div class="mrow"><div class="t"><b>${esc(l.name)}</b><br><small style="white-space:pre-line">${esc(l.address)}</small></div>
      <button style="background:var(--bg);color:var(--ink)" onclick="editLoc('${l.id}')">✎</button><button onclick="deleteLoc('${l.id}')">${t('remove')}</button></div>`).join('')}</div>
    <button class="btn pri" onclick="editLoc()">${t('locAdd')}</button>
    <label class="btn ghost" style="cursor:pointer">${t('locImport')}<input type="file" accept=".xlsx,.xls,.csv" style="display:none" onchange="importLocs(this, firm().id, firm().name)"></label>
    <div class="note">${t('locImportNote')}</div>
    <button class="btn ghost" onclick="exportLocs(LOCS, firm().name)">${t('locExport')}</button>
    <button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
}
function editLoc(id) {
  const l = LOCS.find(x => x.id === id) || { name: '', address: firm().name + '\n' };
  info(`<h2>${id ? esc(l.name) : t('locAdd')}</h2>
    <span class="lbl">${t('locName')}</span><div class="inp sm"><input id="lName" value="${esc(l.name)}"></div>
    <span class="lbl">${t('locAddr')}</span><div class="inp"><textarea id="lAddr" rows="4" style="flex:1;border:0;background:transparent;font:inherit;font-size:15px;padding:12px 0;resize:vertical">${esc(l.address)}</textarea></div>
    <button class="btn pri" onclick="saveLoc(${id ? `'${id}'` : 'null'})">${t('save')}</button><button class="btn ghost" onclick="openLocAdmin()">${t('cancel')}</button>`);
}
async function saveLoc(id) {
  const name = lName.value.trim(), address = lAddr.value.trim(); if (!name) { toast(t('locNeed')); return; }
  const q = id ? sb.from('locations').update({ name, address }).eq('id', id)
               : sb.from('locations').insert({ firm_id: firm().id, name, address, pos: LOCS.length });
  const { error } = await q; if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
  toast(t('saved')); openLocAdmin();
}
function deleteLoc(id) {
  const l = LOCS.find(x => x.id === id); if (!l) return;
  dialog(t('locDeleteQ', { x: esc(l.name) }), t('locDeleteText'), t('remove'), async () => {
    const { error } = await sb.from('locations').delete().eq('id', id);
    if (error) toast(errText(error).replace(/<[^>]+>/g, '')); else openLocAdmin();
  });
}
// Excel: Spalten «Standort» (oder «Name») und «Adresse». Mehrzeilige Adresse: Zeilenumbruch in der Zelle oder « | ».
async function importLocs(inp, fid, fname) {
  const f = inp.files[0]; inp.value = ''; if (!f) return;
  try {
    await loadXLSX();
    const wb = readProductsWorkbook(XLSX, new Uint8Array(await f.arrayBuffer()), f.name);
    // Kopfzeile mit «Standort»/«Name» suchen – auf allen Blättern, auch unter Titelzeilen
    const isName = h => /^(standort|standorte|name|werk|werkhof|site|sede|filiale|niederlassung)$/i.test(String(h).trim());
    const isAddr = h => /^(adresse|address|absender|indirizzo|anschrift)$/i.test(String(h).trim());
    let rows = [];
    for (const sn of wb.SheetNames) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, defval: '', raw: false });
      for (let i = 0; i < Math.min(aoa.length, 25) && !rows.length; i++) {
        const h = aoa[i] || [], ni = h.findIndex(isName), ai = h.findIndex(isAddr);
        if (ni < 0 || (ai < 0 && h.filter(Boolean).length > 3)) continue;
        rows = aoa.slice(i + 1).map(x => ({ name: String(x[ni] ?? '').trim(), address: ai < 0 ? '' : String(x[ai] ?? '').trim().replace(/\s*\|\s*/g, '\n') })).filter(x => x.name);
      }
      if (rows.length) break;
    }
    if (!rows.length) {
      // Keine Standort-Liste – ist es vielleicht eine Produktliste? Dann anbieten, sie richtig zu übernehmen.
      let prod = null; try { prod = productsFromWorkbook(XLSX, wb); } catch (e2) {}
      if (prod) {
        const out = prod.rows; out.sheet = wb.SheetNames.length > 1 ? prod.sheet : ''; out.skipped = prod.skipped;
        dialog(t('importQ'), `<b>${esc(fname)}</b><br>${t('locIsProd')}<br>` + t('importText', { x: out.length }) + importInfo(out), t('replace'), async () => {
          const own = MODE === 'firm' && firm() && firm().id === fid && !(CTX && CTX.is_super);
          const { data, error } = own ? await sb.rpc('replace_products', { p_rows: out }) : await sb.rpc('super_replace_products', { p_firm: fid, p_rows: out });
          if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
          if (MODE === 'firm' && firm() && firm().id === fid) { gstore.set('prod_' + fid, out); setProducts(out); render(); }
          toast(t('imported', { x: data })); if (!own) openFirms();
        });
        return;
      }
      throw new Error(t('locNoHead'));
    }
    dialog(t('locImport'), `<b>${esc(fname)}</b><br>${rows.length} ${t('locShort')}`, t('replace'), async () => {
      const { data, error } = await sb.rpc('replace_locations', { p_firm: fid, p_rows: rows });
      if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
      toast(t('locImported', { x: data }));
      if (MODE === 'firm' && firm() && firm().id === fid) openLocAdmin(); else openFirms();
    });
  } catch (e) { toast(t('importErr', { x: e.message })); }
}
async function exportLocs(list, name) {
  await loadXLSX();
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(list.map(l => ({ Standort: l.name, Adresse: l.address })), { header: ['Standort', 'Adresse'] }), 'Standorte');
  XLSX.writeFile(wb, 'standorte-' + name.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.xlsx');
}
async function superExportLocs(fid, name) {
  try { const { data, error } = await sb.rpc('super_firm_locations', { p_firm: fid }); if (error) throw error; exportLocs(data || [], name); }
  catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}


// ---------- Nutzungs-Statistik (ohne Cookies, ohne persönliche Daten) ----------
// Gerät = zufällige ID nur in der App. Gemeldet wird: geöffnet, noch aktiv (jede Minute), Papier erstellt.
const DEVICE = (() => { let d = gstore.get('dev', null); if (!d) { d = 'd' + Math.random().toString(36).slice(2) + Date.now().toString(36); gstore.set('dev', d); } return d; })();
function track(kind) {
  if (!sb || !navigator.onLine) return;
  const f = (MODE === 'firm' && firm()) ? firm().id : null;
  const l = (MODE === 'firm' && CTX && CTX.member && CTX.member.location_id) || null;
  sb.rpc('track', { p_device: DEVICE, p_firm: f, p_loc: l, p_kind: kind }).then(() => {}, () => {});
}
let _paperTracked = false;
const _showPaper2 = showPaper;
showPaper = function () { _paperTracked = false; _showPaper2(); };
const _onPaperPrinted = window.onPaperPrinted;
window.onPaperPrinted = (blob) => {
  if (ARCHIVE_VIEW) return;
  if (_paperTracked) return;            // ein Papier zählt und speichert nur einmal, auch wenn PDF und Druck
  _paperTracked = true; track('paper');
  _onPaperPrinted(blob);
};
setTimeout(() => track('open'), 2500);
setInterval(() => { if (document.visibilityState === 'visible') track('ping'); }, 60000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') track('ping'); });

let _statsTimer = null;
async function openStats() {
  closeOv('menuOv');
  const draw = async () => {
    try {
      const { data: s, error } = await sb.rpc('super_stats'); if (error) throw error;
      const max = Math.max(1, ...s.days.map(d => d.devices));
      const tile = (v, l, hi) => `<div class="stile${hi ? ' hi' : ''}"><b>${v}</b><span>${l}</span></div>`;
      info(`<h2>${t('statsT')}</h2>
        <div class="stiles">${tile(s.online, t('statsNow'), true)}${tile(s.today, t('statsToday'))}${tile(s.week, t('statsWeek'))}${tile(s.month, t('statsMonth'))}</div>
        <span class="lbl">${t('statsPapers')}</span>
        <div class="stiles">${tile(s.p_today, t('statsToday'))}${tile(s.p_week, t('statsWeek'))}${tile(s.p_month, t('statsMonth'))}${tile(s.total, t('statsTotal'))}</div>
        <span class="lbl">${t('statsDaily')}</span>
        <div class="sbars">${s.days.map(d => `<i title="${d.day}: ${d.devices} / ${d.papers}" style="height:${Math.round(d.devices / max * 100)}%"></i>`).join('')}</div>
        <span class="lbl">${t('statsByLoc')}</span>
        ${s.locs.length ? `<div class="mlist">${s.locs.map(l => `<div class="mrow"><div class="t"><b>${esc(l.name)}</b><br><small>${esc(l.firm || '')}</small></div><small>${l.devices} ${t('statsDevices')} · ${l.papers} ${t('statsPapersShort')}</small></div>`).join('')}</div>` : `<div class="lead">${t('statsEmpty')}</div>`}
        <div class="lead" style="font-size:12px">${t('statsNote')}</div>
        <button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
    } catch (e) { clearInterval(_statsTimer); toast(errText(e).replace(/<[^>]+>/g, '')); }
  };
  await draw();
  clearInterval(_statsTimer);
  _statsTimer = setInterval(() => { if (document.getElementById('infoOv').classList.contains('open') && document.querySelector('#infoSheet .stiles')) draw(); else clearInterval(_statsTimer); }, 15000);
}


// ---------- Super-Admin-Übersicht (nur für Dario) ----------
let _dashTimer = null, _dashVer = '';
fetch('sw.js').then(r => r.text()).then(x => { const m = x.match(/adr-scan-v\d+/); if (m) _dashVer = m[0]; }).catch(() => {});
function openDash() {
  closeOv('menuOv'); closeOv('infoOv');
  showView('dashView');
  document.getElementById('dashBody').innerHTML = '<div class="dload">Lade Übersicht …</div>';
  drawDash();
  clearInterval(_dashTimer);
  _dashTimer = setInterval(() => {
    if (document.getElementById('dashView').style.display === 'none') { clearInterval(_dashTimer); return; }
    if (document.visibilityState === 'visible') drawDash();
  }, 30000);
}
function closeDash() { clearInterval(_dashTimer); hideView(); }
const fmtAgo = iso => {
  if (!iso) return 'nie';
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  if (m < 2) return 'gerade eben'; if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60); if (h < 24) return `vor ${h} Std.`;
  return `vor ${Math.round(h / 24)} Tagen`;
};
const fmtDT = iso => new Date(iso).toLocaleString('de-CH', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
function firmLink(name) { return location.origin + location.pathname + '?zugang=' + (String(name).split(/\s+/)[0] || 'firma').toLowerCase().replace(/[^a-z0-9]/g, ''); }
async function drawDash() {
  try {
    const [a, b] = await Promise.all([sb.rpc('super_overview'), sb.rpc('super_stats')]);
    if (a.error) throw a.error; if (b.error) throw b.error;
    const o = a.data, s = b.data;
    const tile = (v, l, hi) => `<div class="stile${hi ? ' hi' : ''}"><b>${v}</b><span>${l}</span></div>`;
    const maxD = Math.max(1, ...s.days.map(d => d.devices)), maxP = Math.max(1, ...s.days.map(d => d.papers));
    const bars = (key, max, cls) => `<div class="sbars ${cls}">${s.days.map(d => `<i title="${d.day}: ${d[key]}" style="height:${Math.round(d[key] / max * 100)}%"></i>`).join('')}</div>`;
    const openF = o.open_firm;
    const loginCard = `<div class="dcard">
      <div class="dtitle">Zugang</div>
      <div class="dstate ${openF ? 'warn' : 'ok'}">${openF ? `🔓 Login ist <b>aus</b> – offen für <b>${esc(openF)}</b> (nur mit Firmen-Link)` : '🔒 Login ist <b>an</b> – Firmen nur mit Anmeldung'}</div>
      ${openF ? `<div class="dsub">Firmen-Link für Arbeiter:</div><code class="dcode">${esc(firmLink(openF))}</code>
        <div class="btn2"><button class="btn ghost" onclick="copyLink('${firmLink(openF)}')">Link kopieren</button><button class="btn ghost" onclick="dashQr('${firmLink(openF)}')">QR-Code</button></div>` : ''}
      <button class="btn ${openF ? 'pri' : 'ghost'}" onclick="dashToggleLogin(${openF ? 'null' : `'${firm() ? firm().id : ''}'`}, '${esc(openF || (firm() ? firm().name : '')).replace(/'/g, '')}')">${openF ? 'Login wieder einschalten' : `Ohne Login freigeben: ${esc(firm() ? firm().name : '')}`}</button>
      <div class="dsub">Normale Besucher (ohne Link) sehen die allgemeine Seite · ${o.public_devices30} Geräte in 30 Tagen</div>
    </div>`;
    const firmCards = o.firms.map(f => `<div class="dcard">
      <div class="dfirm"><div><b>${esc(f.name)}</b><small>zuletzt aktiv: ${fmtAgo(f.last_seen)}</small></div>
        <span class="dfbtns"><button class="btn ghost sm" onclick="dashArchive('${f.id}','${esc(f.name).replace(/'/g, '')}')">Archiv</button><button class="btn pri sm" onclick="dashView('${f.id}')">Ansehen</button></span></div>
      <div class="dgrid">
        <div><b>${f.products}</b><span>Produkte</span></div><div><b>${f.locations}</b><span>Standorte</span></div>
        <div><b>${f.admins}</b><span>Admins</span></div><div><b>${f.workers}</b><span>Arbeiter</span></div>
        <div><b>${f.devices30}</b><span>Geräte 30 T.</span></div><div><b>${f.papers30}</b><span>Papiere 30 T.</span></div>
        <div><b>${f.papers_db}</b><span>im Archiv</span></div><div><b>${f.invites}</b><span>Einladungen</span></div>
      </div></div>`).join('');
    const locs = s.locs.length ? s.locs.slice(0, 10).map(l => `<div class="drow"><span><b>${esc(l.name)}</b><small>${esc(l.firm || 'allgemeine Seite')}</small></span><span>${l.devices} Geräte · ${l.papers} Papiere</span></div>`).join('') : '<div class="dsub">Noch keine Daten.</div>';
    const recent = o.recent.length ? o.recent.map(r => `<div class="drow"><span><b>${esc(r.firm)}</b><small>${esc(r.location || '')} ${r.vehicle ? '· ' + esc(r.vehicle) : ''}</small></span><span>${fmtDT(r.created_at)} · ${Math.round(r.points)} Pkt. ${r.pdf_path ? `<button class="dpdf" onclick="openPdf('${r.pdf_path}')">PDF</button>` : ''}</span></div>`).join('') : '<div class="dsub">Noch keine Papiere im Archiv.</div>';
    document.getElementById('dashBody').innerHTML = `
      <div class="dhead"><div><h1>ADR Scan</h1><small>Super-Admin · Übersicht · ${new Date().toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })}</small></div>
        <button class="iconbtn" onclick="drawDash()" aria-label="Aktualisieren">↻</button></div>
      <div class="dtitle">Jetzt</div>
      <div class="stiles">${tile(s.online, 'jetzt online', true)}${tile(s.today, 'Geräte heute')}${tile(s.week, 'Geräte 7 T.')}${tile(s.month, 'Geräte 30 T.')}</div>
      <div class="stiles">${tile(s.p_today, 'Papiere heute')}${tile(s.p_week, 'Papiere 7 T.')}${tile(s.p_month, 'Papiere 30 T.')}${tile(s.total, 'Geräte total')}</div>
      <div class="dcard"><div class="dtitle">Geräte pro Tag (30 Tage)</div>${bars('devices', maxD, '')}
        <div class="dtitle">Papiere pro Tag (30 Tage)</div>${bars('papers', maxP, 'p')}</div>
      ${loginCard}
      <div class="dtitle">Firmen (${o.firms.length})</div>${firmCards}
      <button class="btn ghost" onclick="openFirms()">Firmen verwalten (Links, Import/Export, neue Firma)</button>
      <div class="dcard"><div class="dtitle">Aktivste Standorte (30 Tage)</div>${locs}</div>
      <div class="dcard"><div class="dtitle">Neueste Papiere</div>${recent}</div>
      <div class="dcard"><div class="dtitle">Konten & System</div>
        <div class="drow"><span>Registrierte Konten</span><b>${o.accounts}</b></div>
        <div class="drow"><span>Mitglieder in Firmen</span><b>${o.members}</b></div>
        <div class="drow"><span>Anonyme Arbeiter-Konten</span><b>${o.anon}</b></div>
        <div class="drow"><span>App-Version</span><b>${esc(_dashVer || '–')}</b></div>
        <div class="drow"><span>Datenbank</span><b style="color:var(--green)">verbunden</b></div>
      </div>
      <div class="dsub" style="text-align:center">Aktualisiert sich alle 30 Sekunden.</div>
      <button class="btn pri" onclick="closeDash()">Zur App</button>
      <button class="btn ghost" onclick="closeDash();doLogout()">Abmelden</button>`;
  } catch (e) {
    document.getElementById('dashBody').innerHTML = `<div class="dload">Übersicht konnte nicht geladen werden.<br><small>${esc(errText(e).replace(/<[^>]+>/g, ''))}</small></div>
      <button class="btn pri" onclick="drawDash()">Nochmals versuchen</button><button class="btn ghost" onclick="closeDash()">Zur App</button>`;
  }
}
async function dashArchive(fid, name) {
  try {
    const { data, error } = await sb.rpc('super_papers', { p_firm: fid, p_limit: 200 }); if (error) throw error;
    info(`<h2>Archiv · ${esc(name)}</h2><div class="lead">${data.length} Papiere${data.length >= 200 ? ' (neueste 200)' : ''}</div>` +
      (data.length ? `<div class="mlist">${data.map(p => `<div class="mrow"><div class="t"><b>${fmtDT(p.created_at)}</b> · ${esc(p.vehicle || '–')}<br><small>${esc(p.location || p.place || '')} · ${esc(p.by_name || 'ohne Login')} · ${Math.round(p.points || 0)} Pkt.</small></div>${p.pdf_path ? `<button onclick="openPdf('${p.pdf_path}')">PDF</button>` : '<small>kein PDF</small>'}</div>`).join('')}</div>` : '<div class="lead">Noch keine Papiere gespeichert.</div>') +
      `<button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}
async function dashView(fid) { await startSuperView(fid); closeDash(); }
function dashQr(link) {
  info(`<h2>Firmen-Link</h2><div class="lead">Arbeiter scannen diesen QR-Code einmal, dann bleibt ihr Handy bei dieser Firma.</div>
    <div class="qrbox">${qrSvg(link)}<code>${esc(link)}</code></div>
    <div class="btn2"><button class="btn pri" onclick="shareLink('${link}')">${t('share')}</button><button class="btn ghost" onclick="copyLink('${link}')">${t('copy')}</button></div>
    <button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
}
function dashToggleLogin(fid, name) {
  const on = fid === null;
  dialog(on ? 'Login wieder einschalten?' : 'Login ausschalten?',
    on ? `Arbeiter von ${name} brauchen dann wieder eine Anmeldung bzw. einen Einladungslink. Daten und Konten bleiben unverändert.`
       : `Wer den Firmen-Link von ${name} öffnet, sieht die Produkte und Standorte ohne Anmeldung. Daten und Konten bleiben unverändert.`,
    on ? 'Einschalten' : 'Ausschalten', async () => {
      const { error } = await sb.rpc('super_set_open', { p_firm: fid || null });
      if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
      toast(on ? 'Login ist an' : 'Login ist aus'); drawDash();
    });
}

boot();
