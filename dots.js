// ===================== ⋮-Menü oben rechts (klappt als kleines Fenster auf) =====================
function dmItem(fn, icon, label, sub, cls) {
  return `<button class="dmi${cls ? ' ' + cls : ''}" role="menuitem" onclick="closeDots();${fn}">${ic(icon)}<span>${label}${sub ? `<small>${sub}</small>` : ''}</span></button>`;
}
function dotsAccount() {
  let name = t('demoBanner'), sub = '', initials = 'A';
  if (MODE === 'own') { name = t('ownT'); sub = t('dmThisPhone'); }
  else if (MODE === 'firm' && firm()) {
    name = firm().name;
    if (isOpen()) sub = t('openMode');
    else if (isView()) sub = t('superAdmin') + ' · ' + t('viewOnly');
    else if (CTX.member) sub = [CTX.member.display_name, t(CTX.member.role === 'admin' ? 'roleAdmin' : 'roleWorker')].filter(Boolean).join(' · ');
  } else if (isSuper()) sub = t('superAdmin');
  initials = String(name).trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || 'A';
  const l = typeof curLoc === 'function' ? curLoc() : null;
  return `<div class="dmacct"><div class="dmav">${esc(initials)}</div><div><b>${esc(name)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}${l ? `<small>📍 ${esc(l.name)}</small>` : ''}</div></div>`;
}
function dotsLoggedIn() {
  if (MODE === 'firm') return !isOpen();
  return isSuper();
}
function openDots(ev) {
  const m = document.getElementById('dotMenu');
  if (m.classList.contains('open')) { closeDots(); return; }
  let h = dotsAccount() + '<div class="dmsep"></div>';
  h += dmItem('openMenu()', 'gear', t('settings'));
  if (MODE === 'firm' && !isView()) h += dmItem('openArchive()', 'doc', t('dmArchive'));
  if (MODE === 'firm' && typeof LOCS !== 'undefined' && LOCS.length) { const l = curLoc(); h += dmItem('openLocPicker()', 'pin', t('locChange'), l ? esc(l.name) : ''); }
  if (isAdmin() && MODE === 'firm') h += dmItem("openMenu();setTimeout(()=>{const a=document.getElementById('adminBox');a&&a.scrollIntoView({behavior:'smooth',block:'start'})},250)", 'users', t('dmFirmAdmin'));
  h += '<div class="dmsep"></div>';
  h += dmItem('showLabels()', 'qr', t('printLabels'));
  h += dmItem("location.href='/produkte/'", 'search', t('dmGuide'));
  h += dmItem('shareApp()', 'share', t('dmShare'));
  if (isSuper()) h += '<div class="dmsep"></div>' + dmItem('openDash()', 'chart', t('dmDash'), t('superAdmin'));
  h += '<div class="dmsep"></div>';
  h += dotsLoggedIn() ? dmItem('doLogout()', 'logout', t('logout'), '', 'danger') : dmItem("showAuth('start')", 'user', t('loginBtn'));
  h += `<div class="dmfoot">ADR Scan · ${esc((typeof _dashVer !== 'undefined' && _dashVer) ? _dashVer.replace('adr-scan-', '') : '')}</div>`;
  m.innerHTML = h;
  const r = document.getElementById('dotBtn').getBoundingClientRect();
  m.style.top = Math.round(r.bottom + 8) + 'px'; m.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + 'px';
  document.getElementById('dotBack').classList.add('open');
  m.classList.add('open');
  document.getElementById('dotBtn').setAttribute('aria-expanded', 'true');
  const first = m.querySelector('.dmi'); if (first) setTimeout(() => first.focus({ preventScroll: true }), 30);
}
function closeDots() {
  const m = document.getElementById('dotMenu'); if (!m) return;
  m.classList.remove('open'); document.getElementById('dotBack').classList.remove('open');
  document.getElementById('dotBtn').setAttribute('aria-expanded', 'false');
}
async function shareApp() {
  const url = 'https://adr-scan.ch/?src=teilen';
  try { await navigator.share({ title: 'ADR Scan', text: t('dmShareText'), url }); }
  catch (e) { if (e && e.name === 'AbortError') return; try { await navigator.clipboard.writeText(url); toast(t('copied')); } catch (e2) { prompt('', url); } }
}
document.addEventListener('keydown', e => {
  const m = document.getElementById('dotMenu'); if (!m || !m.classList.contains('open')) return;
  if (e.key === 'Escape') { closeDots(); document.getElementById('dotBtn').focus(); }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const it = [...m.querySelectorAll('.dmi')], i = it.indexOf(document.activeElement);
    it[(i + (e.key === 'ArrowDown' ? 1 : -1) + it.length) % it.length].focus();
  }
});
window.addEventListener('resize', closeDots);
