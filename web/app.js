'use strict';
/* MyPC - Handy-Oberflaeche fuer den eigenen PC */

const state = { info: null, apps: [], statusTimer: null, term: null, filesPath: '', filesBody: null,
  desktop: null, clip: null, files: null, sel: null, query: null, ticks: 0, wallLoaded: false };
const $ = (s) => document.querySelector(s);
// Laeuft in der iOS-App (WKWebView)? Dann uebernimmt die App Boot-Animation und Downloads.
const NATIVE = /MyPCApp/.test(navigator.userAgent);
function toNative(msg) { try { window.webkit.messageHandlers.mypc.postMessage(msg); } catch { /* im Browser */ } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- Helfer ---------- */

// Baut DOM-Knoten. Texte gehen immer ueber textContent (kein XSS); "html" nur fuer feste Icons.
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    el.append(kid.nodeType ? kid : String(kid));
  }
  return el;
}

const P = {
  files: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>',
  tasks: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
  power: '<path d="M12 3v9"/><path d="M6.3 6.3a8 8 0 1 0 11.4 0"/>',
  apps: '<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="4" width="6" height="6" rx="1.5"/><rect x="4" y="14" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/>',
  actions: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  settings: '<path d="M4 6h10M4 12h4M12 12h8M4 18h12"/><circle cx="17" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="19" cy="18" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5M5 20h14"/>',
  folderplus: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M12 10v6M9 13h6"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  drive: '<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M5 13 7.5 5h9L19 13M7 16.5h.01"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  pin: '<path d="M12 17v5M8 3h8l-1 6 3 4H6l3-4z"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>',
  backspace: '<path d="M21 5H9l-6 7 6 7h12z"/><path d="m12 9 6 6M18 9l-6 6"/>',
  check: '<path d="m5 12 5 5 9-10"/>',
  hand: '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12M11 11V4.5a1.5 1.5 0 0 1 3 0V12M14 11.5V6a1.5 1.5 0 0 1 3 0v7.5a6.5 6.5 0 0 1-6.5 6.5h-.6a6 6 0 0 1-4.6-2.2L3.6 15a1.5 1.5 0 0 1 2.3-1.9L8 15"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  command: '<path d="M9 6a3 3 0 1 0-3 3h12a3 3 0 1 0-3-3v12a3 3 0 1 0 3-3H6a3 3 0 1 0 3 3z"/>',
  gauge: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="m12 18 4-6"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  open: '<path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>',
  expand: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  fullscreen: '<path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  paste: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M16 5h2a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h2"/>',
};
const svg = (n) => `<svg viewBox="0 0 24 24">${P[n] || ''}</svg>`;

function fmtBytes(n) {
  if (n == null) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return n.toLocaleString('de-DE', { maximumFractionDigits: i && n < 10 ? 1 : 0 }) + ' ' + u[i];
}
const fmtDate = (t) => (t ? new Date(t * 1000).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '');
function fmtUptime(s) {
  if (s == null) return '';
  const d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return 'An seit ' + (d ? d + ' T ' : '') + hh + ' Std ' + m + ' Min';
}
function hueOf(name) { let x = 0; for (const c of name) x = (x * 31 + c.codePointAt(0)) % 360; return x; }
function letterIcon(name, cls) {
  const el = h('span', { class: cls + ' letter' }, (name.trim()[0] || '?').toUpperCase());
  el.style.setProperty('--h', hueOf(name));
  return el;
}
const empty = (t) => h('div', { class: 'empty' }, t);

let toastTimer;
function toast(msg, err = false, ms = 2400) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast show' + (err ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, ms);
}
function hideToast() { $('#toast').className = 'toast'; }

/* ---------- Server ---------- */

class ApiErr extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function api(path, body) {
  const opt = { method: body === undefined ? 'GET' : 'POST', headers: { 'X-MyPC': '1' }, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  let res;
  try { res = await fetch('/api/' + path, opt); } catch { throw new ApiErr(0, 'PC nicht erreichbar'); }
  let data = {};
  try { data = await res.json(); } catch { /* leer */ }
  if (!res.ok) {
    // Waehrend des Bootens entscheidet boot() selbst, sonst: Sitzung abgelaufen
    if (res.status === 401 && !state.booting && path !== 'login' && path !== 'settings/pin') showLock('Bitte neu anmelden');
    throw new ApiErr(res.status, data.error || 'Fehler ' + res.status);
  }
  return data;
}

// Fehler aus Klick-Handlern als Meldung zeigen
const safe = (fn) => async (...a) => {
  try { return await fn(...a); } catch (e) {
    if (e && e.status === 401) return;
    if (e && e.status === 0) return showOffline(e.message);
    toast((e && e.message) || String(e), true);
  }
};

/* ---------- Sheets & Formulare ---------- */

let sheetSeq = 0;
function sheet({ title, text, content, buttons = [], cancel = 'Abbrechen' }) {
  return new Promise((resolve) => {
    const root = $('#sheet');
    const mine = ++sheetSeq;
    const close = (val) => {
      root.classList.remove('in');
      // nur aufraeumen, wenn inzwischen kein neues Menue geoeffnet wurde (z. B. Rueckfrage nach "Loeschen")
      setTimeout(() => { if (sheetSeq === mine) { root.classList.add('hidden'); root.replaceChildren(); } }, 220);
      resolve(val);
    };
    const panel = h('div', { class: 'sheet-panel' },
      title ? h('div', { class: 'sheet-title' }, title) : null,
      text ? h('div', { class: 'sheet-text' }, text) : null,
      content || null,
      buttons.map((b) => h('button', { class: 'sheet-btn ' + (b.kind || ''), onclick: () => { if (b.action) b.action(); close(b.value); } }, b.label)),
      h('button', { class: 'sheet-btn cancel', onclick: () => close(null) }, cancel));
    const openedAt = Date.now();  // Nachklick vom Oeffnen nicht als Schliessen werten
    root.replaceChildren(h('div', { class: 'sheet-backdrop', onclick: () => { if (Date.now() - openedAt > 400) close(null); } }), panel);
    root.classList.remove('hidden');
    void root.offsetWidth;
    root.classList.add('in');
  });
}

const confirmSheet = (title, text, label, danger) =>
  sheet({ title, text, buttons: [{ label, value: true, kind: danger ? 'danger' : 'primary' }] });

async function form(title, fields, submit = 'Speichern') {
  const inputs = fields.map((f) => h('input', {
    class: 'input', placeholder: f.label, type: f.type || 'text', inputmode: f.inputmode,
    autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: 'false',
  }));
  inputs.forEach((el, i) => { el.value = fields[i].value || ''; });
  const ok = await sheet({ title, content: h('div', { class: 'form' }, inputs), buttons: [{ label: submit, value: true, kind: 'primary' }] });
  if (!ok) return null;
  return Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value]));
}

/* ---------- Bildschirme ---------- */

const SCREENS = ['boot', 'lock', 'offline', 'home'];
function show(id) {
  for (const s of SCREENS) $('#' + s).classList.toggle('hidden', s !== id);
  if (NATIVE && id !== 'boot') toNative('ready');
  if (id !== 'home') { stopStatus(); closeView(true); }
}

function bootStep(text, pct) { $('#boot-text').textContent = text; $('#boot-bar').style.width = pct + '%'; }

async function boot() {
  show('boot');
  bootStep('Starte …', 0);
  await sleep(40);
  bootStep('Verbinde mit PC …', 30);
  const minimum = sleep(NATIVE ? 0 : 1200);
  state.booting = true;
  try {
    // allSettled: erst weiter, wenn beide Antworten da sind (sonst Wettlauf beim 401)
    const res = await Promise.allSettled([api('info'), api('apps')]);
    state.booting = false;
    const bad = res.find((r) => r.status === 'rejected');
    if (bad) throw bad.reason;
    const [info, apps] = res.map((r) => r.value);
    state.info = info;
    state.apps = apps.apps;
    $('#boot-name').textContent = info.name;
    bootStep('System startet …', 75);
    await minimum;
    bootStep('Bereit', 100);
    await sleep(NATIVE ? 0 : 350);
    openHome();
  } catch (e) {
    await minimum;
    if (e.status === 401) showLock();
    else showOffline(e.message);
  }
}

/* Sperrbildschirm */
let pin = '';
function showLock(msg) {
  show('lock');
  pin = '';
  renderDots();
  $('#lock-msg').textContent = msg || 'PIN eingeben';
}
function renderDots() {
  $('#pin-dots').replaceChildren(...Array.from({ length: Math.max(6, pin.length) }, (_, i) => h('span', { class: 'dot' + (i < pin.length ? ' on' : '') })));
}
function buildKeypad() {
  for (const k of ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'ok']) {
    const b = h('button', { class: 'key' + (k.length > 1 ? ' fn' : ''), 'aria-label': k, onclick: () => keyPress(k) });
    if (k === 'del') b.innerHTML = svg('backspace');
    else if (k === 'ok') b.innerHTML = svg('check');
    else b.textContent = k;
    $('#keypad').append(b);
  }
}
function keyPress(k) {
  if (k === 'ok') return submitPin();
  if (k === 'del') pin = pin.slice(0, -1);
  else if (pin.length < 12) pin += k;
  renderDots();
}
async function submitPin() {
  if (pin.length < 4) return shake();
  try {
    await api('login', { pin });
    pin = '';
    boot();
  } catch (e) {
    pin = '';
    renderDots();
    $('#lock-msg').textContent = e.message;
    shake();
  }
}
function shake() {
  const d = $('#pin-dots');
  d.classList.remove('shake');
  void d.offsetWidth;
  d.classList.add('shake');
}

function showOffline(msg) { show('offline'); $('#offline-msg').textContent = msg || ''; }

/* ---------- Startbildschirm ---------- */

const SYS = {
  files: { sysIcon: 'explorer', label: 'Dateien', icon: 'files', color: 'c-blue', open: () => viewFiles('') },
  terminal: { sysIcon: 'terminal', label: 'Terminal', icon: 'terminal', color: 'c-dark', open: () => viewTerminal() },
  apps: { sysIcon: 'apps', label: 'Alle Apps', icon: 'apps', color: 'c-violet', open: () => viewApps() },
  power: { sysIcon: 'power', label: 'Energie', icon: 'power', color: 'c-red', open: () => viewPower() },
  tasks: { sysIcon: 'taskmgr', label: 'Task-Manager', icon: 'tasks', color: 'c-green', open: () => viewTasks() },
  actions: { sysIcon: 'actions', label: 'Aktionen', icon: 'actions', color: 'c-orange', open: () => viewActions() },
  screen: { sysIcon: 'screen', label: 'Bildschirm', icon: 'screen', color: 'c-cyan', open: () => viewScreen() },
  settings: { sysIcon: 'settings', label: 'Einstellungen', icon: 'settings', color: 'c-gray', open: () => viewSettings() },
};

/* ---------- Echte Windows-Icons und Desktop ---------- */

const sysSrc = (k) => `/api/icon?s=144&sys=${k}`;
const pathSrc = (p) => `/api/icon?s=144&path=${encodeURIComponent(p)}`;
const appSrc = (id) => `/api/icon?s=144&app=${encodeURIComponent(id)}`;
const extOf = (name) => { const m = /\.[^.\\/]+$/.exec(name || ''); return m ? m[0].toLowerCase() : ''; };

// Icon direkt vom PC (wie im Explorer); faellt bei Fehler auf ein MyPC-Symbol zurueck
function iconImg(src, fallback) {
  if (!state.info.icons || !src) return fallback();
  const img = h('img', { class: 'wi', alt: '', src, draggable: 'false', loading: 'lazy' });
  img.addEventListener('error', () => img.replaceWith(fallback()), { once: true });
  return img;
}

const TYPE_GROUPS = [
  ['ft-img', 'file', ['.png', '.jpg', '.jpeg', '.gif', '.heic', '.webp', '.bmp', '.svg']],
  ['ft-exe', 'screen', ['.exe', '.lnk', '.url', '.msi', '.bat', '.cmd', '.ps1', '.appref-ms']],
  ['ft-doc', 'file', ['.doc', '.docx', '.pdf', '.txt', '.md', '.rtf', '.odt']],
  ['ft-sheet', 'file', ['.xls', '.xlsx', '.csv', '.ods']],
  ['ft-zip', 'file', ['.zip', '.7z', '.rar', '.tar', '.gz']],
  ['ft-media', 'file', ['.mp3', '.wav', '.mp4', '.mov', '.mkv', '.avi', '.m4a']],
];
function typeIcon(it) {
  if (it.dir) return h('span', { class: 'ft ft-folder', html: svg('folder') });
  const ext = it.ext || extOf(it.name);
  const g = TYPE_GROUPS.find(([, , list]) => list.includes(ext));
  return h('span', { class: 'ft ' + (g ? g[0] : 'ft-file'), html: svg(g ? g[1] : 'file') });
}
const sysFallback = (sy) => () => h('span', { class: 'tile-icon ' + sy.color, html: svg(sy.icon) });

// Tippen = Aktion, lange druecken = Menue (wie Rechtsklick)
function pressable(el, onTap, onLong) {
  let timer = null, fired = false;
  const cancel = () => { if (timer) clearTimeout(timer); timer = null; };
  el.addEventListener('touchstart', () => {
    fired = false;
    timer = setTimeout(() => { fired = true; timer = null; onLong(); }, 550);
  }, { passive: true });
  ['touchmove', 'touchcancel'].forEach((ev) => el.addEventListener(ev, cancel));
  // nach langem Druecken keinen Klick mehr ausloesen (der wuerde das gerade geoeffnete Menue treffen)
  el.addEventListener('touchend', (e) => { if (fired) e.preventDefault(); cancel(); });
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!timer && !fired) onLong(); });
  el.addEventListener('click', () => { if (fired) { fired = false; return; } onTap(); });
}

function dkTile(label, icon, onTap, onLong) {
  const el = h('button', { class: 'dk' }, h('span', { class: 'dk-ic' }, icon), h('span', { class: 'dk-label' }, label));
  if (onLong) pressable(el, onTap, onLong);
  else el.addEventListener('click', onTap);
  return el;
}

function sysTile(key) {
  const sy = SYS[key];
  return dkTile(sy.label, iconImg(sy.sysIcon && sysSrc(sy.sysIcon), sysFallback(sy)), sy.open);
}

function dockBtn(key) {
  const sy = SYS[key];
  return h('button', { class: 'tb', 'aria-label': sy.label, onclick: sy.open }, iconImg(sy.sysIcon && sysSrc(sy.sysIcon), sysFallback(sy)));
}

const launchApp = safe(async (app) => { await api('apps/launch', { id: app.id }); toast('Gestartet: ' + app.name); });

const appMenu = safe(async (app) => {
  const v = await sheet({ title: app.name, buttons: [{ label: 'Starten', value: 'start' }, { label: 'Vom Startbildschirm entfernen', value: 'rm', kind: 'danger' }] });
  if (v === 'start') launchApp(app);
  if (v === 'rm') {
    await api('apps/remove', { id: app.id });
    state.apps = state.apps.filter((a) => a.id !== app.id);
    renderHome();
  }
});

function appTile(app) {
  return dkTile(app.name, iconImg(app.path ? appSrc(app.id) : null, () => letterIcon(app.name, 'tile-icon')),
    () => launchApp(app), () => appMenu(app));
}

const trashMenu = safe(async () => {
  const t = (state.desktop && state.desktop.trash) || { count: 0, size: 0 };
  const v = await sheet({
    title: 'Papierkorb',
    text: t.count ? `${t.count} ${t.count === 1 ? 'Element' : 'Elemente'} · ${fmtBytes(t.size)}` : 'Der Papierkorb ist leer.',
    buttons: t.count ? [{ label: 'Papierkorb leeren', value: 'empty', kind: 'danger' }] : [],
    cancel: 'Schließen',
  });
  if (v === 'empty' && (await confirmSheet('Papierkorb leeren?', 'Die Dateien werden endgültig gelöscht.', 'Leeren', true))) {
    await api('trash/empty', {});
    toast('Papierkorb geleert');
    loadDesktop();
  }
});

function renderHome() {
  const i = state.info;
  $('#home-name').textContent = i.name;
  $('#home-os').textContent = i.os;
  const tiles = ['screen', 'tasks', 'actions', 'settings'].map(sysTile);
  const d = state.desktop;
  if (d && d.trash) tiles.push(dkTile('Papierkorb', iconImg(sysSrc(d.trash.count ? 'trash-full' : 'trash'), () => h('span', { class: 'tile-icon c-gray', html: svg('trash') })), trashMenu, trashMenu));
  for (const it of (d && d.items) || []) tiles.push(dkTile(it.label, iconImg(pathSrc(it.path), () => typeIcon(it)), () => openItem(it), () => itemMenu(it)));
  for (const app of state.apps) tiles.push(appTile(app));
  $('#home-grid').replaceChildren(...tiles);
  $('#dock').replaceChildren(...['files', 'terminal', 'apps', 'power'].map(dockBtn));
}

async function loadDesktop() {
  try {
    state.desktop = await api('desktop');
    if (!$('#home').classList.contains('hidden')) renderHome();
  } catch { /* Startbildschirm bleibt wie er ist */ }
}

// Echtes Hintergrundbild des PCs
function loadWallpaper() {
  if (state.wallLoaded || !state.info.icons) return;
  state.wallLoaded = true;
  const w = Math.min(2560, Math.round(Math.max(screen.width, screen.height) * (window.devicePixelRatio || 2)));
  const url = `/api/wallpaper?w=${w}`;
  const pre = new Image();
  pre.onload = () => {
    const home = $('#home');
    home.style.backgroundImage = `linear-gradient(180deg, rgba(0,0,0,.38), rgba(0,0,0,0) 26%, rgba(0,0,0,0) 72%, rgba(0,0,0,.4)), url("${url}")`;
    home.classList.add('wall');
  };
  pre.src = url;
}

function openHome() { show('home'); renderHome(); startStatus(); loadDesktop(); loadWallpaper(); }

async function refreshStatus() {
  try {
    const s = await api('status');
    $('#stat-cpu').textContent = s.cpu == null ? '–' : Math.round(s.cpu) + ' %';
    $('#stat-ram').textContent = s.mem.total ? Math.round((100 * s.mem.used) / s.mem.total) + ' %' : '–';
    $('#stat-up').textContent = fmtUptime(s.uptime);
    if (++state.ticks % 4 === 0) loadDesktop();  // Aenderungen am PC-Desktop nachziehen
  } catch (e) {
    if (e.status === 0) showOffline(e.message);
  }
}
function startStatus() { stopStatus(); refreshStatus(); state.statusTimer = setInterval(refreshStatus, 4000); }
function stopStatus() { clearInterval(state.statusTimer); state.statusTimer = null; }

/* ---------- Unterseiten ---------- */

function runViewCleanup() {
  if (state.viewCleanup) { const f = state.viewCleanup; state.viewCleanup = null; f(); }
}

function openView(title, { action, cls } = {}) {
  runViewCleanup();
  stopStatus();
  const v = $('#view');
  v.classList.remove('hidden');
  void v.offsetWidth;
  v.classList.add('in');
  $('#view-title').textContent = title;
  $('#view-action').replaceChildren(...(action ? [].concat(action) : []));
  const body = $('#view-body');
  body.className = 'view-body ' + (cls || '');
  body.replaceChildren();
  body.scrollTop = 0;
  return body;
}

function closeView(instant) {
  const v = $('#view');
  if (v.classList.contains('hidden')) return;
  runViewCleanup();
  v.classList.remove('in');
  if (instant) { v.classList.add('hidden'); return; }
  setTimeout(() => v.classList.add('hidden'), 260);
  renderHome();
  startStatus();
  loadDesktop();
}

const iconBtn = (icon, onclick, label) => h('button', { class: 'icon-btn', 'aria-label': label, onclick, html: svg(icon) });

function row(icon, title, sub, onTap, opt = {}) {
  const ic = typeof icon === 'string' ? h('span', { class: 'row-icon', html: svg(icon) }) : icon;
  const el = h('div', { class: 'row ' + (opt.cls || ''), role: 'button' }, ic,
    h('span', { class: 'row-main' }, h('span', { class: 'row-title' }, title), sub ? h('span', { class: 'row-sub' }, sub) : null),
    opt.trailing || null);
  if (opt.onLong) pressable(el, onTap, opt.onLong);
  else el.addEventListener('click', onTap);
  return el;
}

/* Dateien (wie im Explorer) */
const FOLDER_NAMES = { desktop: 'Desktop', documents: 'Dokumente', downloads: 'Downloads', pictures: 'Bilder' };

// Ist die Dateiansicht gerade sichtbar? (geschlossene Ansichten bleiben unsichtbar im Dokument)
const filesOpen = () => !!(state.filesBody && state.filesBody.isConnected && $('#view').classList.contains('in'));

function refreshAfterChange() {
  if (filesOpen()) loadFiles(state.filesPath);
  loadDesktop();
}

function fileIcon(it) {
  return h('span', { class: 'row-wi' }, iconImg(pathSrc(it.path), () => typeIcon(it)));
}

// Versteckte Dateiauswahl; .click() muss direkt im Fingertipp passieren (iOS)
function uploadPicker(getDir) {
  const picker = h('input', { type: 'file', multiple: true, class: 'hidden' });
  picker.addEventListener('change', safe(async () => {
    const files = [...picker.files];
    picker.value = '';
    if (files.length) await uploadAll(files, getDir());
  }));
  document.body.append(picker);
  return picker;
}

function setClip(items, move) {
  state.clip = { paths: items.map((i) => i.path), move, n: items.length };
  toast(`${items.length} ${move ? 'ausgeschnitten' : 'kopiert'} – Einfügen über „+“ oder „⋯“`);
  if (filesOpen()) renderFiles();
}

const paste = safe(async (dest) => {
  const c = state.clip;
  if (!c) return;
  const r = await api('files/copy', { paths: c.paths, dest, move: c.move });
  if (c.move) state.clip = null;
  toast(`${r.paths.length} eingefügt`);
  refreshAfterChange();
});

const newMenu = safe(async (dir, picker) => {
  const buttons = [{ label: 'Neuer Ordner', value: 'folder' }, { label: 'Neue Textdatei', value: 'text' },
    { label: 'Vom iPhone hochladen', value: 'upload', action: () => picker.click() }];
  if (state.clip) buttons.unshift({ label: `Einfügen (${state.clip.n})`, value: 'paste', kind: 'primary' });
  const v = await sheet({ title: 'Neu', buttons });
  if (v === 'paste') return paste(dir);
  if (v === 'folder' || v === 'text') {
    const folder = v === 'folder';
    const f = await form(folder ? 'Neuer Ordner' : 'Neue Textdatei', [{ name: 'name', label: 'Name', value: folder ? 'Neuer Ordner' : 'Neues Textdokument.txt' }], 'Erstellen');
    if (!f || !f.name) return;
    await api(folder ? 'files/mkdir' : 'files/newfile', { dir, name: f.name, unique: true });
    refreshAfterChange();
  }
});

function viewFiles(path) {
  state.sel = null;
  state.query = null;
  const picker = uploadPicker(() => state.filesPath);
  const pasteBtn = iconBtn('paste', () => paste(state.filesPath), 'Einfügen');
  pasteBtn.classList.add('paste-btn');
  const more = iconBtn('more', safe(async () => {
    const inFolder = !!state.filesPath;
    const buttons = [{ label: 'Suchen', value: 'search' }];
    if (inFolder) {
      buttons.push({ label: 'Auswählen', value: 'select' }, { label: 'Neuer Ordner', value: 'folder' }, { label: 'Neue Textdatei', value: 'text' },
        { label: 'Vom iPhone hochladen', value: 'upload', action: () => picker.click() });
      if (state.clip) buttons.unshift({ label: `Einfügen (${state.clip.n})`, value: 'paste', kind: 'primary' });
    }
    buttons.push({ label: 'Aktualisieren', value: 'reload' });
    const v = await sheet({ title: state.filesPath || 'Dieser PC', buttons });
    if (v === 'search') { state.query = ''; renderFiles(); const inp = state.filesBody.querySelector('.search'); if (inp) inp.focus(); }
    if (v === 'select') { state.sel = new Set(); renderFiles(); }
    if (v === 'paste') paste(state.filesPath);
    if (v === 'reload') loadFiles(state.filesPath);
    if (v === 'folder' || v === 'text') {
      const folder = v === 'folder';
      const f = await form(folder ? 'Neuer Ordner' : 'Neue Textdatei', [{ name: 'name', label: 'Name', value: folder ? 'Neuer Ordner' : 'Neues Textdokument.txt' }], 'Erstellen');
      if (f && f.name) { await api(folder ? 'files/mkdir' : 'files/newfile', { dir: state.filesPath, name: f.name, unique: true }); loadFiles(state.filesPath); }
    }
  }), 'Mehr');
  const body = openView('Dateien', { action: [pasteBtn, more] });
  state.filesBody = h('div');
  body.append(state.filesBody);
  state.viewCleanup = () => picker.remove();
  loadFiles(path);
}

async function loadFiles(path) {
  const box = state.filesBody;
  if (!state.files || state.files.path !== path) box.replaceChildren(empty('Lade …'));
  let d;
  try {
    d = await api('files/list?path=' + encodeURIComponent(path));
  } catch (e) {
    if (e.status === 401) return;
    box.replaceChildren(empty(e.message), row('up', 'Zurück zu „Dieser PC“', '', () => loadFiles('')));
    return;
  }
  if (state.files && state.files.path !== d.path) { state.sel = null; state.query = null; }
  state.files = d;
  state.filesPath = d.path;
  renderFiles();
  $('#view-body').scrollTop = 0;
}

function renderFiles() {
  const d = state.files, box = state.filesBody;
  if (!d || !box) return;
  const paste = document.querySelector('.paste-btn');
  if (paste) paste.classList.toggle('hidden', !(state.clip && d.path));
  $('#view-title').textContent = d.path ? d.path.split(/[\\/]/).filter(Boolean).pop() || d.path : 'Dieser PC';
  const rows = [];
  if (state.query !== null) {
    const inp = h('input', { class: 'input search', type: 'search', placeholder: 'In diesem Ordner suchen', autocapitalize: 'off', autocorrect: 'off' });
    inp.value = state.query;
    inp.addEventListener('input', () => { state.query = inp.value; renderList(); });
    rows.push(inp);
  }
  const list = h('div');
  rows.push(list);
  box.replaceChildren(...rows);

  function renderList() {
    const out = [];
    const q = (state.query || '').toLowerCase();
    const items = d.items.filter((it) => !q || it.name.toLowerCase().includes(q));
    if (!d.path) {
      const folders = (state.info.folders && Object.entries(state.info.folders)) || [];
      if (folders.length && !q) {
        out.push(h('div', { class: 'section' }, 'Schnellzugriff'));
        for (const [k, p] of folders) out.push(row(fileIcon({ path: p, dir: true, name: FOLDER_NAMES[k] }), FOLDER_NAMES[k] || k, p, () => loadFiles(p), { cls: 'is-dir' }));
        out.push(h('div', { class: 'section' }, 'Laufwerke'));
      }
      for (const it of items) out.push(row(h('span', { class: 'row-wi' }, iconImg(sysSrc('drive'), () => h('span', { class: 'ft ft-drive', html: svg('drive') }))), it.name, 'Lokaler Datenträger', () => loadFiles(it.path), { cls: 'is-dir' }));
    } else {
      if (!q) {
        out.push(h('div', { class: 'path' }, d.path));
        out.push(row('up', '..', 'Übergeordneter Ordner', () => loadFiles(d.parent || '')));
      }
      if (!items.length) out.push(empty(q ? 'Nichts gefunden' : 'Ordner ist leer'));
      for (const it of items) {
        const sel = state.sel;
        const picked = sel && sel.has(it.path);
        const check = sel ? h('span', { class: 'check' + (picked ? ' on' : ''), html: picked ? svg('check') : '' }) : null;
        const sub = it.dir ? fmtDate(it.mtime) : `${fmtBytes(it.size)} · ${fmtDate(it.mtime)}`;
        const tap = sel
          ? () => { sel.has(it.path) ? sel.delete(it.path) : sel.add(it.path); renderList(); }
          : it.dir ? () => loadFiles(it.path) : () => itemMenu(it);
        out.push(row(fileIcon(it), it.name, sub, tap, { cls: (it.dir ? 'is-dir' : '') + (picked ? ' picked' : ''), trailing: check, onLong: sel ? null : () => itemMenu(it) }));
      }
    }
    list.replaceChildren(...out);
    renderSelBar();
  }

  function renderSelBar() {
    const old = document.querySelector('.sel-bar');
    if (old) old.remove();
    if (!state.sel) return;
    const picked = d.items.filter((it) => state.sel.has(it.path));
    const n = picked.length;
    const bar = h('div', { class: 'sel-bar' },
      h('span', { class: 'sel-count' }, `${n} ausgewählt`),
      h('button', { class: 'kbtn', disabled: !n, onclick: () => { setClip(picked, false); state.sel = null; renderFiles(); } }, 'Kopieren'),
      h('button', { class: 'kbtn', disabled: !n, onclick: () => { setClip(picked, true); state.sel = null; renderFiles(); } }, 'Ausschneiden'),
      h('button', { class: 'kbtn danger', disabled: !n, onclick: safe(async () => {
        if (!(await confirmDelete(n === 1 ? `„${picked[0].name}“` : `${n} Elemente`))) return;
        for (const it of picked) await api('files/delete', { path: it.path, trash: true });
        state.sel = null;
        toast(state.info.windows ? 'In den Papierkorb verschoben' : 'Gelöscht');
        refreshAfterChange();
      }) }, 'Löschen'),
      h('button', { class: 'kbtn', onclick: () => { state.sel = null; renderFiles(); } }, 'Fertig'));
    $('#view-body').append(bar);
  }
  renderList();
}

const confirmDelete = (what) => state.info.windows
  ? confirmSheet('In den Papierkorb?', `${what} wird in den Papierkorb verschoben.`, 'Löschen', true)
  : confirmSheet('Löschen?', `${what} wird endgültig gelöscht.`, 'Löschen', true);

// Antippen auf dem Desktop: Ordner zeigen, alles andere auf dem PC oeffnen
const openItem = safe(async (it) => {
  if (it.dir) {
    if (filesOpen()) return loadFiles(it.path);
    return viewFiles(it.path);
  }
  await api('files/open', { path: it.path });
  toast('Geöffnet: ' + (it.label || it.name));
  if (state.info.screen) { await sleep(700); viewScreen(); }
});

const itemMenu = safe(async (it) => {
  const buttons = [{ label: it.dir ? 'Öffnen' : 'Auf dem PC öffnen', value: 'open', kind: 'primary' }];
  if (it.dir) buttons.push({ label: 'Auf dem PC im Explorer öffnen', value: 'pcopen' });
  else buttons.push({ label: 'Aufs iPhone laden', value: 'dl' });
  buttons.push({ label: 'Kopieren', value: 'copy' }, { label: 'Ausschneiden', value: 'cut' },
    { label: 'Umbenennen', value: 'ren' }, { label: 'Eigenschaften', value: 'info' },
    { label: 'Löschen', value: 'del', kind: 'danger' });
  const v = await sheet({ title: it.label || it.name, buttons });
  if (v === 'open') return openItem(it);
  if (v === 'pcopen') {
    await api('files/open', { path: it.path });
    toast('Im Explorer geöffnet');
    if (state.info.screen) { await sleep(700); viewScreen(); }
  }
  if (v === 'dl') return download(it);
  if (v === 'copy' || v === 'cut') setClip([it], v === 'cut');
  if (v === 'ren') {
    const f = await form('Umbenennen', [{ name: 'name', label: 'Neuer Name', value: it.name }]);
    if (f && f.name && f.name !== it.name) { await api('files/rename', { path: it.path, name: f.name }); refreshAfterChange(); }
  }
  if (v === 'info') {
    const ext = it.dir ? '' : extOf(it.name);
    await sheet({
      title: it.name,
      content: h('div', { class: 'card props' },
        kv('Typ', it.dir ? 'Dateiordner' : ext ? `${ext.slice(1).toUpperCase()}-Datei` : 'Datei'),
        it.dir ? null : kv('Größe', fmtBytes(it.size)),
        kv('Geändert', fmtDate(it.mtime)),
        kv('Ort', it.path.replace(/[\\/][^\\/]*$/, ''))),
      cancel: 'Schließen',
    });
  }
  if (v === 'del' && (await confirmDelete(`„${it.name}“`))) {
    await api('files/delete', { path: it.path, trash: true });
    toast(state.info.windows ? 'In den Papierkorb verschoben' : 'Gelöscht');
    refreshAfterChange();
  }
});

async function download(it) {
  toast(`Lade „${it.name}“ …`, false, 600000);
  let res;
  try { res = await fetch('/api/files/download?path=' + encodeURIComponent(it.path), { headers: { 'X-MyPC': '1' } }); } catch { res = null; }
  if (!res || !res.ok) {
    const err = res ? (await res.json().catch(() => ({}))).error : 'PC nicht erreichbar';
    return toast(err || 'Download fehlgeschlagen', true);
  }
  const blob = await res.blob();
  hideToast();
  const file = new File([blob], it.name, { type: blob.type || 'application/octet-stream' });
  const canShare = !NATIVE && !!(navigator.canShare && navigator.canShare({ files: [file] }));
  // Teilen braucht einen frischen Fingertipp, darum ein eigener Button
  await sheet({
    title: 'Fertig geladen', text: `${it.name} · ${fmtBytes(blob.size)}`,
    buttons: [{ label: canShare || NATIVE ? 'Teilen / In Dateien sichern' : 'Speichern', value: true, kind: 'primary', action: () => saveFile(file, canShare) }],
  });
}

function saveFile(file, canShare) {
  if (canShare) { navigator.share({ files: [file] }).catch(() => {}); return; }
  const url = URL.createObjectURL(file);
  const a = h('a', { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function uploadFile(dir, file, onProgress) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/files/upload?dir=' + encodeURIComponent(dir) + '&name=' + encodeURIComponent(file.name));
    x.setRequestHeader('X-MyPC', '1');
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onload = () => {
      if (x.status < 300) return resolve();
      let msg = 'Upload fehlgeschlagen';
      try { msg = JSON.parse(x.responseText).error || msg; } catch { /* egal */ }
      if (x.status === 401) showLock('Bitte neu anmelden');
      reject(new ApiErr(x.status, msg));
    };
    x.onerror = () => reject(new ApiErr(0, 'Verbindung abgebrochen'));
    x.send(file);
  });
}

async function uploadAll(files, dir) {
  for (let i = 0; i < files.length; i++) {
    await uploadFile(dir, files[i], (p) => toast(`Hochladen ${i + 1}/${files.length}: ${Math.round(p * 100)} %`, false, 600000));
  }
  toast(files.length === 1 ? `Hochgeladen: ${files[0].name}` : `${files.length} Dateien hochgeladen`);
  refreshAfterChange();
}

/* Terminal */
function appendOut(pre, text, cls) {
  pre.append(h('span', { class: cls || '' }, text + '\n'));
  pre.scrollTop = pre.scrollHeight;
}
function shortPath(p) {
  const parts = p.split(/[\\/]/).filter(Boolean);
  return parts.length > 2 ? '…\\' + parts.slice(-2).join('\\') : p;
}

function viewTerminal() {
  const win = state.info.windows;
  const t = state.term || (state.term = {
    cwd: '', hist: [], idx: 0,
    out: h('pre', { class: 'term-out' }, `MyPC Terminal (${win ? 'PowerShell' : 'Shell'})\nJeder Befehl läuft einzeln, Variablen bleiben nicht erhalten.\n\n`),
  });
  const input = h('input', { class: 'term-in', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'send', placeholder: 'Befehl' });
  const prompt = h('span', { class: 'term-prompt' });
  const setPrompt = () => { prompt.textContent = (t.cwd ? shortPath(t.cwd) : '~') + (win ? '>' : ' $'); };
  setPrompt();

  const run = async (cmd) => {
    cmd = cmd.trim();
    if (!cmd || input.disabled) return;
    t.hist.push(cmd);
    t.idx = t.hist.length;
    if (cmd === 'cls' || cmd === 'clear') { t.out.textContent = ''; return; }
    appendOut(t.out, (win ? 'PS ' + (t.cwd || '~') + '> ' : '$ ') + cmd, 'cmd');
    input.disabled = true;
    prompt.classList.add('busy');
    try {
      const r = await api('terminal', { cmd, cwd: t.cwd });
      t.cwd = r.cwd;
      if (r.output) appendOut(t.out, r.output, r.code ? 'err' : '');
    } catch (e) {
      appendOut(t.out, e.message, 'err');
    }
    input.disabled = false;
    prompt.classList.remove('busy');
    setPrompt();
    input.focus();
  };
  const hist = (d) => {
    if (!t.hist.length) return;
    t.idx = Math.max(0, Math.min(t.hist.length, t.idx + d));
    input.value = t.hist[t.idx] || '';
  };
  const kbtn = (label, fn) => h('button', { class: 'kbtn', type: 'button', onclick: fn }, label);
  const quick = win ? ['dir', 'cd ..', 'Get-Process | Sort-Object CPU -Desc | Select -First 10', 'ipconfig'] : ['ls -la', 'cd ..', 'df -h'];

  const body = openView('Terminal', { cls: 'term', action: iconBtn('trash', () => { t.out.textContent = ''; }, 'Leeren') });
  body.append(
    t.out,
    h('div', { class: 'term-keys' }, kbtn('↑', () => hist(-1)), kbtn('↓', () => hist(1)), quick.map((q) => kbtn(q.length > 14 ? q.slice(0, 12) + '…' : q, () => run(q)))),
    h('form', { class: 'term-bar', onsubmit: (e) => { e.preventDefault(); const c = input.value; input.value = ''; run(c); } }, prompt, input),
  );
  t.out.scrollTop = t.out.scrollHeight;
}

/* Task-Manager */
function bar(label, pct, text) {
  const fill = h('span', { class: 'bar-fill' + (pct > 85 ? ' hot' : '') });
  fill.style.width = Math.min(100, Math.max(0, pct)) + '%';
  return h('div', { class: 'bar' }, h('div', { class: 'bar-head' }, h('span', {}, label), h('span', { class: 'muted' }, text)), h('div', { class: 'bar-track' }, fill));
}

function viewTasks() {
  const search = h('input', { class: 'input search', placeholder: 'Prozess suchen', autocapitalize: 'off', autocorrect: 'off', type: 'search' });
  const stats = h('div', { class: 'stats' });
  const list = h('div', {}, empty('Lade …'));
  let procs = [];
  const render = () => {
    const q = search.value.toLowerCase();
    const hits = procs.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 300);
    list.replaceChildren(...(hits.length ? hits.map((p) => row('tasks', p.name, `PID ${p.pid} · ${fmtBytes(p.mem)}`, () => kill(p))) : [empty('Nichts gefunden')]));
  };
  const load = safe(async () => {
    const [s, p] = await Promise.all([api('status'), api('processes')]);
    procs = p.processes;
    stats.replaceChildren(
      bar('CPU', s.cpu || 0, s.cpu == null ? '–' : Math.round(s.cpu) + ' %'),
      bar('RAM', s.mem.total ? (100 * s.mem.used) / s.mem.total : 0, `${fmtBytes(s.mem.used)} / ${fmtBytes(s.mem.total)}`),
      ...s.disks.map((d) => bar(d.root, (100 * d.used) / d.total, `${fmtBytes(d.total - d.used)} frei`)),
      h('div', { class: 'row-sub' }, fmtUptime(s.uptime)),
    );
    render();
  });
  const kill = safe(async (p) => {
    if (!(await confirmSheet(p.name, `Prozess ${p.pid} beenden? Nicht gespeicherte Daten gehen verloren.`, 'Beenden', true))) return;
    await api('processes/kill', { pid: p.pid });
    toast('Beendet: ' + p.name);
    load();
  });
  search.addEventListener('input', render);
  const body = openView('Task-Manager', { action: iconBtn('refresh', load, 'Aktualisieren') });
  body.append(stats, search, list);
  load();
}

/* Alle Apps */
function viewApps() {
  const search = h('input', { class: 'input search', placeholder: 'App suchen', autocapitalize: 'off', autocorrect: 'off', type: 'search' });
  const list = h('div', {}, empty('Programme werden gesucht …'));
  let apps = [];
  const start = safe(async (a) => { await api('startmenu/launch', { id: a.id }); toast('Gestartet: ' + a.name); });
  const pinApp = safe(async (a) => {
    const r = await api('apps', { startmenu_id: a.id });
    state.apps.push(r.app);
    toast('Auf dem Startbildschirm');
  });
  const render = () => {
    const q = search.value.toLowerCase();
    const hits = apps.filter((a) => a.name.toLowerCase().includes(q));
    list.replaceChildren(...(hits.length ? hits.map((a) => row(letterIcon(a.name, 'row-icon'), a.name, '', () => start(a), {
      trailing: iconBtn('pin', (e) => { e.stopPropagation(); pinApp(a); }, 'Anheften'),
    })) : [empty('Nichts gefunden')]));
  };
  const add = safe(async () => {
    const f = await form('Eigene Kachel', [
      { name: 'name', label: 'Name' },
      { name: 'path', label: state.info.windows ? 'Pfad, z. B. C:\\Tools\\app.exe' : 'Pfad' },
      { name: 'args', label: 'Argumente (optional)' },
    ], 'Hinzufügen');
    if (!f) return;
    const r = await api('apps', f);
    state.apps.push(r.app);
    toast('Auf dem Startbildschirm');
  });
  search.addEventListener('input', render);
  const body = openView('Alle Apps', { action: iconBtn('plus', add, 'Eigene Kachel') });
  body.append(search, list);
  api('startmenu').then((d) => { apps = d.apps; render(); }).catch((e) => { if (e.status !== 401) list.replaceChildren(empty(e.message)); });
}

/* Aktionen */
function viewActions() {
  const list = h('div', {}, empty('Lade …'));
  const run = safe(async (a) => {
    toast('Läuft: ' + a.name, false, 600000);
    const r = await api('actions/run', { id: a.id });
    hideToast();
    await sheet({ title: a.name, content: h('pre', { class: 'out' }, r.output || '(keine Ausgabe)'), cancel: 'Schließen' });
  });
  const menu = safe(async (a) => {
    const v = await sheet({ title: a.name, text: a.command, buttons: [{ label: 'Ausführen', value: 'run', kind: 'primary' }, { label: 'Löschen', value: 'del', kind: 'danger' }] });
    if (v === 'run') run(a);
    if (v === 'del') { await api('actions/remove', { id: a.id }); load(); }
  });
  const load = safe(async () => {
    const d = await api('actions');
    list.replaceChildren(...(d.actions.length
      ? d.actions.map((a) => row('actions', a.name, a.command, () => run(a), { trailing: iconBtn('more', (e) => { e.stopPropagation(); menu(a); }, 'Mehr') }))
      : [empty('Noch keine Aktionen')]));
  });
  const add = safe(async () => {
    const f = await form('Neue Aktion', [{ name: 'name', label: 'Name' }, { name: 'command', label: state.info.windows ? 'PowerShell-Befehl' : 'Befehl' }], 'Hinzufügen');
    if (f) { await api('actions', f); load(); }
  });
  const body = openView('Aktionen', { action: iconBtn('plus', add, 'Neue Aktion') });
  body.append(list);
  load();
}

/* Energie */
const POWER = [
  { a: 'lock', label: 'Sperren', icon: 'lock' },
  { a: 'sleep', label: 'Energie sparen', icon: 'moon', confirm: 'Der PC schläft danach. Aufwecken geht nur direkt am Gerät.' },
  { a: 'logoff', label: 'Abmelden', icon: 'logout', confirm: 'Windows meldet dich ab. MyPC ist erst nach erneuter Anmeldung wieder erreichbar.' },
  { a: 'restart', label: 'Neu starten', icon: 'refresh', confirm: 'Mit automatischer Anmeldung ist MyPC nach 1–2 Minuten wieder da.' },
  { a: 'shutdown', label: 'Herunterfahren', icon: 'power', confirm: 'Danach ist der PC nicht mehr erreichbar, bis du ihn am Gerät einschaltest.' },
];

function viewPower() {
  const body = openView('Energie');
  if (!state.info.windows) body.append(empty('Nur unter Windows verfügbar'));
  body.append(h('div', { class: 'power-grid' }, POWER.map((p) => h('button', {
    class: 'power-btn ' + p.a,
    onclick: safe(async () => {
      if (p.confirm && !(await confirmSheet(p.label + '?', p.confirm, p.label, true))) return;
      await api('power', { action: p.a });
      toast(p.label + ' …');
    }),
  }, h('span', { html: svg(p.icon) }), p.label))));
}


/* ---------- Bildschirm live ---------- */

const SCR_KEYS = [['Esc', 'esc'], ['Tab', 'tab'], ['Win', 'win'], ['Entf', 'delete'], ['⌫', 'backspace'], ['⏎', 'enter'],
  ['←', 'left'], ['↑', 'up'], ['↓', 'down'], ['→', 'right'], ['Pos1', 'home'], ['Ende', 'end'], ['Bild↑', 'pageup'], ['Bild↓', 'pagedown'], ['F5', 'f5']];
const SCR_COMBOS = [['Strg+C', 'c', ['ctrl']], ['Strg+V', 'v', ['ctrl']], ['Strg+X', 'x', ['ctrl']], ['Strg+Z', 'z', ['ctrl']],
  ['Strg+A', 'a', ['ctrl']], ['Strg+S', 's', ['ctrl']], ['Alt+Tab', 'tab', ['alt']], ['Alt+F4', 'f4', ['alt']],
  ['Win+D', 'd', ['win']], ['Win+E', 'e', ['win']], ['Task-Manager', 'esc', ['ctrl', 'shift']]];
const SCR_MODS = [['Strg', 'ctrl'], ['Alt', 'alt'], ['Shift', 'shift'], ['Win', 'win']];
const CURSOR_SVG = '<svg viewBox="0 0 16 24" class="cur"><path d="M1 1v19l5-5 3.5 7 3-1.5-3.5-7H16z"/></svg>';

function loadPrefs() {
  try { return JSON.parse(localStorage.getItem('mypc-screen') || '{}'); } catch { return {}; }
}
function savePrefs(p) {
  try { localStorage.setItem('mypc-screen', JSON.stringify(p)); } catch { /* egal */ }
}

function viewScreen() {
  if (!state.info.screen) {
    openView('Bildschirm').append(empty('Die Bildschirmansicht gibt es nur unter Windows mit MyPC-Agent ab Version 1.1.'));
    return;
  }
  const prefs = loadPrefs();
  const s = { active: true, sw: 0, sh: 0, z: 1, px: 0, py: 0, base: 1, ww: 0, wh: 0, frameId: '', hand: false,
    saver: !!prefs.saver, fill: !!prefs.fill, full: !!prefs.full, mods: new Set(), queue: [], sending: false, url: null,
    frames: 0, fpsAt: Date.now(), lastErr: 0, factor: 1, lat: 0, reqSeq: 0, shownSeq: 0, lastCur: '' };
  const persist = () => savePrefs({ saver: s.saver, fill: s.fill, full: s.full });

  const img = h('img', { class: 'scr-img', alt: '' });
  const cursor = h('div', { class: 'scr-cursor hidden', html: CURSOR_SVG });
  const stage = h('div', { class: 'scr-stage' }, img, cursor);
  const status = h('div', { class: 'scr-status' }, 'Verbinde …');
  const wrap = h('div', { class: 'scr-wrap' }, stage, status);
  const kbd = h('input', { class: 'scr-kbd', autocapitalize: 'off', autocorrect: 'off', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'send', 'aria-label': 'Tastatur' });
  const modBtns = new Map();
  const keysPanel = h('div', { class: 'scr-keys hidden' },
    h('div', { class: 'scr-row' }, SCR_MODS.map(([label, m]) => {
      const b = h('button', { class: 'kbtn', type: 'button', onclick: () => { s.mods.has(m) ? s.mods.delete(m) : s.mods.add(m); syncMods(); } }, label);
      modBtns.set(m, b);
      return b;
    })),
    h('div', { class: 'scr-row' }, SCR_KEYS.map(([label, k]) => h('button', { class: 'kbtn', type: 'button', onclick: () => pressKey(k) }, label))),
    h('div', { class: 'scr-row' }, SCR_COMBOS.map(([label, k, mods]) => h('button', { class: 'kbtn', type: 'button', onclick: () => sendInput({ t: 'key', k, mods }) }, label))));

  const tool = (icon, label, onclick) => h('button', { class: 'scr-btn', type: 'button', onclick, html: svg(icon) + `<span>${label}</span>` });
  const handBtn = tool('hand', 'Verschieben', () => { s.hand = !s.hand; handBtn.classList.toggle('on', s.hand); });
  const keysBtn = tool('command', 'Tasten', () => { keysPanel.classList.toggle('hidden'); keysBtn.classList.toggle('on', !keysPanel.classList.contains('hidden')); setTimeout(layout, 50); });
  const qualBtn = tool('gauge', s.saver ? 'Sparsam' : 'Auto', () => { s.saver = !s.saver; qualBtn.querySelector('span').textContent = s.saver ? 'Sparsam' : 'Auto'; qualBtn.classList.toggle('on', s.saver); s.frameId = ''; persist(); });
  qualBtn.classList.toggle('on', s.saver);
  const fillBtn = tool('expand', s.fill ? 'Füllen' : 'Ganz', () => { s.fill = !s.fill; fillBtn.querySelector('span').textContent = s.fill ? 'Füllen' : 'Ganz'; centerView(); persist(); });
  const picker = h('input', { type: 'file', multiple: true, class: 'hidden' });
  picker.addEventListener('change', safe(async () => { const files = [...picker.files]; picker.value = ''; if (files.length) await uploadToDesktop(files); }));
  const bar = h('div', { class: 'scr-bar' },
    tool('close', 'Schließen', () => closeView()),
    tool('keyboard', 'Tastatur', () => { kbd.value = ' '; kbd.focus(); }),
    keysBtn, handBtn, fillBtn,
    tool('fullscreen', 'Vollbild', () => setFull(true)),
    state.info.desktop ? tool('upload', 'Hochladen', () => picker.click()) : null,
    qualBtn);
  bar.firstChild.classList.add('scr-close');
  // Griff am linken Rand holt die Leiste im Vollbild zurueck
  const handle = h('button', { class: 'scr-handle', type: 'button', 'aria-label': 'Leiste zeigen', html: svg('chevron'),
    onpointerdown: (e) => e.stopPropagation(), onclick: () => setFull(false) });
  wrap.append(handle);

  const body = openView('Bildschirm', { cls: 'scr' });
  body.append(wrap, keysPanel, bar, kbd, picker);
  document.body.classList.add('screen-on');
  document.body.classList.toggle('scr-fullscreen', s.full);
  toNative('orient:all');

  /* Darstellung: Bild einpassen, zoomen, verschieben */
  function layout() {
    const r = wrap.getBoundingClientRect();
    s.ww = r.width;
    s.wh = r.height;
    if (!s.sw) return;
    s.base = (s.fill ? Math.max : Math.min)(s.ww / s.sw, s.wh / s.sh);
    img.style.width = s.sw * s.base + 'px';
    img.style.height = s.sh * s.base + 'px';
    clampPan();
    apply();
  }
  /* Neu ausrichten: Zoom zuruecksetzen; beim Fuellen unten buendig, damit die Taskleiste sichtbar bleibt */
  function centerView() {
    s.z = 1;
    layout();
    if (!s.sw) return;
    s.px = (s.ww - s.sw * s.base) / 2;
    s.py = s.fill ? s.wh - s.sh * s.base : (s.wh - s.sh * s.base) / 2;
    clampPan();
    apply();
  }
  function setFull(on) {
    s.full = on;
    document.body.classList.toggle('scr-fullscreen', on);
    if (on) { keysPanel.classList.add('hidden'); keysBtn.classList.remove('on'); }
    persist();
    setTimeout(centerView, 80);
  }
  function clampPan() {
    const w = s.sw * s.base * s.z, hh = s.sh * s.base * s.z;
    s.px = w <= s.ww ? (s.ww - w) / 2 : Math.min(0, Math.max(s.ww - w, s.px));
    s.py = hh <= s.wh ? (s.wh - hh) / 2 : Math.min(0, Math.max(s.wh - hh, s.py));
  }
  function apply() {
    stage.style.transform = `translate(${s.px}px, ${s.py}px) scale(${s.z})`;
    cursor.style.setProperty('--iz', 1 / s.z);
  }
  function toScreen(cx, cy) {
    const r = wrap.getBoundingClientRect();
    const x = (cx - r.left - s.px) / (s.sw * s.base * s.z);
    const y = (cy - r.top - s.py) / (s.sh * s.base * s.z);
    return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)) };
  }
  function showCursor(hdr) {
    const m = /^(-?\d+),(-?\d+)$/.exec(hdr || '');
    if (!m || !s.sw) return cursor.classList.add('hidden');
    const x = +m[1], y = +m[2];
    if (x < 0 || y < 0 || x > s.sw || y > s.sh) return cursor.classList.add('hidden');
    cursor.classList.remove('hidden');
    cursor.style.left = x * s.base + 'px';
    cursor.style.top = y * s.base + 'px';
    if (hdr !== s.lastCur && !g && (s.fill || s.z > 1)) {
      const m2 = 30, dx = s.px + x * s.base * s.z, dy = s.py + y * s.base * s.z;
      if (dx < m2) s.px += m2 - dx; else if (dx > s.ww - m2) s.px -= dx - (s.ww - m2);
      if (dy < m2) s.py += m2 - dy; else if (dy > s.wh - m2) s.py -= dy - (s.wh - m2);
      clampPan();
      apply();
    }
    s.lastCur = hdr;
  }

  /* Bilder holen: zwei Anfragen gleichzeitig unterwegs, damit die Wartezeit im Netz nicht doppelt zaehlt */
  async function worker() {
    while (s.active) {
      if (document.hidden) { await sleep(500); continue; }
      const want = Math.max(s.ww, 320) * (window.devicePixelRatio || 2) * Math.min(s.z, 2.5);
      // Auto: 1600 px reicht fuer die Gesamtansicht (halbe Datenmenge), beim Zoomen volle Aufloesung
      const cap = s.saver ? 1100 : s.z > 1.3 ? 1920 : 1600;
      const w = Math.max(320, Math.round(Math.min(cap, want) * (s.saver ? 1 : s.factor)));
      const q = s.saver ? 35 : 55;
      const seq = ++s.reqSeq;
      const t0 = performance.now();
      try {
        // eigene Nummer + no-store: sonst haelt der Browser die zweite Anfrage an dieselbe Adresse zurueck
        const res = await fetch(`/api/screen/frame?w=${w}&q=${q}&n=${seq}`, { cache: 'no-store', headers: { 'X-MyPC': '1', 'X-Since': s.frameId } });
        if (!s.active) return;
        if (res.status === 401) { s.active = false; showLock('Bitte neu anmelden'); return; }
        if (res.status !== 200 && res.status !== 204) {
          const err = (await res.json().catch(() => ({}))).error || 'Fehler ' + res.status;
          status.textContent = err;
          status.classList.remove('hidden');
          await sleep(1500);
          continue;
        }
        const size = /^(\d+)x(\d+)$/.exec(res.headers.get('X-Screen') || '');
        if (size && (+size[1] !== s.sw || +size[2] !== s.sh)) { s.sw = +size[1]; s.sh = +size[2]; centerView(); }
        if (res.status === 200) {
          const blob = await res.blob();
          const id = res.headers.get('X-Frame-Id') || '';
          if (seq > s.shownSeq) {
            const url = URL.createObjectURL(blob);
            const pic = new Image();
            pic.src = url;
            try { await pic.decode(); } catch { /* naechstes Bild */ }
            if (seq > s.shownSeq && s.active) {
              s.shownSeq = seq;
              img.src = url;
              if (s.url) URL.revokeObjectURL(s.url);
              s.url = url;
              s.frameId = id;
              s.frames++;
            } else {
              URL.revokeObjectURL(url);
            }
          }
          // Auto: Aufloesung an die gemessene Geschwindigkeit anpassen
          const dt = performance.now() - t0;
          s.lat = s.lat ? s.lat * 0.8 + dt * 0.2 : dt;
          if (!s.saver) {
            if (s.lat > 380) s.factor = Math.max(0.45, s.factor * 0.9);
            else if (s.lat < 200) s.factor = Math.min(1, s.factor * 1.05);
          }
        } else {
          await sleep(120);
        }
        showCursor(res.headers.get('X-Cursor'));
        const now = Date.now();
        if (now - s.fpsAt > 1000) {
          status.textContent = `${Math.round((s.frames * 1000) / (now - s.fpsAt))} fps`;
          status.classList.toggle('hidden', !s.frames);
          s.frames = 0;
          s.fpsAt = now;
        }
      } catch {
        status.textContent = 'Verbindung unterbrochen …';
        status.classList.remove('hidden');
        await sleep(1000);
      }
    }
  }

  async function uploadToDesktop(files) {
    for (let i = 0; i < files.length; i++) {
      await uploadFile(state.info.desktop, files[i], (pr) => toast(`Hochladen ${i + 1}/${files.length}: ${Math.round(pr * 100)} %`, false, 600000));
    }
    toast(files.length === 1 ? `Auf dem Desktop: ${files[0].name}` : `${files.length} Dateien auf dem Desktop`);
  }

  /* Eingaben der Reihe nach senden; Mausbewegungen werden zusammengefasst */
  function sendInput(ev) {
    const last = s.queue[s.queue.length - 1];
    if (ev.t === 'move' && last && last.t === 'move') s.queue[s.queue.length - 1] = ev;
    else s.queue.push(ev);
    pump();
  }
  async function pump() {
    if (s.sending) return;
    s.sending = true;
    while (s.queue.length && s.active) {
      const events = s.queue.splice(0, s.queue.length);
      try {
        await api('screen/input', { events });
      } catch (e) {
        s.queue.length = 0;
        if (e.status !== 401 && Date.now() - s.lastErr > 3000) { s.lastErr = Date.now(); toast(e.message, true); }
      }
    }
    s.sending = false;
  }
  function syncMods() { for (const [m, b] of modBtns) b.classList.toggle('on', s.mods.has(m)); }
  function pressKey(k) {
    sendInput({ t: 'key', k, mods: [...s.mods] });
    s.mods.clear();
    syncMods();
  }
  function typeText(text) {
    if (!text) return;
    if (s.mods.size && text.length === 1) return pressKey(text.toLowerCase());
    sendInput({ t: 'text', s: text });
  }

  /* Tastatur: Text direkt weitergeben, Eingabefeld bleibt unveraendert */
  kbd.addEventListener('beforeinput', (e) => {
    e.preventDefault();
    if (e.inputType === 'insertText' || e.inputType === 'insertReplacementText' || e.inputType === 'insertFromPaste') typeText(e.data || (e.dataTransfer && e.dataTransfer.getData('text')) || '');
    else if (e.inputType === 'deleteContentBackward') pressKey('backspace');
    else if (e.inputType === 'deleteContentForward') pressKey('delete');
    else if (e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') pressKey('enter');
  });
  kbd.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); pressKey('enter'); }
  });

  /* Gesten */
  const pts = new Map();
  let g = null;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  wrap.addEventListener('pointerdown', (e) => {
    if (!s.sw) return;
    wrap.setPointerCapture(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) {
      g = { kind: 'one', sx: e.clientX, sy: e.clientY, lx: e.clientX, ly: e.clientY, moved: false, dragging: false, long: false, px0: s.px, py0: s.py };
      g.timer = setTimeout(() => {
        if (g && g.kind === 'one' && !g.moved) {
          g.long = true;
          sendInput({ t: 'click', b: 'right', ...toScreen(g.sx, g.sy) });
          if (navigator.vibrate) navigator.vibrate(15);
        }
      }, 550);
    } else if (pts.size === 2) {
      if (g && g.timer) clearTimeout(g.timer);
      if (g && g.dragging) sendInput({ t: 'up', b: 'left', ...toScreen(g.lx, g.ly) });
      const [a, b] = [...pts.values()];
      const m = mid(a, b);
      g = { kind: 'two', d0: dist(a, b), m0: m, my: m.y, z0: s.z, px0: s.px, py0: s.py, mode: null, acc: 0 };
    } else {
      g = { kind: 'none' };
    }
  });

  wrap.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !g) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (g.kind === 'one') {
      const dx = e.clientX - g.sx, dy = e.clientY - g.sy;
      if (!g.moved && Math.hypot(dx, dy) > 8) {
        g.moved = true;
        clearTimeout(g.timer);
        if (!s.hand && !g.long) {
          g.dragging = true;
          sendInput({ t: 'down', b: 'left', ...toScreen(g.sx, g.sy) });
        }
      }
      if (!g.moved) return;
      g.lx = e.clientX;
      g.ly = e.clientY;
      if (s.hand) {
        s.px = g.px0 + dx;
        s.py = g.py0 + dy;
        clampPan();
        apply();
      } else if (g.dragging) {
        sendInput({ t: 'move', ...toScreen(e.clientX, e.clientY) });
      }
    } else if (g.kind === 'two' && pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = dist(a, b), m = mid(a, b);
      if (!g.mode) {
        if (Math.abs(d / g.d0 - 1) > 0.12) g.mode = 'zoom';
        else if (Math.abs(m.y - g.m0.y) > 10) g.mode = 'scroll';
      }
      if (g.mode === 'zoom') {
        const r = wrap.getBoundingClientRect();
        const ax = (g.m0.x - r.left - g.px0) / g.z0, ay = (g.m0.y - r.top - g.py0) / g.z0;
        s.z = Math.min(5, Math.max(1, (g.z0 * d) / g.d0));
        s.px = m.x - r.left - ax * s.z;
        s.py = m.y - r.top - ay * s.z;
        clampPan();
        apply();
      } else if (g.mode === 'scroll') {
        g.acc += m.y - g.my;
        g.my = m.y;
        while (Math.abs(g.acc) >= 28) {
          const step = g.acc > 0 ? 1 : -1;
          g.acc -= step * 28;
          sendInput({ t: 'scroll', dy: step, ...toScreen(m.x, m.y) });
        }
      }
    }
  });

  const pointerEnd = (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (g && g.kind === 'one' && pts.size === 0) {
      clearTimeout(g.timer);
      if (g.dragging) sendInput({ t: 'up', b: 'left', ...toScreen(g.lx, g.ly) });
      else if (!g.moved && !g.long && e.type === 'pointerup') sendInput({ t: 'click', b: 'left', ...toScreen(g.sx, g.sy) });
    }
    if (pts.size === 0) g = null;
    else if (g && g.kind === 'two') g = { kind: 'none' };  // restlicher Finger bis zum Loslassen ignorieren
  };
  wrap.addEventListener('pointerup', pointerEnd);
  wrap.addEventListener('pointercancel', pointerEnd);
  wrap.addEventListener('contextmenu', (e) => e.preventDefault());

  const onResize = () => setTimeout(layout, 60);
  window.addEventListener('resize', onResize);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

  state.viewCleanup = () => {
    s.active = false;
    if (s.url) URL.revokeObjectURL(s.url);
    window.removeEventListener('resize', onResize);
    if (window.visualViewport) window.visualViewport.removeEventListener('resize', onResize);
    document.body.classList.remove('screen-on', 'scr-fullscreen');
    kbd.blur();
    toNative('orient:portrait');
  };
  requestAnimationFrame(layout);
  worker();
  setTimeout(worker, 150);
}

/* Einstellungen */
function kv(k, v) { return h('div', { class: 'kv' }, h('span', { class: 'muted' }, k), h('span', {}, v)); }

function viewSettings() {
  const i = state.info;
  const body = openView('Einstellungen');
  body.append(
    h('div', { class: 'card' }, kv('PC', i.name), kv('System', i.os), kv('MyPC-Agent', 'v' + i.version)),
    h('div', { class: 'group' },
      row('lock', 'PIN ändern', 'Meldet alle anderen Geräte ab', safe(changePin)),
      row('logout', 'Alle Geräte abmelden', '', safe(logoutAll)),
      row('logout', 'Abmelden', 'Nur dieses iPhone', safe(async () => { await api('logout', {}); showLock('Abgemeldet'); }))),
    NATIVE ? h('div', { class: 'group' },
      row('settings', 'App-Setup (BIOS)', 'PC-Adresse, Boot-Animation', () => toNative('setup')),
      row('refresh', 'Neu booten', 'Boot-Animation erneut abspielen', () => toNative('reboot'))) : null,
  );
}

async function changePin() {
  const num = { type: 'password', inputmode: 'numeric' };
  const f = await form('PIN ändern', [
    { name: 'old', label: 'Alte PIN', ...num },
    { name: 'new', label: 'Neue PIN (4–12 Ziffern)', ...num },
    { name: 'rep', label: 'Neue PIN wiederholen', ...num },
  ]);
  if (!f) return;
  if (f.new !== f.rep) return toast('Die neuen PINs stimmen nicht überein', true);
  await api('settings/pin', { old: f.old, new: f.new });
  toast('PIN geändert');
}

async function logoutAll() {
  if (!(await confirmSheet('Alle Geräte abmelden?', 'Auch dieses iPhone braucht danach wieder die PIN.', 'Abmelden', true))) return;
  await api('settings/logout-all', {});
  showLock('Alle Geräte abgemeldet');
}

/* ---------- Start ---------- */

function fitViewport() {
  // Tastatur auf iOS: Unterseiten an die sichtbare Hoehe anpassen
  if (!window.visualViewport) return;
  document.documentElement.style.setProperty('--vh', window.visualViewport.height + 'px');
  window.scrollTo(0, 0);
}

if (NATIVE) document.body.classList.add('native');
buildKeypad();
const homePicker = uploadPicker(() => state.desktop && state.desktop.dir);
$('#home-add').addEventListener('click', () => newMenu(state.desktop && state.desktop.dir, homePicker));
$('#view-back').addEventListener('click', () => closeView());
$('#retry').addEventListener('click', boot);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return stopStatus();
  if (!$('#home').classList.contains('hidden') && $('#view').classList.contains('hidden')) startStatus();
  if (!$('#offline').classList.contains('hidden')) boot();
});
if (window.visualViewport) { window.visualViewport.addEventListener('resize', fitViewport); fitViewport(); }
window.addEventListener('resize', fitViewport);
window.addEventListener('orientationchange', () => setTimeout(fitViewport, 300));
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
