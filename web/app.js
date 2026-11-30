'use strict';
/* MyPC - Handy-Oberflaeche fuer den eigenen PC */

const state = { info: null, apps: [], statusTimer: null, term: null, filesPath: '', filesBody: null };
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

function sheet({ title, text, content, buttons = [], cancel = 'Abbrechen' }) {
  return new Promise((resolve) => {
    const root = $('#sheet');
    const close = (val) => {
      root.classList.remove('in');
      setTimeout(() => { root.classList.add('hidden'); root.replaceChildren(); }, 220);
      resolve(val);
    };
    const panel = h('div', { class: 'sheet-panel' },
      title ? h('div', { class: 'sheet-title' }, title) : null,
      text ? h('div', { class: 'sheet-text' }, text) : null,
      content || null,
      buttons.map((b) => h('button', { class: 'sheet-btn ' + (b.kind || ''), onclick: () => { if (b.action) b.action(); close(b.value); } }, b.label)),
      h('button', { class: 'sheet-btn cancel', onclick: () => close(null) }, cancel));
    root.replaceChildren(h('div', { class: 'sheet-backdrop', onclick: () => close(null) }), panel);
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
  files: { label: 'Dateien', icon: 'files', color: 'c-blue', open: () => viewFiles('') },
  terminal: { label: 'Terminal', icon: 'terminal', color: 'c-dark', open: () => viewTerminal() },
  apps: { label: 'Alle Apps', icon: 'apps', color: 'c-violet', open: () => viewApps() },
  power: { label: 'Energie', icon: 'power', color: 'c-red', open: () => viewPower() },
  tasks: { label: 'Task-Manager', icon: 'tasks', color: 'c-green', open: () => viewTasks() },
  actions: { label: 'Aktionen', icon: 'actions', color: 'c-orange', open: () => viewActions() },
  screen: { label: 'Bildschirm', icon: 'screen', color: 'c-cyan', open: () => { location.href = state.info.remote_view_url; } },
  settings: { label: 'Einstellungen', icon: 'settings', color: 'c-gray', open: () => viewSettings() },
};

function sysTile(key) {
  const s = SYS[key];
  return h('button', { class: 'tile', onclick: s.open },
    h('span', { class: 'tile-icon ' + s.color, html: svg(s.icon) }),
    h('span', { class: 'tile-label' }, s.label));
}

// Tippen = Aktion, lange druecken = Menue
function pressable(el, onTap, onLong) {
  let timer = null, fired = false;
  const cancel = () => { if (timer) clearTimeout(timer); timer = null; };
  el.addEventListener('touchstart', () => {
    fired = false;
    timer = setTimeout(() => { fired = true; timer = null; onLong(); }, 550);
  }, { passive: true });
  ['touchend', 'touchmove', 'touchcancel'].forEach((ev) => el.addEventListener(ev, cancel));
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!timer && !fired) onLong(); });
  el.addEventListener('click', () => { if (fired) { fired = false; return; } onTap(); });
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
  const t = h('button', { class: 'tile' }, letterIcon(app.name, 'tile-icon'), h('span', { class: 'tile-label' }, app.name));
  pressable(t, () => launchApp(app), () => appMenu(app));
  return t;
}

function renderHome() {
  const i = state.info;
  $('#home-name').textContent = i.name;
  $('#home-os').textContent = i.os;
  const keys = ['tasks', 'actions', ...(i.remote_view_url ? ['screen'] : []), 'settings'];
  $('#home-grid').replaceChildren(...keys.map(sysTile), ...state.apps.map(appTile));
  $('#dock').replaceChildren(...['files', 'terminal', 'apps', 'power'].map(sysTile));
}

function openHome() { show('home'); renderHome(); startStatus(); }

async function refreshStatus() {
  try {
    const s = await api('status');
    $('#stat-cpu').textContent = s.cpu == null ? '–' : Math.round(s.cpu) + ' %';
    $('#stat-ram').textContent = s.mem.total ? Math.round((100 * s.mem.used) / s.mem.total) + ' %' : '–';
    $('#stat-up').textContent = fmtUptime(s.uptime);
  } catch (e) {
    if (e.status === 0) showOffline(e.message);
  }
}
function startStatus() { stopStatus(); refreshStatus(); state.statusTimer = setInterval(refreshStatus, 4000); }
function stopStatus() { clearInterval(state.statusTimer); state.statusTimer = null; }

/* ---------- Unterseiten ---------- */

function openView(title, { action, cls } = {}) {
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
  v.classList.remove('in');
  if (instant) { v.classList.add('hidden'); return; }
  setTimeout(() => v.classList.add('hidden'), 260);
  renderHome();
  startStatus();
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

/* Dateien */
function viewFiles(path) {
  const picker = h('input', { type: 'file', multiple: true, class: 'hidden' });
  picker.addEventListener('change', safe(async () => {
    const files = [...picker.files];
    picker.value = '';
    if (files.length) await uploadAll(files);
  }));
  const body = openView('Dateien', {
    action: [
      iconBtn('folderplus', safe(mkdir), 'Neuer Ordner'),
      iconBtn('upload', () => (state.filesPath ? picker.click() : toast('Erst einen Ordner öffnen')), 'Hochladen'),
    ],
  });
  state.filesBody = h('div');
  body.append(picker, state.filesBody);
  loadFiles(path);
}

async function loadFiles(path) {
  const box = state.filesBody;
  box.replaceChildren(empty('Lade …'));
  let d;
  try {
    d = await api('files/list?path=' + encodeURIComponent(path));
  } catch (e) {
    if (e.status === 401) return;
    box.replaceChildren(empty(e.message), row('up', 'Zurück zu „Dieser PC“', '', () => loadFiles('')));
    return;
  }
  state.filesPath = d.path;
  $('#view-title').textContent = d.path ? d.path.split(/[\\/]/).filter(Boolean).pop() || d.path : 'Dieser PC';
  const rows = [];
  if (d.path) {
    rows.push(h('div', { class: 'path' }, d.path));
    rows.push(row('up', '..', 'Übergeordneter Ordner', () => loadFiles(d.parent || '')));
  }
  if (!d.items.length) rows.push(empty('Ordner ist leer'));
  for (const it of d.items) {
    if (!d.path) { rows.push(row('drive', it.name, 'Laufwerk', () => loadFiles(it.path), { cls: 'is-dir' })); continue; }
    rows.push(it.dir
      ? row('folder', it.name, fmtDate(it.mtime), () => loadFiles(it.path), { cls: 'is-dir', onLong: () => itemMenu(it) })
      : row('file', it.name, `${fmtBytes(it.size)} · ${fmtDate(it.mtime)}`, () => itemMenu(it), { onLong: () => itemMenu(it) }));
  }
  box.replaceChildren(...rows);
  $('#view-body').scrollTop = 0;
}

const itemMenu = safe(async (it) => {
  const buttons = [];
  if (!it.dir) buttons.push({ label: 'Aufs iPhone laden', value: 'dl', kind: 'primary' });
  buttons.push({ label: 'Umbenennen', value: 'ren' }, { label: 'Löschen', value: 'del', kind: 'danger' });
  const v = await sheet({ title: it.name, text: it.dir ? 'Ordner' : fmtBytes(it.size), buttons });
  if (v === 'dl') return download(it);
  if (v === 'ren') {
    const f = await form('Umbenennen', [{ name: 'name', label: 'Neuer Name', value: it.name }]);
    if (f && f.name && f.name !== it.name) { await api('files/rename', { path: it.path, name: f.name }); loadFiles(state.filesPath); }
  }
  if (v === 'del') {
    const what = it.dir ? `Ordner „${it.name}“ wird mit allem Inhalt endgültig gelöscht.` : `„${it.name}“ wird endgültig gelöscht.`;
    if (await confirmSheet('Löschen?', what, 'Löschen', true)) {
      await api('files/delete', { path: it.path });
      toast('Gelöscht');
      loadFiles(state.filesPath);
    }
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

async function uploadAll(files) {
  const dir = state.filesPath;
  for (let i = 0; i < files.length; i++) {
    await uploadFile(dir, files[i], (p) => toast(`Hochladen ${i + 1}/${files.length}: ${Math.round(p * 100)} %`, false, 600000));
  }
  toast(files.length === 1 ? 'Hochgeladen' : `${files.length} Dateien hochgeladen`);
  loadFiles(dir);
}

async function mkdir() {
  if (!state.filesPath) return toast('Erst einen Ordner öffnen');
  const f = await form('Neuer Ordner', [{ name: 'name', label: 'Ordnername' }], 'Erstellen');
  if (f && f.name) { await api('files/mkdir', { dir: state.filesPath, name: f.name }); loadFiles(state.filesPath); }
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

/* Einstellungen */
const kv = (k, v) => h('div', { class: 'kv' }, h('span', { class: 'muted' }, k), h('span', {}, v));

function viewSettings() {
  const i = state.info;
  const body = openView('Einstellungen');
  body.append(
    h('div', { class: 'card' }, kv('PC', i.name), kv('System', i.os), kv('MyPC-Agent', 'v' + i.version)),
    h('div', { class: 'group' },
      row('lock', 'PIN ändern', 'Meldet alle anderen Geräte ab', safe(changePin)),
      row('screen', 'Bildschirm-Link', i.remote_view_url || 'Nicht gesetzt (z. B. für RustDesk)', safe(setRemoteUrl)),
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

async function setRemoteUrl() {
  const f = await form('Bildschirm-Link', [{ name: 'url', label: 'Link zur Fernansicht-App', value: state.info.remote_view_url, type: 'url' }]);
  if (!f) return;
  await api('settings', { remote_view_url: f.url });
  state.info.remote_view_url = f.url.trim();
  toast('Gespeichert');
  viewSettings();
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
$('#view-back').addEventListener('click', () => closeView());
$('#retry').addEventListener('click', boot);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return stopStatus();
  if (!$('#home').classList.contains('hidden') && $('#view').classList.contains('hidden')) startStatus();
  if (!$('#offline').classList.contains('hidden')) boot();
});
if (window.visualViewport) { window.visualViewport.addEventListener('resize', fitViewport); fitViewport(); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
