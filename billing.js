// ===================== TESTVERSION: Registrierung, Abos, simulierte Zahlung =====================
// Nur in test.adr-scan.ch. Es wird nie echtes Geld bewegt und es werden keine Kartendaten erfasst.
const PLANS = {
  free:       { name: 'Gratis',        price: 0,  unit: '',                 lines: ['10 Papiere pro Monat', '1 Standort', 'Alle Produkte & PDF'] },
  kmu:        { name: 'KMU',           price: 39, unit: 'pro Monat',        lines: ['Unbegrenzt Papiere', '1 Standort, bis 10 Benutzer', 'Archiv mit PDF', 'QR-Etiketten'] },
  standort:   { name: 'Pro Standort',  price: 59, unit: 'pro Standort/Monat', lines: ['Unbegrenzt Papiere & Benutzer', 'Mehrere Standorte', 'Admin, Archiv, Statistik', 'Eigene Produktliste'] },
  enterprise: { name: 'Enterprise',    price: null, unit: 'auf Anfrage',    lines: ['Alle Standorte pauschal', 'Einrichtung & Schulung', 'Support & Vertrag', 'Rechnung statt Karte'] },
};
const PLAN_LABEL = { trial: 'Test (30 Tage gratis)', free: 'Gratis', kmu: 'KMU', standort: 'Pro Standort', enterprise: 'Enterprise' };
const FREE_LIMIT = 10;
const chf = n => 'CHF ' + Number(n).toLocaleString('de-CH', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const daysLeft = iso => iso ? Math.max(0, Math.ceil((new Date(iso) - Date.now()) / 864e5)) : 0;
const fInfo = () => (MODE === 'firm' && CTX && CTX.member && CTX.member.firm) || null;

// ---------- TEST-Kennzeichnung ----------
(function () {
  const h1 = document.getElementById('appTitle');
  if (h1 && !document.querySelector('.testtag')) h1.insertAdjacentHTML('afterend', '<span class="testtag">TEST</span>');
  const ab = document.querySelector('#authOv .authbox h1');
  if (ab) ab.insertAdjacentHTML('afterend', '<div class="testnote">TEST-VERSION · keine echten Daten · keine echten Zahlungen</div>');
})();

// ---------- Registrierung ----------
const _showAuthOrig = showAuth;
showAuth = function (view, msg, isErr, info) {
  if (view === 'nofirm') { showRegisterFirm(); return; }
  _showAuthOrig(view, msg, isErr, info);
  if (view === 'start' || view === 'register') {
    document.getElementById('authBody').insertAdjacentHTML('afterbegin',
      `<button class="btn pri" style="margin:4px 0 14px" onclick="showSignup()">Neue Firma registrieren – 30 Tage gratis</button><div class="orline">oder anmelden</div>`);
  }
};
function showSignup(msg, isErr) {
  const p = gstore.get('pendingFirm', {}) || {};
  document.getElementById('authBody').innerHTML = `<p>Firma registrieren. Du wirst Admin und kannst danach Mitarbeiter einladen. <b>30 Tage alles gratis.</b></p>
    ${field('sfName', 'Firmenname', 'text', 'z.B. Muster Bau AG', p.name)}
    <span class="lbl">Adresse (erscheint als Absender)</span><div class="inp sm"><textarea id="sfAddr" rows="2" style="flex:1;border:0;background:transparent;font:inherit;font-size:16px;padding:12px 0">${esc(p.addr || '')}</textarea></div>
    ${field('sfMe', 'Dein Name', 'text', '', p.me)}
    ${field('aEmail', t('email'), 'email')}
    ${field('aPw', t('password') + ' (mind. 6 Zeichen)', 'password')}
    <button class="btn pri" onclick="doSignup()">Registrieren & starten</button>
    ${authMsg(msg, isErr)}
    <button class="tlink" onclick="showAuth('start')">Ich habe schon ein Konto</button>`;
  document.getElementById('authOv').classList.add('open');
}
async function doSignup() {
  const pf = { name: sfName.value.trim(), addr: sfAddr.value.trim(), me: sfMe.value.trim() };
  const email = aEmail.value.trim(), password = aPw.value;
  if (!pf.name) { sfName.focus(); return; }
  if (!email || password.length < 6) { showSignup('E-Mail und Passwort (mind. 6 Zeichen) angeben.', true); return; }
  gstore.set('pendingFirm', pf);
  try {
    await signOutAnon();
    const r = await sb.auth.signUp({ email, password, options: { emailRedirectTo: APP_URL } });
    if (r.error) throw r.error;
    if (!r.data.session) { showSignup('Fast fertig: Bitte bestätige deine E-Mail-Adresse über den Link im Mail. Danach wird deine Firma automatisch erstellt.'); return; }
    await finishRegister();
  } catch (e) { showSignup(errText(e), true); }
}
async function finishRegister() {
  const pf = gstore.get('pendingFirm', null); if (!pf || !pf.name) { showRegisterFirm(); return; }
  try {
    const { error } = await sb.rpc('register_firm', { p_name: pf.name, p_address: pf.addr || '', p_display: pf.me || '' });
    if (error) throw error;
    gstore.set('pendingFirm', null);
    await startFirm();
    setTimeout(openWelcome, 400);
  } catch (e) { showRegisterFirm(errText(e), true); }
}
function showRegisterFirm(msg, isErr) {
  if (gstore.get('pendingFirm', null) && !msg) { finishRegister(); return; }
  document.getElementById('authBody').innerHTML = `<p>Du bist angemeldet, gehörst aber noch zu keiner Firma. Registriere deine Firma (30 Tage gratis) oder öffne den Einladungslink deiner Firma.</p>
    ${field('sfName', 'Firmenname', 'text')}
    <span class="lbl">Adresse</span><div class="inp sm"><textarea id="sfAddr" rows="2" style="flex:1;border:0;background:transparent;font:inherit;font-size:16px;padding:12px 0"></textarea></div>
    ${field('sfMe', 'Dein Name', 'text')}
    <button class="btn pri" onclick="gstore.set('pendingFirm',{name:sfName.value.trim(),addr:sfAddr.value.trim(),me:sfMe.value.trim()});finishRegister()">Firma erstellen</button>
    ${authMsg(msg, isErr)}
    <button class="btn ghost" onclick="doLogout(true)">${t('logout')}</button>`;
  document.getElementById('authOv').classList.add('open');
}
function openWelcome() {
  const f = fInfo(); if (!f) return;
  info(`<h2>Willkommen, ${esc(f.name)}!</h2><div class="lead">Dein Test läuft <b>30 Tage</b>, alles ist freigeschaltet. So startest du:</div>
    <div class="steps"><div><b>1</b> Produktliste hochladen (Excel) – oder mit der allgemeinen Liste beginnen</div>
    <div><b>2</b> Standorte erfassen (Absender-Adressen)</div><div><b>3</b> Mitarbeiter mit Link oder QR-Code einladen</div><div><b>4</b> Scannen, Menge eingeben, PDF – fertig</div></div>
    <button class="btn pri" onclick="useGeneralList()">Allgemeine Produktliste übernehmen (94 Produkte)</button>
    <button class="btn ghost" onclick="closeOv('infoOv');openMenu()">Zu den Einstellungen</button>`);
}
async function useGeneralList() {
  try {
    const { error } = await sb.rpc('replace_products', { p_rows: DEMO_PRODUCTS }); if (error) throw error;
    closeOv('infoOv'); toast(t('imported', { x: DEMO_PRODUCTS.length })); startFirm();
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); }
}

// ---------- Abo im Menü ----------
const _renderAccountB = renderAccount;
renderAccount = function () {
  _renderAccountB();
  const f = fInfo(); if (!f || isView()) return;
  let status = '';
  if (f.plan === 'trial') status = `Test – noch <b>${daysLeft(f.trial_until)} Tage</b> gratis`;
  else if (f.plan === 'free') status = `Gratis – <b>${f.papers_month || 0}/${FREE_LIMIT}</b> Papiere diesen Monat`;
  else status = `<b>${PLAN_LABEL[f.plan]}</b>${f.plan !== 'enterprise' ? ` · bezahlt bis ${new Date(f.paid_until).toLocaleDateString('de-CH')}` : ''}`;
  const btn = isAdmin() ? `<button class="rowbtn" onclick="openPlans()">${ic('check')}<span class="t">${f.plan === 'trial' || f.plan === 'free' ? 'Abo abschliessen' : 'Abo ändern'}<small>Preise ansehen</small></span></button>` : '';
  document.getElementById('adminBox').insertAdjacentHTML('afterbegin', `<div class="mcard"><div class="mhd">Abo</div><div class="planstate">${status}</div>${btn}</div>`);
};

// ---------- Preise & Test-Zahlung ----------
let PERIOD = 'month';
function openPlans() {
  closeOv('menuOv');
  const f = fInfo(); const locs = Math.max(1, (f && f.locations) || 1);
  const price = (k) => k === 'standort' ? PLANS[k].price * locs : PLANS[k].price;
  const per = PERIOD === 'year' ? 10 : 1;
  const card = (k) => {
    const p = PLANS[k], cur = f && f.plan === k;
    const pr = p.price === null ? 'auf Anfrage' : p.price === 0 ? 'CHF 0' : chf(price(k) * per);
    const sub = p.price ? (PERIOD === 'year' ? 'pro Jahr (2 Monate gratis)' : 'pro Monat') + (k === 'standort' ? ` · ${locs} Standort${locs > 1 ? 'e' : ''} × CHF 59` : '') : (p.price === null ? 'pauschal, mit Vertrag' : 'für immer');
    const action = cur ? `<button class="btn ghost" disabled>Aktueller Plan</button>`
      : k === 'free' ? '' : k === 'enterprise' ? `<button class="btn ghost" onclick="enterpriseRequest()">Anfrage senden</button>`
      : `<button class="btn pri" onclick="openCheckout('${k}')">Wählen</button>`;
    return `<div class="plan ${k === 'standort' ? 'hl' : ''}"><div class="pn">${p.name}${k === 'standort' ? ' <span>beliebt</span>' : ''}</div><div class="pp">${pr}</div><div class="ps">${sub}</div>
      <ul>${p.lines.map(l => `<li>${l}</li>`).join('')}</ul>${action}</div>`;
  };
  info(`<h2>Preise</h2><div class="testnote">TEST – es wird nichts belastet</div>
    <div class="ptoggle"><button class="${PERIOD === 'month' ? 'on' : ''}" onclick="PERIOD='month';openPlans()">Monatlich</button><button class="${PERIOD === 'year' ? 'on' : ''}" onclick="PERIOD='year';openPlans()">Jährlich – 2 Monate gratis</button></div>
    <div class="plans">${['free', 'kmu', 'standort', 'enterprise'].map(card).join('')}</div>
    ${f && ['kmu', 'standort'].includes(f.plan) && isAdmin() ? `<button class="tlink" onclick="cancelPlan()">Abo kündigen (zurück zu Gratis)</button>` : ''}
    <button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
}
function openCheckout(plan) {
  const f = fInfo(); const locs = Math.max(1, (f && f.locations) || 1);
  const seats = plan === 'standort' ? locs : 1;
  const per = PERIOD === 'year' ? 10 : 1;
  const net = PLANS[plan].price * seats * per, vat = Math.round(net * 0.081 * 100) / 100;
  info(`<h2>Zahlung</h2><div class="testbig">TEST-ZAHLUNG<br><small>Es wird kein Geld abgebucht und keine Karte benötigt.</small></div>
    <div class="mcard"><div class="drow"><span>Plan</span><b>${PLANS[plan].name}</b></div>
    <div class="drow"><span>Zeitraum</span><b>${PERIOD === 'year' ? '12 Monate (2 gratis)' : '1 Monat'}</b></div>
    ${plan === 'standort' ? `<div class="drow"><span>Standorte</span><b>${seats} × CHF 59</b></div>` : ''}
    <div class="drow"><span>Betrag</span><b>${chf(net)}</b></div><div class="drow"><span>MwSt. 8.1 %</span><b>${chf(vat)}</b></div>
    <div class="drow"><span><b>Total</b></span><b>${chf(net + vat)}</b></div></div>
    <div class="paybox">💳 Zahlungsmittel: <b>Test-Zahlung</b><br><small>In der echten Version erscheint hier die Bezahlung (z. B. Karte oder TWINT über einen Zahlungsanbieter). Grosskunden erhalten eine Rechnung.</small></div>
    <button class="btn pri" id="payBtn" onclick="doTestPay('${plan}', ${seats})">Test-Zahlung ausführen · ${chf(net + vat)}</button>
    <button class="btn ghost" onclick="openPlans()">Zurück</button>`);
}
async function doTestPay(plan, seats) {
  const b = document.getElementById('payBtn'); b.disabled = true; b.textContent = 'Zahlung wird simuliert …';
  await new Promise(r => setTimeout(r, 1200));
  try {
    const { data, error } = await sb.rpc('subscribe_test', { p_plan: plan, p_period: PERIOD, p_seats: seats }); if (error) throw error;
    CTX = data; gstore.set('ctx', CTX);
    info(`<div class="paydone">✓</div><h2 style="text-align:center">Zahlung erfolgreich (TEST)</h2>
      <div class="lead" style="text-align:center">Dein Plan <b>${PLANS[plan].name}</b> ist aktiv bis ${new Date(CTX.member.firm.paid_until).toLocaleDateString('de-CH')}.<br>Eine Quittung würde jetzt per E-Mail kommen.</div>
      <button class="btn pri" onclick="closeOv('infoOv')">Weiter</button>`);
  } catch (e) { toast(errText(e).replace(/<[^>]+>/g, '')); openCheckout(plan); }
}
function enterpriseRequest() {
  info(`<h2>Enterprise anfragen</h2><div class="lead">In der echten Version geht diese Anfrage an dich (Dario). Danach: Gespräch, Offerte, Vertrag und Rechnung.</div>
    <div class="testnote">TEST – Anfrage wird nicht verschickt</div><button class="btn pri" onclick="closeOv('infoOv');toast('Anfrage gesendet (TEST)')">Anfrage senden</button>
    <button class="btn ghost" onclick="openPlans()">Zurück</button>`);
}
function cancelPlan() {
  dialog('Abo kündigen?', 'Die Firma fällt auf den Gratis-Plan zurück (10 Papiere pro Monat). TEST – es wird nichts erstattet.', 'Kündigen', async () => {
    const { data, error } = await sb.rpc('cancel_plan'); if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
    CTX = data; gstore.set('ctx', CTX); toast('Gekündigt (TEST)');
  });
}

// ---------- Gratis-Limit ----------
const _showPaperB = showPaper;
showPaper = function () {
  const f = fInfo();
  if (f && !isView() && f.plan === 'free' && (f.papers_month || 0) >= FREE_LIMIT) {
    info(`<h2>Gratis-Limit erreicht</h2><div class="lead">Im Gratis-Plan sind ${FREE_LIMIT} Papiere pro Monat enthalten. Für unbegrenzt viele Papiere ein Abo wählen.</div>
      ${isAdmin() ? `<button class="btn pri" onclick="openPlans()">Preise ansehen</button>` : '<div class="lead">Bitte den Firmen-Admin fragen.</div>'}
      <button class="btn ghost" onclick="closeOv('infoOv')">${t('close')}</button>`);
    return;
  }
  _showPaperB();
};
const _onPaperPrintedB = window.onPaperPrinted;
window.onPaperPrinted = (b) => { const f = fInfo(); const before = _paperTracked; _onPaperPrintedB(b); if (f && !before && _paperTracked) f.papers_month = (f.papers_month || 0) + 1; };

// Hinweis kurz vor Ende des Tests
const _startFirmB = startFirm;
startFirm = async function () {
  await _startFirmB();
  const f = fInfo();
  if (f && f.plan === 'trial' && daysLeft(f.trial_until) <= 7) toast(`Test endet in ${daysLeft(f.trial_until)} Tagen`);
};

// ---------- Super-Admin: Abos & Umsatz ----------
const _drawDashB = drawDash;
drawDash = async function () {
  await _drawDashB();
  try {
    const { data: o } = await sb.rpc('super_overview'); if (!o || !o.firms) return;
    const box = document.getElementById('dashBody'); if (!box || box.querySelector('.billcard')) return;
    const plans = Object.entries(o.plans || {}).map(([k, n]) => `<div><b>${n}</b><span>${PLAN_LABEL[k] || k}</span></div>`).join('');
    const rows = o.firms.map(f => `<div class="drow"><span><b>${esc(f.name)}</b><small>${PLAN_LABEL[f.plan] || f.plan}${f.plan === 'trial' ? ' · noch ' + daysLeft(f.trial_until) + ' T.' : f.paid_until ? ' · bis ' + new Date(f.paid_until).toLocaleDateString('de-CH') : ''} · bezahlt total ${chf(f.paid_total || 0)}</small></span>
      <select onchange="superPlan('${f.id}', this.value)"><option value="">Plan setzen…</option><option value="trial">Test +30 T.</option><option value="kmu">KMU 30 T.</option><option value="standort">Pro Standort 30 T.</option><option value="enterprise">Enterprise</option><option value="free">Gratis</option></select></div>`).join('');
    box.querySelector('.dhead').insertAdjacentHTML('afterend', `<div class="dcard billcard"><div class="dtitle">Abos & Umsatz (TEST)</div>
      <div class="stiles"><div class="stile hi"><b>${chf(o.mrr || 0)}</b><span>pro Monat (MRR)</span></div><div class="stile"><b>${chf(o.payments_total || 0)}</b><span>Test-Zahlungen total</span></div></div>
      <div class="dgrid">${plans}</div>${rows}</div>`);
  } catch (e) {}
};
async function superPlan(fid, plan) {
  if (!plan) return;
  const { error } = await sb.rpc('super_set_plan', { p_firm: fid, p_plan: plan, p_days: 30 });
  if (error) { toast(errText(error).replace(/<[^>]+>/g, '')); return; }
  toast('Plan gesetzt'); drawDash();
}

// Beim ersten Besuch direkt Registrierung/Anmeldung zeigen
setTimeout(() => { try { if (MODE === 'demo' && !sessionStorage.getItem('authShown')) { sessionStorage.setItem('authShown', '1'); showAuth('start'); } } catch (e) {} }, 1500);
