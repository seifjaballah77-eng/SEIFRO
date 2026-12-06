const { app, BrowserWindow, session } = require("electron");
const path = require("path");

function createWindow() {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: "#080b12",
    title: "SEIFRO",
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true,
      sandbox: false
    }
  });

  win.loadFile(path.join(__dirname, "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      const { shell } = require("electron");
      shell.openExternal(url);
    }
    return { action: "deny" };
  });
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    const allowed = new Set(["fullscreen", "media"]);
    callback(allowed.has(permission));
  });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
'use strict';
/* =====================================================================
   SEIFRO v2 — Explore Beyond.
   ملف واحد: العملية الرئيسية + الواجهة + preload (تُكتب تلقائياً عند التشغيل)
   Electron 22 (آخر إصدار يدعم Windows 7/8/8.1)
   ===================================================================== */
const { app, BrowserWindow, ipcMain, session, dialog, shell, Menu, clipboard, safeStorage, net, webContents, nativeImage } = require('electron');
const path = require('path'), fs = require('fs'), os = require('os');

let win = null, db = null, aiKey = '', saveTimer = null, crashed = false, clipTimer = null, lastClip = '';
let clipHist = [];
const dlItems = new Map(), dlState = new Map(), setupDone = new Set(), shieldMap = new Map(), shieldTimers = new Map();
const UI_DIR = () => path.join(app.getPath('userData'), 'ui');
const DB_FILE = () => path.join(app.getPath('userData'), 'seifro-db.json');
const clone = o => JSON.parse(JSON.stringify(o));

const ENGINES = [
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=%s', home: 'https://www.google.com', sug: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s' },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=%s', home: 'https://www.bing.com', sug: 'https://api.bing.com/osjson.aspx?query=%s' },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s', home: 'https://duckduckgo.com', sug: 'https://duckduckgo.com/ac/?type=list&q=%s' },
  { id: 'brave', name: 'Brave', url: 'https://search.brave.com/search?q=%s', home: 'https://search.brave.com', sug: 'https://search.brave.com/api/suggest?q=%s' },
  { id: 'ecosia', name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s', home: 'https://www.ecosia.org', sug: '' }
];
const DEFAULTS = {
  spaces: { active: 'work', list: [{ id: 'work', name: 'Work', d: 1 }, { id: 'study', name: 'Study', d: 1 }, { id: 'personal', name: 'Personal', d: 1 }, { id: 'fun', name: 'Entertainment', d: 1 }], tabs: {}, bm: {}, groups: {}, act: {} },
  history: [], passwords: [], profiles: {}, downloads: [],
  settings: {
    lang: 'ar', theme: 'dark', engine: 'google', engines: [], home: '', bg: 'aurora', showClock: true, showBmBar: true, restore: true,
    suggestHist: true, suggestBm: true, suggestTabs: true, suggestRemote: false,
    sleepMin: 15, sleepExcept: '', shield: true, autoplay: 'block', clipOn: false, dlAsk: false, dlDir: '',
    reader: { size: 19, font: 'serif', width: 720, theme: 'sepia' },
    ai: { provider: 'gemini', model: 'gemini-2.0-flash', endpoint: 'https://api.groq.com/openai/v1/chat/completions' }
  }
};
const allEngines = () => ENGINES.concat(db.settings.engines || []);
const curEngine = () => { const l = allEngines(); return l.find(e => e.id === db.settings.engine) || l[0]; };
const searchUrl = q => curEngine().url.replace('%s', encodeURIComponent(q));

/* ---------- ترجمة رسائل العملية الرئيسية ---------- */
const MT = {
  openTab: ['فتح في تبويب جديد', 'Ouvrir dans un nouvel onglet', 'Open in new tab'],
  openSplit: ['فتح في العرض المقسّم', 'Ouvrir en vue partagée', 'Open in split view'],
  copyLink: ['نسخ الرابط', 'Copier le lien', 'Copy link'],
  searchSel: ['بحث عن التحديد', 'Rechercher la sélection', 'Search for selection'],
  openImg: ['فتح الصورة في تبويب', "Ouvrir l'image dans un onglet", 'Open image in tab'],
  back: ['رجوع', 'Précédent', 'Back'], forward: ['تقدم', 'Suivant', 'Forward'], reload: ['إعادة تحميل', 'Actualiser', 'Reload'], inspect: ['فحص العنصر', 'Inspecter', 'Inspect'],
  allow: ['سماح', 'Autoriser', 'Allow'], deny: ['رفض', 'Refuser', 'Deny'], permAsk: ['يطلب هذا الموقع إذناً', 'Ce site demande une autorisation', 'This site requests permission'],
  aiNoKey: ['أضف مفتاح API من الإعدادات أولاً', "Ajoutez d'abord une clé API dans les paramètres", 'Add an API key in Settings first'],
  cancel: ['إلغاء', 'Annuler', 'Cancel'], continue: ['متابعة', 'Continuer', 'Continue'],
  dlRisk: ['هذا النوع من الملفات قد يضر بجهازك. هل تريد متابعة التنزيل؟', 'Ce type de fichier peut endommager votre appareil. Continuer le téléchargement ?', 'This file type can harm your device. Continue the download?']
};
function T(k) { const a = MT[k]; if (!a) return k; const i = { ar: 0, fr: 1, en: 2 }[db && db.settings && db.settings.lang]; return a[i === undefined ? 0 : i]; }

/* ---------- قاعدة البيانات ---------- */
function loadDB() {
  let raw = {};
  try { raw = JSON.parse(fs.readFileSync(DB_FILE(), 'utf8')); } catch (e) {}
  crashed = raw.running === true;
  db = clone(DEFAULTS);
  Object.keys(raw).forEach(k => { if (k !== 'settings' && k !== 'spaces') db[k] = raw[k]; });
  db.settings = Object.assign({}, DEFAULTS.settings, raw.settings || {});
  db.settings.ai = Object.assign({}, DEFAULTS.settings.ai, (raw.settings && raw.settings.ai) || {});
  db.settings.reader = Object.assign({}, DEFAULTS.settings.reader, (raw.settings && raw.settings.reader) || {});
  if (!Array.isArray(db.settings.engines)) db.settings.engines = [];
  db.spaces = Object.assign(clone(DEFAULTS.spaces), raw.spaces || {});
  ['tabs', 'bm', 'groups', 'act'].forEach(k => { if (!db.spaces[k] || typeof db.spaces[k] !== 'object') db.spaces[k] = {}; });
  if (!Array.isArray(db.spaces.list) || !db.spaces.list.length) db.spaces.list = clone(DEFAULTS.spaces.list);
  if (!db.spaces.list.some(s => s.id === db.spaces.active)) db.spaces.active = db.spaces.list[0].id;
  if (Array.isArray(raw.bookmarks) && !db.spaces.bm.work) db.spaces.bm.work = raw.bookmarks;
  if (Array.isArray(raw.session) && !db.spaces.tabs.work) db.spaces.tabs.work = raw.session;
  db.running = true;
  try { if (db.aiKeyEnc && safeStorage.isEncryptionAvailable()) aiKey = safeStorage.decryptString(Buffer.from(db.aiKeyEnc, 'base64')); } catch (e) { aiKey = ''; }
  (db.downloads || []).forEach(d => dlState.set(d.id, d));
}
function saveNow() { try { const tmp = DB_FILE() + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, DB_FILE()); } catch (e) {} }
function saveDB() { clearTimeout(saveTimer); saveTimer = setTimeout(saveNow, 400); }
function send(ch, d) { if (win && !win.isDestroyed()) win.webContents.send(ch, d); }

/* ---------- الجلسات (Partitions) ---------- */
const okPart = p => typeof p === 'string' && (p === 'seifro-private' || /^persist:sp-[a-z0-9_-]{1,40}$/.test(p));
function ensureSes(p) { const s = session.fromPartition(p); if (!setupDone.has(p)) { setupDone.add(p); setupSession(s, p === 'seifro-private'); } return s; }
function allParts() { const a = ['seifro-private']; db.spaces.list.forEach(s => a.push('persist:sp-' + s.id)); a.push('persist:sp-apps'); return a; }

/* ---------- المتتبعات (Privacy Shield) ---------- */
const TRACK = new Set(['doubleclick.net', 'google-analytics.com', 'googletagmanager.com', 'googlesyndication.com', 'googleadservices.com', 'adservice.google.com', 'facebook.net', 'scorecardresearch.com', 'adnxs.com', 'taboola.com', 'outbrain.com', 'criteo.com', 'criteo.net', 'hotjar.com', 'hotjar.io', 'mixpanel.com', 'segment.io', 'amplitude.com', 'quantserve.com', 'moatads.com', 'adsrvr.org', 'pubmatic.com', 'rubiconproject.com', 'openx.net', 'casalemedia.com', 'bluekai.com', 'krxd.net', 'chartbeat.com', 'fullstory.com', 'mouseflow.com', 'clarity.ms', 'adform.net', 'smartadserver.com', '2mdn.net', 'amazon-adsystem.com', 'ads-twitter.com']);
function isTracker(h) { h = h.toLowerCase(); while (h.indexOf('.') >= 0) { if (TRACK.has(h)) return true; h = h.slice(h.indexOf('.') + 1); } return false; }
function regDom(h) { const p = h.split('.'); if (p.length <= 2) return h; const l = p[p.length - 1], s = p[p.length - 2]; return (l.length === 2 && /^(co|com|org|net|gov|edu|ac)$/.test(s)) ? p.slice(-3).join('.') : p.slice(-2).join('.'); }
function shieldNote(id, host) {
  let m = shieldMap.get(id); if (!m) { m = { n: 0, hosts: new Set() }; shieldMap.set(id, m); }
  m.n++; m.hosts.add(host);
  if (!shieldTimers.has(id)) shieldTimers.set(id, setTimeout(() => { shieldTimers.delete(id); const x = shieldMap.get(id); if (x) send('shield:update', { wcid: id, n: x.n }); }, 300));
}

/* ---------- الأذونات وملفات المواقع ---------- */
const SAFE = ['fullscreen', 'clipboard-sanitized-write', 'pointerLock'];
const ASK = ['media', 'geolocation', 'notifications', 'clipboard-read', 'midi'];
const PMAP = { geolocation: 'geolocation', notifications: 'notifications' };
function permKeys(perm, det) {
  if (perm === 'media') { const mt = (det && det.mediaTypes) || [], k = []; if (mt.includes('video')) k.push('camera'); if (mt.includes('audio')) k.push('mic'); return k.length ? k : ['mic']; }
  return PMAP[perm] ? [PMAP[perm]] : null;
}
function decide(host, keys) {
  const p = (db.profiles[host] && db.profiles[host].perms) || {}; let ask = false;
  for (const k of keys) { if (p[k] === 'block') return 'block'; if (p[k] !== 'allow') ask = true; }
  return ask ? 'ask' : 'allow';
}
function setPerm(host, keys, val) { const pr = db.profiles[host] = db.profiles[host] || {}; pr.perms = pr.perms || {}; keys.forEach(k => { pr.perms[k] = val; }); saveDB(); }

/* ---------- إعداد كل جلسة: UA + أذونات + مانع المتتبعات + تنزيلات ---------- */
function setupSession(ses, priv) {
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|seifro|SEIFRO)\/\S+/gi, ''));
  ses.setPermissionRequestHandler((wc, perm, cb, det) => {
    if (SAFE.includes(perm)) return cb(true);
    if (!ASK.includes(perm)) return cb(false);
    let host = ''; try { host = new URL(det.requestingUrl || wc.getURL()).hostname; } catch (e) { return cb(false); }
    const keys = permKeys(perm, det);
    const d = (keys && !priv) ? decide(host, keys) : 'ask';
    if (d === 'allow') return cb(true);
    if (d === 'block') return cb(false);
    dialog.showMessageBox(win || undefined, { type: 'question', buttons: [T('allow'), T('deny')], defaultId: 1, cancelId: 1, message: host, detail: T('permAsk') + ': ' + (keys ? keys.join(', ') : perm) })
      .then(r => { const ok = r.response === 0; if (keys && !priv) setPerm(host, keys, ok ? 'allow' : 'block'); cb(ok); })
      .catch(() => cb(false));
  });
  ses.setPermissionCheckHandler((wc, perm, origin, det) => {
    if (SAFE.includes(perm)) return true;
    let host = ''; try { host = new URL(origin).hostname; } catch (e) { return false; }
    let keys = null;
    if (perm === 'media') { const mt = det && det.mediaType; keys = mt === 'video' ? ['camera'] : mt === 'audio' ? ['mic'] : ['camera', 'mic']; }
    else if (PMAP[perm]) keys = [PMAP[perm]];
    return !priv && keys ? decide(host, keys) === 'allow' : false;
  });
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] }, (d, cb) => {
    try {
      if (!db.settings.shield || d.resourceType === 'mainFrame' || !d.webContentsId) return cb({});
      const h = new URL(d.url).hostname;
      if (!isTracker(h)) return cb({});
      const wc = webContents.fromId(d.webContentsId);
      const ph = wc ? new URL(wc.getURL()).hostname : '';
      if (ph && regDom(ph) === regDom(h)) return cb({});
      const pr = db.profiles[ph]; if (pr && pr.shield === false) return cb({});
      shieldNote(d.webContentsId, h);
      return cb({ cancel: true });
    } catch (e) { return cb({}); }
  });
  ses.on('will-download', (ev, item) => {
    const id = Date.now().toString(36) + Math.random().toString(16).slice(2, 6);
    const fname = item.getFilename() || 'download', url = item.getURL();
    if (/\.(exe|msi|bat|cmd|scr|vbs|vbe|js|jse|wsf|ps1|jar|com|pif|hta|lnk|reg|dll|apk)$/i.test(fname)) {
      const r = dialog.showMessageBoxSync(win || undefined, { type: 'warning', buttons: [T('cancel'), T('continue')], defaultId: 0, cancelId: 0, message: fname, detail: T('dlRisk') });
      if (r !== 1) { item.cancel(); return; }
    }
    let p = '';
    if (!db.settings.dlAsk) {
      const dir = (db.settings.dlDir && fs.existsSync(db.settings.dlDir)) ? db.settings.dlDir : app.getPath('downloads');
      const ext = path.extname(fname), base = path.basename(fname, ext); let n = 1;
      p = path.join(dir, fname);
      while (fs.existsSync(p)) p = path.join(dir, base + ' (' + (n++) + ')' + ext);
      item.setSavePath(p);
    }
    dlItems.set(id, item);
    const time = Date.now(); let lastB = 0, lastT = Date.now(), speed = 0;
    const info = st => { const sp = item.getSavePath() || p; return { id, name: sp ? path.basename(sp) : fname, path: sp, url, received: item.getReceivedBytes(), total: item.getTotalBytes(), state: st || (item.isPaused() ? 'paused' : 'progressing'), time, speed, resumable: item.canResume() }; };
    const push = st => { const i = info(st); dlState.set(id, i); send('dl:update', i); };
    push();
    item.on('updated', (e2, state) => {
      const now = Date.now(), dt = (now - lastT) / 1000;
      if (dt >= 0.5) { const rb = item.getReceivedBytes(); speed = (rb - lastB) / dt; lastB = rb; lastT = now; }
      push(state === 'interrupted' ? 'interrupted' : null);
    });
    item.once('done', (e2, state) => { speed = 0; push(state); dlItems.delete(id); persistDl(); });
  });
}
function persistDl() { db.downloads = Array.from(dlState.values()).filter(d => d.state !== 'progressing' && d.state !== 'paused').slice(-200); saveDB(); }

/* ---------- أمان WebView + النوافذ المنبثقة + الاختصارات + القائمة ---------- */
app.on('web-contents-created', (ev, contents) => {
  contents.on('will-attach-webview', (e, prefs, params) => {
    delete prefs.preload; delete prefs.preloadURL;
    prefs.nodeIntegration = false; prefs.nodeIntegrationInSubFrames = false;
    prefs.contextIsolation = true; prefs.sandbox = true; prefs.webSecurity = true;
    if (!/^(https?:|about:blank)/i.test(params.src || 'about:blank') || !okPart(params.partition)) { e.preventDefault(); return; }
    ensureSes(params.partition);
  });
  if (contents.getType() !== 'webview') return;
  let log = [];
  contents.setWindowOpenHandler(({ url, disposition }) => {
    const now = Date.now(); log = log.filter(x => now - x < 3000); log.push(now);
    if (log.length > 3) { send('popup:blocked', 1); return { action: 'deny' }; }
    if (/^https?:\/\//i.test(url)) send('tab:open', { url, opener: contents.id, background: disposition === 'background-tab' });
    return { action: 'deny' };
  });
  contents.on('did-start-navigation', (e, url, inPlace, isMain) => { if (isMain && !inPlace) { shieldMap.delete(contents.id); send('shield:update', { wcid: contents.id, n: 0 }); } });
  contents.on('destroyed', () => { shieldMap.delete(contents.id); });
  contents.on('will-navigate', (e, url) => {
    if (/^(https?:|data:|about:)/i.test(url)) return;
    e.preventDefault();
    if (/^(mailto:|tel:)/i.test(url)) shell.openExternal(url);
  });
  contents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    const ctrl = input.control || input.meta, k = String(input.key || '').toLowerCase();
    let a = null;
    if (ctrl && !input.alt) {
      if (k === 't') a = input.shift ? 'restore' : 'newtab';
      else if (k === 'n' && input.shift) a = 'private';
      else if (k === 'k') a = 'cmd';
      else if (k === 'w') a = 'close'; else if (k === 'l') a = 'focusaddr'; else if (k === 'r') a = 'reload';
      else if (k === 'd') a = 'bookmark'; else if (k === 'h') a = 'history'; else if (k === 'j') a = 'downloads';
      else if (k === 'f') a = 'find'; else if (k === 'p') a = 'print';
      else if (k === 'tab') a = input.shift ? 'prevtab' : 'nexttab';
      else if (k === '=' || k === '+') a = 'zoomin'; else if (k === '-') a = 'zoomout'; else if (k === '0') a = 'zoom0';
      else if (/^[1-9]$/.test(k)) a = 'tab' + k;
    } else if (k === 'f5') a = 'reload';
    else if (k === 'f12') a = 'devtools';
    else if (input.alt && k === 'arrowleft') a = 'back';
    else if (input.alt && k === 'arrowright') a = 'forward';
    else if (k === 'escape') { send('shortcut', 'esc'); return; }
    if (a) { e.preventDefault(); send('shortcut', a); }
  });
  contents.on('context-menu', (e, p) => {
    const items = [];
    if (p.linkURL) items.push({ label: T('openTab'), click: () => send('tab:open', { url: p.linkURL, opener: contents.id }) }, { label: T('openSplit'), click: () => send('tab:open', { url: p.linkURL, opener: contents.id, split: true }) }, { label: T('copyLink'), click: () => clipboard.writeText(p.linkURL) }, { type: 'separator' });
    if (p.mediaType === 'image' && p.srcURL && /^https?:/i.test(p.srcURL)) items.push({ label: T('openImg'), click: () => send('tab:open', { url: p.srcURL, opener: contents.id }) });
    if (p.isEditable) items.push({ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' });
    else if (p.selectionText) items.push({ role: 'copy' }, { label: T('searchSel'), click: () => send('tab:open', { url: searchUrl(p.selectionText.slice(0, 200)), opener: contents.id }) });
    items.push({ type: 'separator' },
      { label: T('back'), enabled: contents.canGoBack(), click: () => contents.goBack() },
      { label: T('forward'), enabled: contents.canGoForward(), click: () => contents.goForward() },
      { label: T('reload'), click: () => contents.reload() },
      { type: 'separator' }, { label: T('inspect'), click: () => contents.inspectElement(p.x, p.y) });
    Menu.buildFromTemplate(items).popup({ window: win || undefined });
  });
});

/* ---------- IPC: البيانات ---------- */
ipcMain.handle('db:get', (e, k) => {
  if (k === 'settings' || k === 'history' || k === 'spaces') return clone(db[k]);
  if (k === 'engines') return allEngines().map(x => ({ id: x.id, name: x.name, url: x.url, home: x.home }));
  if (k === 'meta') return { crashed };
  return null;
});
ipcMain.handle('db:set', (e, k, v) => {
  if (k !== 'settings' || !v || typeof v !== 'object') return false;
  const s = db.settings;
  ['lang', 'theme', 'engine', 'home', 'bg', 'autoplay', 'dlDir', 'sleepExcept'].forEach(f => { if (typeof v[f] === 'string') s[f] = v[f].slice(0, 500); });
  ['showClock', 'showBmBar', 'suggestHist', 'suggestBm', 'suggestTabs', 'suggestRemote', 'shield', 'clipOn', 'dlAsk', 'restore'].forEach(f => { if (typeof v[f] === 'boolean') s[f] = v[f]; });
  if (typeof v.sleepMin === 'number') s.sleepMin = Math.max(0, Math.min(1440, Math.round(v.sleepMin)));
  if (Array.isArray(v.engines)) s.engines = v.engines.filter(x => x && typeof x.name === 'string' && typeof x.url === 'string' && /^https?:\/\/.+%s/.test(x.url)).slice(0, 10).map(x => { let home = ''; try { home = new URL(x.url.replace('%s', 'x')).origin; } catch (_) {} return { id: String(x.id || ('c' + Date.now().toString(36))).replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || ('c' + Date.now().toString(36)), name: x.name.slice(0, 40), url: x.url.slice(0, 300), home, sug: '' }; });
  if (v.reader && typeof v.reader === 'object') {
    const r = v.reader;
    if (typeof r.size === 'number') s.reader.size = Math.max(12, Math.min(40, r.size));
    if (['serif', 'sans', 'arabic', 'mono'].includes(r.font)) s.reader.font = r.font;
    if (typeof r.width === 'number') s.reader.width = Math.max(400, Math.min(1200, r.width));
    if (['light', 'sepia', 'dark'].includes(r.theme)) s.reader.theme = r.theme;
  }
  if (v.ai && typeof v.ai === 'object') ['provider', 'model', 'endpoint'].forEach(f => { if (typeof v.ai[f] === 'string') s.ai[f] = v.ai[f].slice(0, 300); });
  if (!['allow', 'block'].includes(s.autoplay)) s.autoplay = 'block';
  if (!allEngines().some(x => x.id === s.engine)) s.engine = 'google';
  applyClip(); saveDB(); return true;
});
ipcMain.handle('space:save', (e, id, d) => {
  if (typeof id !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(id) || !d || typeof d !== 'object') return false;
  const S = db.spaces;
  if (Array.isArray(d.tabs)) S.tabs[id] = d.tabs.filter(t => t && /^https?:/i.test(t.url)).slice(0, 100).map(t => ({ url: String(t.url).slice(0, 2000), title: String(t.title || '').slice(0, 200), pinned: !!t.pinned, group: typeof t.group === 'string' ? t.group.slice(0, 30) : null }));
  if (Array.isArray(d.bm)) S.bm[id] = d.bm.filter(b => b && typeof b.url === 'string').slice(0, 2000).map(b => ({ url: b.url.slice(0, 2000), title: String(b.title || '').slice(0, 200), ts: b.ts || Date.now() }));
  if (d.groups && typeof d.groups === 'object') { const g = {}; Object.keys(d.groups).slice(0, 30).forEach(c => { const o = d.groups[c] || {}; g[String(c).slice(0, 30)] = { name: String(o.name || '').slice(0, 40), collapsed: !!o.collapsed }; }); S.groups[id] = g; }
  if (typeof d.act === 'number') S.act[id] = Math.max(0, Math.floor(d.act));
  saveDB(); return true;
});
ipcMain.handle('space:meta', (e, list, active) => {
  if (!Array.isArray(list) || !list.length) return false;
  db.spaces.list = list.slice(0, 30).map(s => ({ id: String(s.id).replace(/[^a-z0-9_-]/gi, '').slice(0, 40), name: String(s.name || '').slice(0, 40), d: s.d ? 1 : 0 })).filter(s => s.id);
  if (db.spaces.list.some(s => s.id === active)) db.spaces.active = active;
  saveDB(); return true;
});
ipcMain.handle('space:delete', async (e, id) => {
  if (typeof id !== 'string' || !/^[a-z0-9_-]{1,40}$/.test(id)) return false;
  ['tabs', 'bm', 'groups', 'act'].forEach(k => { delete db.spaces[k][id]; });
  try { await ensureSes('persist:sp-' + id).clearStorageData(); } catch (err) {}
  saveDB(); return true;
});
ipcMain.handle('history:add', (e, h) => {
  if (!h || !/^https?:/i.test(h.url)) return;
  const i = db.history.findIndex(x => x.url === h.url); let n = 1;
  if (i >= 0) { n = (db.history[i].n || 1) + (h.titleOnly ? 0 : 1); db.history.splice(i, 1); }
  db.history.unshift({ url: h.url, title: String(h.title || '').slice(0, 200), ts: Date.now(), n });
  if (db.history.length > 5000) db.history.length = 5000;
  saveDB();
});
ipcMain.handle('history:del', (e, url) => { db.history = db.history.filter(x => x.url !== url); saveDB(); return true; });
ipcMain.handle('history:clear', () => { db.history = []; saveDB(); return true; });
ipcMain.handle('clip:write', (e, t) => { clipboard.writeText(String(t).slice(0, 5000)); return true; });

/* كلمات المرور (مشفّرة بـ safeStorage) */
ipcMain.handle('pw:list', () => db.passwords.map(p => ({ id: p.id, site: p.site, user: p.user })));
ipcMain.handle('pw:add', (e, p) => {
  if (!safeStorage.isEncryptionAvailable()) return { error: 'Encryption unavailable' };
  if (!p || !p.site || !p.pass) return { error: 'Missing fields' };
  db.passwords.push({ id: Date.now().toString(36) + Math.random().toString(16).slice(2, 6), site: String(p.site).slice(0, 200), user: String(p.user || '').slice(0, 200), enc: safeStorage.encryptString(String(p.pass)).toString('base64') });
  saveDB(); return { ok: true };
});
ipcMain.handle('pw:del', (e, id) => { db.passwords = db.passwords.filter(p => p.id !== id); saveDB(); return true; });
ipcMain.handle('pw:copy', (e, id) => {
  const p = db.passwords.find(x => x.id === id); if (!p) return { error: 'Not found' };
  try {
    const pw = safeStorage.decryptString(Buffer.from(p.enc, 'base64'));
    lastClip = pw; clipboard.writeText(pw);
    setTimeout(() => { try { if (clipboard.readText() === pw) clipboard.clear(); } catch (_) {} }, 20000);
    return { ok: true };
  } catch (err) { return { error: 'Decrypt failed' }; }
});

/* الكوكيز والبيانات وملفات المواقع */
ipcMain.handle('cookies:list', async (e, url, part) => { try { if (!okPart(part)) return []; return (await ensureSes(part).cookies.get({ url })).map(c => ({ name: c.name, domain: c.domain })); } catch (err) { return []; } });
ipcMain.handle('cookies:remove', async (e, url, name, part) => { try { if (okPart(part)) await ensureSes(part).cookies.remove(url, name); } catch (err) {} return true; });
ipcMain.handle('site:clear', async (e, part, origin) => {
  try { if (!okPart(part) || !/^https?:\/\//i.test(origin)) return false; const s = ensureSes(part); await s.clearStorageData({ origin }); const cs = await s.cookies.get({ url: origin }); for (const c of cs) await s.cookies.remove(origin, c.name); return true; } catch (err) { return false; }
});
ipcMain.handle('data:clear', async () => {
  for (const p of allParts()) { try { const s = ensureSes(p); await s.clearStorageData(); await s.clearCache(); } catch (err) {} }
  db.history = []; saveDB(); return true;
});
ipcMain.handle('prof:list', () => clone(db.profiles));
ipcMain.handle('prof:set', (e, host, p) => {
  if (typeof host !== 'string' || !/^[a-z0-9.:\-\[\]]{1,253}$/i.test(host) || !p || typeof p !== 'object') return false;
  const pr = db.profiles[host] = db.profiles[host] || {};
  if (p.perms && typeof p.perms === 'object') {
    pr.perms = pr.perms || {};
    ['camera', 'mic', 'geolocation', 'notifications'].forEach(k => { const v = p.perms[k]; if (v === 'ask') delete pr.perms[k]; else if (v === 'allow' || v === 'block') pr.perms[k] = v; });
  }
  if (typeof p.zoom === 'number') pr.zoom = Math.max(-3, Math.min(5, p.zoom));
  if (['default', 'allow', 'block'].includes(p.autoplay)) pr.autoplay = p.autoplay;
  if (typeof p.shield === 'boolean') pr.shield = p.shield;
  saveDB(); return true;
});
ipcMain.handle('prof:reset', (e, host) => { delete db.profiles[host]; saveDB(); return true; });
ipcMain.handle('shield:get', (e, id) => { const m = shieldMap.get(id); return { n: m ? m.n : 0, hosts: m ? Array.from(m.hosts).slice(0, 12) : [] }; });

/* اقتراحات البحث عن بُعد (معطّلة افتراضياً) */
function httpJson(url, headers, body, method) {
  return new Promise((resolve, reject) => {
    const req = net.request({ method: method || 'POST', url });
    Object.keys(headers || {}).forEach(h => req.setHeader(h, headers[h]));
    const timer = setTimeout(() => { try { req.abort(); } catch (_) {} reject(new Error('Timeout')); }, 60000);
    req.on('response', r => { let d = ''; r.on('data', c => d += c); r.on('end', () => { clearTimeout(timer); let j = null; try { j = JSON.parse(d); } catch (_) {} resolve({ status: r.statusCode, json: j }); }); });
    req.on('error', err => { clearTimeout(timer); reject(err); });
    if (body) req.write(body); req.end();
  });
}
ipcMain.handle('sugg:remote', async (e, q) => {
  try {
    const en = curEngine();
    if (!db.settings.suggestRemote || !en.sug || typeof q !== 'string' || !q.trim()) return [];
    const r = await httpJson(en.sug.replace('%s', encodeURIComponent(q.slice(0, 100))), {}, null, 'GET');
    return r.json && Array.isArray(r.json[1]) ? r.json[1].slice(0, 6).map(String) : [];
  } catch (err) { return []; }
});

/* أدوات التبويب */
function wcOf(id) { const c = webContents.fromId(id); if (!c || c.getType() !== 'webview') throw new Error('Invalid tab'); return c; }
ipcMain.handle('tab:pdf', async (e, id) => {
  try {
    const buf = await wcOf(id).printToPDF({ printBackground: true });
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), 'seifro-' + Date.now() + '.pdf'), filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    fs.writeFileSync(r.filePath, buf); return { ok: true };
  } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('tab:devtools', (e, id) => { try { wcOf(id).openDevTools({ mode: 'detach' }); } catch (err) {} return true; });

/* Smart Capture */
ipcMain.handle('cap:data', async (e, id, full) => {
  try {
    const c = wcOf(id); let png = null, isFull = false;
    if (full) {
      try {
        c.debugger.attach('1.3');
        const m = await c.debugger.sendCommand('Page.getLayoutMetrics');
        const cs = m.cssContentSize || m.contentSize;
        const r = await c.debugger.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: Math.ceil(cs.width), height: Math.min(Math.ceil(cs.height), 16000), scale: 1 } });
        png = Buffer.from(r.data, 'base64'); isFull = true;
      } catch (_) { png = null; }
      finally { try { c.debugger.detach(); } catch (_) {} }
    }
    if (!png) png = (await c.capturePage()).toPNG();
    return { data: 'data:image/png;base64,' + png.toString('base64'), full: isFull };
  } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('cap:save', async (e, dataUrl, fmt) => {
  try {
    const m = /^data:image\/(png|jpeg|webp);base64,(.+)$/.exec(String(dataUrl));
    if (!m) return { error: 'Bad image' };
    const ext = ['png', 'jpg', 'webp'].includes(fmt) ? fmt : 'png';
    const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('pictures'), 'seifro-' + Date.now() + '.' + ext), filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (r.canceled || !r.filePath) return { ok: false };
    fs.writeFileSync(r.filePath, Buffer.from(m[2], 'base64')); return { ok: true };
  } catch (err) { return { error: String(err.message || err) }; }
});
ipcMain.handle('cap:clip', (e, dataUrl) => { try { clipboard.writeImage(nativeImage.createFromDataURL(String(dataUrl))); return true; } catch (err) { return false; } });

/* المفضلة: استيراد/تصدير */
ipcMain.handle('bm:export', async (e, list) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: 'seifro-bookmarks.json', filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  fs.writeFileSync(r.filePath, JSON.stringify(Array.isArray(list) ? list : [], null, 2)); return { ok: true };
});
ipcMain.handle('bm:import', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePaths[0]) return { list: [] };
  try { const arr = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); return { list: Array.isArray(arr) ? arr.filter(b => b && typeof b.url === 'string' && /^https?:/i.test(b.url)).map(b => ({ url: b.url, title: String(b.title || '').slice(0, 200), ts: Date.now() })) : [] }; } catch (err) { return { list: [] }; }
});

/* مركز التنزيلات */
ipcMain.handle('dl:list', () => Array.from(dlState.values()));
ipcMain.handle('dl:chooseDir', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { dir: '' };
  db.settings.dlDir = r.filePaths[0]; saveDB(); return { dir: r.filePaths[0] };
});
ipcMain.handle('dl:clearDone', () => { Array.from(dlState.keys()).forEach(k => { const d = dlState.get(k); if (d.state !== 'progressing' && d.state !== 'paused') dlState.delete(k); }); persistDl(); return true; });
ipcMain.handle('dl:action', (e, id, act) => {
  const it = dlItems.get(id), info = dlState.get(id);
  try {
    if (act === 'pause' && it) it.pause();
    else if (act === 'resume' && it && it.canResume()) it.resume();
    else if (act === 'cancel' && it) it.cancel();
    else if (act === 'open' && info && info.path) shell.openPath(info.path);
    else if (act === 'show' && info && info.path) shell.showItemInFolder(info.path);
    else if (act === 'remove') { dlState.delete(id); dlItems.delete(id); persistDl(); }
  } catch (err) {}
  return true;
});

/* الملاحظات (مشفّرة محلياً عند توفر safeStorage) */
function loadNotes() {
  try { if (db.notesEnc && safeStorage.isEncryptionAvailable()) return JSON.parse(safeStorage.decryptString(Buffer.from(db.notesEnc, 'base64'))); } catch (e) {}
  return Array.isArray(db.notes) ? db.notes : [];
}
ipcMain.handle('notes:get', () => loadNotes());
ipcMain.handle('notes:set', (e, arr) => {
  if (!Array.isArray(arr)) return false;
  const clean = arr.slice(0, 500).map(n => ({ id: String(n.id).slice(0, 30), text: String(n.text || '').slice(0, 50000), url: /^https?:/i.test(n.url || '') ? String(n.url).slice(0, 2000) : '', ts: +n.ts || Date.now() }));
  try { if (safeStorage.isEncryptionAvailable()) { db.notesEnc = safeStorage.encryptString(JSON.stringify(clean)).toString('base64'); delete db.notes; } else { db.notes = clean; delete db.notesEnc; } } catch (err) { db.notes = clean; }
  saveDB(); return true;
});
ipcMain.handle('notes:export', async () => {
  const arr = loadNotes();
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(app.getPath('documents'), 'seifro-notes.md'), filters: [{ name: 'Markdown', extensions: ['md'] }, { name: 'Text', extensions: ['txt'] }, { name: 'JSON', extensions: ['json'] }] });
  if (r.canceled || !r.filePath) return { ok: false };
  const ext = path.extname(r.filePath).toLowerCase();
  const out = ext === '.json' ? JSON.stringify(arr, null, 2) : arr.map(n => (ext === '.md' ? '## ' : '') + (n.text.split('\n')[0] || 'Note') + '\n' + (n.url ? n.url + '\n' : '') + '\n' + n.text + '\n\n---\n').join('\n');
  fs.writeFileSync(r.filePath, out); return { ok: true };
});

/* سجل النسخ (في الذاكرة فقط، اختياري) */
function looksSensitive(t) {
  return /^\d[\d -]{12,22}\d$/.test(t) || /^[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/.test(t) || /^(sk-|AIza|ghp_|xox[bp]-|AKIA)/.test(t) || /^(?=\S{12,64}$)(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).*$/.test(t);
}
function clipStart() {
  if (clipTimer) return;
  try { lastClip = clipboard.readText(); } catch (_) {}
  clipTimer = setInterval(() => {
    try {
      const t = clipboard.readText();
      if (t === lastClip) return;
      lastClip = t;
      if (t && !looksSensitive(t)) { clipHist = clipHist.filter(x => x.t !== t); clipHist.unshift({ t: t.slice(0, 2000), ts: Date.now() }); if (clipHist.length > 100) clipHist.length = 100; send('clip:update', 1); }
    } catch (_) {}
  }, 800);
}
function clipStop() { clearInterval(clipTimer); clipTimer = null; }
function applyClip() { if (db.settings.clipOn) clipStart(); else { clipStop(); clipHist = []; } }
ipcMain.handle('clip:list', () => clipHist.slice());
ipcMain.handle('clip:del', (e, ts) => { clipHist = clipHist.filter(x => x.ts !== ts); return true; });
ipcMain.handle('clip:clear', () => { clipHist = []; return true; });
ipcMain.handle('clip:copy', (e, t) => { const s = String(t).slice(0, 5000); lastClip = s; clipboard.writeText(s); return true; });

/* مراقب الأداء (أرقام حقيقية من Electron) */
ipcMain.handle('perf:get', (e, ids) => {
  const m = app.getAppMetrics(), byPid = {}; let tm = 0, cpu = 0;
  m.forEach(x => { byPid[x.pid] = x; tm += x.memory.workingSetSize; cpu += x.cpu.percentCPUUsage; });
  const tabs = {};
  (ids || []).forEach(id => { try { const c = webContents.fromId(id); if (c) { const x = byPid[c.getOSProcessId()]; if (x) tabs[id] = { pid: x.pid, mem: x.memory.workingSetSize, cpu: x.cpu.percentCPUUsage }; } } catch (_) {} });
  return { tabs, totalMem: tm, cpu, sysTotal: os.totalmem(), sysFree: os.freemem(), procs: m.map(x => ({ pid: x.pid, type: x.type, name: x.name || '', mem: x.memory.workingSetSize, cpu: x.cpu.percentCPUUsage })).sort((a, b) => b.mem - a.mem).slice(0, 8) };
});

/* SEIFRO AI: المفتاح يبقى في العملية الرئيسية */
ipcMain.handle('ai:status', () => ({ configured: !!aiKey }));
ipcMain.handle('ai:config', (e, c) => {
  if (c && typeof c.key === 'string' && c.key.trim()) {
    aiKey = c.key.trim();
    try { if (safeStorage.isEncryptionAvailable()) db.aiKeyEnc = safeStorage.encryptString(aiKey).toString('base64'); } catch (err) {}
    saveDB();
  }
  return { configured: !!aiKey };
});
ipcMain.handle('ai:ask', async (e, req) => {
  try {
    if (!aiKey) return { error: T('aiNoKey') };
    const cfg = db.settings.ai;
    const msgs = ((req && req.messages) || []).filter(m => m && (m.role === 'user' || m.role === 'assistant')).map(m => ({ role: m.role, content: String(m.content).slice(0, 8000) }));
    if (!msgs.length) return { error: 'Empty' };
    if (req.context) { const l = msgs[msgs.length - 1]; l.content += '\n\n[Page content]\n' + String(req.context).slice(0, 12000); }
    const SYS = 'You are SEIFRO AI, the assistant built into the SEIFRO browser. Reply in the same language as the user. Be concise and accurate.';
    if (cfg.provider === 'gemini') {
      const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(cfg.model) + ':generateContent';
      const body = JSON.stringify({ systemInstruction: { parts: [{ text: SYS }] }, contents: msgs.map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })) });
      const r = await httpJson(url, { 'Content-Type': 'application/json', 'x-goog-api-key': aiKey }, body);
      const cand = r.json && r.json.candidates && r.json.candidates[0];
      const txt = cand && cand.content && cand.content.parts && cand.content.parts.map(p => p.text || '').join('');
      if (!txt) return { error: (r.json && r.json.error && r.json.error.message) || ('HTTP ' + r.status) };
      return { text: txt };
    }
    if (!/^https:\/\//i.test(cfg.endpoint)) return { error: 'Endpoint must be https' };
    const body = JSON.stringify({ model: cfg.model, messages: [{ role: 'system', content: SYS }].concat(msgs) });
    const r = await httpJson(cfg.endpoint, { 'Content-Type': 'application/json', Authorization: 'Bearer ' + aiKey }, body);
    const ch = r.json && r.json.choices && r.json.choices[0];
    const txt = ch && ch.message && ch.message.content;
    if (!txt) return { error: (r.json && r.json.error && (r.json.error.message || r.json.error)) || ('HTTP ' + r.status) };
    return { text: String(txt) };
  } catch (err) { return { error: String(err.message || err) }; }
});

/* ---------- preload (يُكتب تلقائياً) ---------- */
const PRELOAD_SRC = String.raw`
const { contextBridge, ipcRenderer } = require('electron');
const INV = ['db:get','db:set','space:save','space:meta','space:delete','history:add','history:del','history:clear','clip:write','pw:list','pw:add','pw:del','pw:copy','cookies:list','cookies:remove','data:clear','site:clear','prof:list','prof:set','prof:reset','shield:get','sugg:remote','tab:pdf','tab:devtools','cap:data','cap:save','cap:clip','bm:export','bm:import','dl:list','dl:chooseDir','dl:clearDone','dl:action','notes:get','notes:set','notes:export','clip:list','clip:del','clip:clear','clip:copy','perf:get','ai:status','ai:config','ai:ask'];
const ON = ['tab:open','shortcut','popup:blocked','dl:update','shield:update','clip:update'];
contextBridge.exposeInMainWorld('seifro', {
  invoke: (c, ...a) => INV.includes(c) ? ipcRenderer.invoke(c, ...a) : Promise.reject(new Error('blocked')),
  on: (c, cb) => { if (ON.includes(c)) ipcRenderer.on(c, (_e, d) => cb(d)); }
});
`;

/* ---------- واجهة SEIFRO (HTML + CSS + JS) ---------- */
const HTML = String.raw`<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>SEIFRO</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
:root{--dir:ltr}
[data-theme=dark]{--bg:#14161a;--bg2:#1b1e24;--bg3:#262b34;--fg:#e8ecf2;--mut:#8b94a3;--acc:#5b9dff;--bd:#2c323d;--glass:rgba(32,36,44,.78);--sub:#7aaeff;--pathc:#9ec4ff}
[data-theme=light]{--bg:#e9edf4;--bg2:#ffffff;--bg3:#e7ebf2;--fg:#1d2430;--mut:#667085;--acc:#2f7bff;--bd:#d6dbe5;--glass:rgba(255,255,255,.8);--sub:#5a8bd8;--pathc:#5b86c9}
*{box-sizing:border-box}
html,body{margin:0;height:100%;overflow:hidden;background:var(--bg);color:var(--fg);font:14px 'Segoe UI',Tahoma,Arial,sans-serif}
button{font:inherit;color:inherit;background:transparent;border:0;border-radius:8px;cursor:pointer;padding:6px 9px}
button:hover{background:var(--bg3)}
button:disabled{opacity:.35;cursor:default}
input,select,textarea{font:inherit;color:var(--fg);background:var(--bg3);border:1px solid var(--bd);border-radius:8px;padding:6px 9px;outline:0}
input:focus,select:focus,textarea:focus{border-color:var(--acc)}
[hidden]{display:none!important}
#app{display:flex;flex-direction:column;height:100%}
#tabbar{display:flex;align-items:flex-end;gap:4px;padding:6px 8px 0;direction:ltr}
#bSpace{margin-bottom:4px;white-space:nowrap;background:var(--bg3);max-width:150px;overflow:hidden;text-overflow:ellipsis}
#tabs{display:flex;flex:1;min-width:0;gap:2px;overflow-x:auto;overflow-y:hidden}
#tabs::-webkit-scrollbar{height:3px}#tabs::-webkit-scrollbar-thumb{background:var(--bd)}
.tab{position:relative;display:flex;align-items:center;gap:6px;flex:0 0 auto;width:170px;min-width:110px;height:34px;padding:0 8px;border-radius:10px 10px 0 0;color:var(--mut);border-top:3px solid transparent;overflow:hidden;cursor:default;user-select:none}
.tab:hover{background:var(--bg3)}
.tab.active{background:var(--bg2);color:var(--fg)}
.tab.insplit{box-shadow:inset 0 -2px var(--acc)}
.tab.pinned{width:46px;min-width:46px;justify-content:center}
.tab.pinned .tt,.tab.pinned .x{display:none}
.tab.priv{box-shadow:inset 0 -2px #9b6bff}
.tab.sleep{opacity:.6}
.tab .tt{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tab .x{padding:0 5px;border-radius:50%;opacity:.6;font-size:11px}
.tab img{width:16px;height:16px;border-radius:3px}
.gchip{align-self:center;padding:2px 9px;border-radius:10px;color:#111;font-size:12px;cursor:pointer;margin:0 2px;white-space:nowrap;flex:none}
.spin{width:14px;height:14px;border:2px solid var(--bd);border-top-color:var(--acc);border-radius:50%;animation:sp .8s linear infinite;flex:none}
@keyframes sp{to{transform:rotate(360deg)}}
#toolbar{display:flex;align-items:center;gap:4px;padding:6px 8px;background:var(--bg2);direction:ltr;border-bottom:1px solid var(--bd)}
#addrWrap{position:relative;flex:1;display:flex;align-items:center;height:36px;padding:0 6px;border-radius:18px;background:var(--bg3);border:1px solid transparent;min-width:120px}
#addrWrap:focus-within{border-color:var(--acc)}
#lock{width:28px;text-align:center;flex:none;font-size:13px;cursor:pointer}
#lock.secure{color:#4cd08a}#lock.warn{color:#ffb44c}#lock.danger{color:#ff6b6b}
.field{position:relative;flex:1;height:100%;min-width:0}
#hlBox{position:absolute;inset:0;overflow:hidden;pointer-events:none}
#hl,#addr{font:14px/34px 'Segoe UI',Tahoma,Arial,sans-serif;letter-spacing:0;padding:0 6px;white-space:pre}
#hl{position:absolute;left:0;top:0;height:100%}
#addr{position:absolute;inset:0;width:100%;height:100%;background:transparent;border:0;border-radius:0;color:transparent;caret-color:var(--fg);direction:ltr;text-align:left}
#addr::selection{background:rgba(91,157,255,.4);color:transparent}
#addr::placeholder{color:var(--mut)}
.c-txt{color:var(--fg)}.c-sch{color:var(--mut)}.c-sub{color:var(--mut)}.c-dom{color:var(--acc);font-weight:700}.c-port{color:var(--mut)}.c-path{color:var(--pathc)}
#shN{position:absolute;margin:-14px 0 0 14px;background:var(--acc);color:#fff;border-radius:8px;font-size:10px;padding:0 4px;pointer-events:none}
#sugg{position:absolute;top:42px;left:0;right:0;background:var(--bg2);border:1px solid var(--bd);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.35);z-index:50;overflow:hidden;padding:4px}
.si{display:flex;gap:8px;align-items:center;padding:7px 10px;border-radius:8px;cursor:pointer}
.si.sel,.si:hover{background:var(--bg3)}
.si .u{color:var(--mut);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.si .t1{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#warnbar{display:flex;align-items:center;gap:8px;padding:6px 12px;background:#5a2a2a;color:#ffd9d9;direction:var(--dir)}
#warnbar span{flex:1}
#bmbar{display:flex;gap:4px;padding:3px 8px;background:var(--bg2);border-bottom:1px solid var(--bd);direction:ltr;overflow:hidden}
.chip{display:flex;align-items:center;gap:5px;max-width:160px;padding:3px 9px;font-size:12px;border-radius:12px;cursor:pointer;white-space:nowrap}
.chip:hover{background:var(--bg3)}
.chip span{overflow:hidden;text-overflow:ellipsis}
#findbar{display:flex;gap:6px;align-items:center;padding:6px 10px;background:var(--bg2);border-bottom:1px solid var(--bd)}
#main{display:flex;flex:1;min-height:0;direction:ltr}
#rail{display:flex;flex-direction:column;gap:2px;width:52px;padding:8px 6px;background:var(--bg);transition:width .18s;overflow:hidden}
#rail.wide{width:150px}
.rb{display:flex;align-items:center;gap:10px;width:100%;text-align:start;white-space:nowrap;overflow:hidden}
.rb .ic{width:28px;text-align:center;flex:none;font-size:16px}
#rail:not(.wide) .lb{display:none}
.grow{flex:1;min-width:0}
#content{position:relative;flex:1;min-width:0;background:var(--bg2)}
#views{position:absolute;inset:0}
#views webview{position:absolute;left:0;top:0;width:100%;height:100%;display:none}
#views webview.active{display:flex}
#views webview.focused{outline:2px solid var(--acc);outline-offset:-2px}
#splitbar{position:absolute;z-index:6;background:var(--bd)}
#splitbar:hover{background:var(--acc)}
#splitbar.v{cursor:col-resize;width:6px;top:0;bottom:0}
#splitbar.h{cursor:row-resize;height:6px;left:0;right:0}
#dragShield{position:absolute;inset:0;z-index:30}
#newtab{position:absolute;inset:0;z-index:5;overflow:auto;direction:var(--dir)}
.bg-aurora{background:radial-gradient(900px 500px at 15% 10%,rgba(91,157,255,.28),transparent),radial-gradient(800px 500px at 90% 95%,rgba(155,107,255,.22),transparent),var(--bg)}
.bg-graphite{background:linear-gradient(160deg,var(--bg3),var(--bg))}
.bg-ocean{background:linear-gradient(160deg,#0d2b45,#0b1220 70%)}
.bg-sunset{background:linear-gradient(160deg,#3b1d3f,#1c1426 60%,#2a1a14)}
.bg-plain{background:var(--bg)}
.ntbox{max-width:760px;margin:0 auto;padding:60px 20px 40px;text-align:center}
.logo{font-size:52px;font-weight:800;letter-spacing:6px;background:linear-gradient(90deg,var(--acc),#9b6bff);-webkit-background-clip:text;background-clip:text;color:transparent}
.tag{color:var(--mut);margin-bottom:22px}
.greet{font-size:22px}.date{color:var(--mut);margin:4px 0 18px}
.ntsearch{width:100%;max-width:560px;height:48px;border-radius:24px;padding:0 20px;font-size:16px;background:var(--glass)}
.tiles{display:flex;flex-wrap:wrap;gap:12px;justify-content:center;margin-top:28px}
.tile{width:96px;padding:12px 6px;border-radius:14px;background:var(--glass);cursor:pointer}
.tile:hover{background:var(--bg3)}
.tl{width:42px;height:42px;line-height:42px;margin:0 auto 6px;border-radius:12px;background:var(--acc);color:#fff;font-weight:700;font-size:18px}
.tn{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.widget{display:inline-block;margin-top:24px;padding:12px 20px;border-radius:14px;background:var(--glass);font-size:20px}
.apps{display:flex;gap:10px;justify-content:center;margin-top:22px;flex-wrap:wrap}
.apps button{background:var(--glass);padding:10px 18px;border-radius:12px}
#lpv{position:absolute;left:10px;bottom:10px;z-index:15;max-width:440px;padding:10px 12px;border-radius:12px;background:var(--glass);backdrop-filter:blur(12px);border:1px solid var(--bd);box-shadow:0 10px 28px rgba(0,0,0,.35);direction:ltr}
.lpd{word-break:break-all;font-size:13px;margin:4px 0}.lpw{color:#ffb44c;font-size:12px;margin:4px 0}
#drawer{width:380px;display:flex;flex-direction:column;background:var(--bg2);border-left:1px solid var(--bd);direction:var(--dir)}
#dhead{display:flex;align-items:center;justify-content:space-between;padding:10px 12px}
#dnav{display:flex;flex-wrap:wrap;gap:2px;padding:0 8px 6px;border-bottom:1px solid var(--bd)}
#dnav button.on{background:var(--bg3);color:var(--acc)}
#dbody{flex:1;min-height:0;position:relative}
.panel{position:absolute;inset:0;overflow:auto;padding:10px 12px}
#p-app{padding:0}#appHost{height:100%}
.list{display:flex;flex-direction:column;gap:4px}
.row{display:flex;align-items:center;gap:6px;padding:7px 8px;border-radius:10px;background:var(--bg3)}
.row.sel{outline:1px solid var(--acc)}
.row.col{flex-direction:column;align-items:stretch}
.row .grow{cursor:pointer}
.r1{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.r2{color:var(--mut);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pb{height:5px;border-radius:3px;background:var(--bd);overflow:hidden}.pb i{display:block;height:100%;background:var(--acc)}
.acts{display:flex;gap:4px;flex-wrap:wrap;margin-top:4px}
.empty{color:var(--mut);text-align:center;padding:24px 0}
.bar{display:flex;gap:6px;margin-bottom:8px}.bar input{flex:1;min-width:0}
label{display:flex;flex-direction:column;gap:4px;margin-bottom:10px;color:var(--mut);font-size:12px}
label.inline{flex-direction:row;align-items:center;gap:8px}
h4{margin:14px 0 8px;color:var(--acc)}
#aiLog{display:flex;flex-direction:column;gap:8px;height:calc(100% - 130px);overflow:auto;margin-bottom:8px}
.msg{padding:8px 12px;border-radius:12px;max-width:92%;white-space:pre-wrap;word-break:break-word;line-height:1.5}
.msg.user{align-self:flex-end;background:var(--acc);color:#fff}
.msg.assistant{align-self:flex-start;background:var(--bg3)}
.msg.sys{align-self:center;color:var(--mut);font-size:12px}
#aiTools{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px}
#aiRow{display:flex;gap:6px}#aiRow textarea{flex:1;resize:none}
#nText{width:100%;resize:vertical;margin:8px 0}
#ctxBg{position:fixed;inset:0;z-index:99}
#ctx{position:fixed;z-index:100;min-width:200px;max-height:80vh;overflow:auto;padding:5px;background:var(--bg2);border:1px solid var(--bd);border-radius:12px;box-shadow:0 12px 32px rgba(0,0,0,.4);direction:var(--dir)}
.mi{display:block;width:100%;text-align:start;border-radius:8px}
.sep{height:1px;background:var(--bd);margin:4px 2px}
#toast{position:fixed;bottom:22px;left:50%;transform:translateX(-50%);z-index:300;padding:9px 18px;border-radius:20px;background:var(--glass);border:1px solid var(--bd);backdrop-filter:blur(10px)}
.modal{position:fixed;inset:0;z-index:150;background:rgba(0,0,0,.45);display:flex;align-items:flex-start;justify-content:center;padding-top:12vh;direction:var(--dir)}
.mbox{width:min(560px,92vw);background:var(--bg2);border:1px solid var(--bd);border-radius:16px;padding:12px;box-shadow:0 20px 50px rgba(0,0,0,.5)}
#cmdI,#dlgI{width:100%;height:42px;font-size:16px}
#cmdL{max-height:50vh;overflow:auto;margin-top:8px}
#shot{padding-top:3vh;align-items:center}
#shotBox{width:94vw;max-height:94vh;background:var(--bg2);border:1px solid var(--bd);border-radius:16px;padding:10px;display:flex;flex-direction:column;gap:8px}
#shotBar{display:flex;gap:4px;flex-wrap:wrap;align-items:center}
#shotBar button.on{background:var(--acc);color:#fff}
#shotCv{overflow:auto;flex:1;background:var(--bg);border-radius:8px;text-align:center}
#cv{max-width:100%;cursor:crosshair}
</style></head>
<body data-theme="dark">
<div id="app">
  <div id="tabbar"><button id="bSpace"></button><div id="tabs"></div><button id="bNewTab" style="margin-bottom:4px" title="Ctrl+T">＋</button></div>
  <div id="toolbar">
    <button id="bBack" data-i18n-title="back">◀</button>
    <button id="bFwd" data-i18n-title="forward">▶</button>
    <button id="bReload" data-i18n-title="reload">⟳</button>
    <button id="bHome" data-i18n-title="home">⌂</button>
    <div id="addrWrap">
      <span id="lock">🔍</span>
      <div class="field"><div id="hlBox"><div id="hl"></div></div><input id="addr" spellcheck="false" autocomplete="off" dir="ltr"></div>
      <button id="bClear">✕</button><button id="bCopy" data-i18n-title="copyUrl">⧉</button><button id="bStar">☆</button>
      <div id="sugg" hidden></div>
    </div>
    <button id="bSplit" data-i18n-title="split">◫</button>
    <button id="bShield" data-i18n-title="privacy">🛡<span id="shN" hidden></span></button>
    <button id="bCmd" data-i18n-title="cmdT">⌘</button>
    <button id="bDl" data-i18n-title="downloads">⬇</button>
    <button id="bAI" data-i18n-title="ai">✦</button>
    <button id="bMenu">⋮</button>
  </div>
  <div id="warnbar" hidden><span id="warnT"></span><button id="warnX">✕</button></div>
  <div id="bmbar" hidden></div>
  <div id="findbar" hidden>
    <input id="fq" data-i18n-ph="find"><span id="fcount" style="color:var(--mut)"></span>
    <button id="fPrev">▲</button><button id="fNext">▼</button><button id="fClose">✕</button>
  </div>
  <div id="main">
    <div id="rail">
      <button class="rb" data-a="toggle"><span class="ic">☰</span><span class="lb"></span></button>
      <button class="rb" data-a="messages"><span class="ic">💬</span><span class="lb" data-i18n="messages"></span></button>
      <button class="rb" data-a="translator"><span class="ic">🌐</span><span class="lb" data-i18n="translator"></span></button>
      <button class="rb" data-a="ai"><span class="ic">✦</span><span class="lb" data-i18n="ai"></span></button>
      <button class="rb" data-a="notes"><span class="ic">📝</span><span class="lb" data-i18n="notes"></span></button>
      <button class="rb" data-a="bm"><span class="ic">★</span><span class="lb" data-i18n="bookmarks"></span></button>
      <button class="rb" data-a="clip"><span class="ic">📋</span><span class="lb" data-i18n="clipT"></span></button>
      <button class="rb" data-a="perf"><span class="ic">📊</span><span class="lb" data-i18n="perfT"></span></button>
      <button class="rb" data-a="priv"><span class="ic">🛡</span><span class="lb" data-i18n="privacy"></span></button>
      <div style="flex:1"></div>
      <button class="rb" data-a="set"><span class="ic">⚙</span><span class="lb" data-i18n="settings"></span></button>
    </div>
    <div id="content"><div id="views"></div><div id="splitbar" hidden></div><div id="newtab"></div><div id="lpv" hidden></div><div id="dragShield" hidden></div></div>
    <div id="drawer" hidden>
      <div id="dhead"><b id="dtitle"></b><button id="dClose">✕</button></div>
      <div id="dnav">
        <button data-p="ai">✦</button><button data-p="notes">📝</button><button data-p="bm">★</button><button data-p="hist">🕘</button><button data-p="dl">⬇</button><button data-p="priv">🛡</button><button data-p="clip">📋</button><button data-p="perf">📊</button><button data-p="pw">🔑</button><button data-p="set">⚙</button>
      </div>
      <div id="dbody">
        <div class="panel" id="p-ai" hidden>
          <div id="aiLog"></div>
          <div id="aiTools"><button id="aiSum" data-i18n="summarize"></button><button id="aiExp" data-i18n="explain"></button><button id="aiClr" data-i18n="clear"></button></div>
          <div id="aiRow"><textarea id="aiIn" rows="2" data-i18n-ph="aiPh"></textarea><button id="aiSend">➤</button></div>
        </div>
        <div class="panel" id="p-notes" hidden>
          <div class="bar"><input id="nq" data-i18n-ph="filter"><button id="nNew">＋</button><button id="nExp" data-i18n-title="export">⤓</button></div>
          <div class="list" id="nList"></div>
          <div id="nEd" hidden>
            <textarea id="nText" rows="10"></textarea>
            <div class="r2" id="nMeta" style="cursor:pointer"></div>
            <div class="bar" style="margin-top:6px"><button id="nLink" data-i18n="linkSite"></button><button id="nDel" data-i18n="remove"></button></div>
          </div>
        </div>
        <div class="panel" id="p-bm" hidden><div class="list"></div></div>
        <div class="panel" id="p-hist" hidden>
          <div class="bar"><input id="hq" data-i18n-ph="filter"><button id="hClear" data-i18n="clearAll"></button></div>
          <div class="list"></div>
        </div>
        <div class="panel" id="p-dl" hidden>
          <div class="bar"><button id="dlChoose" data-i18n="chooseDir"></button><button id="dlClear" data-i18n="clearDone"></button></div>
          <div class="r2" id="dlDirTxt" style="margin-bottom:8px"></div>
          <div class="list"></div>
        </div>
        <div class="panel" id="p-priv" hidden></div>
        <div class="panel" id="p-clip" hidden>
          <label class="inline"><input type="checkbox" id="clipOn"><span data-i18n="clipOn"></span></label>
          <div class="r2" style="white-space:normal;margin-bottom:8px" data-i18n="clipNote"></div>
          <div class="bar"><input id="cq" data-i18n-ph="filter"><button id="cClear" data-i18n="clearAll"></button></div>
          <div class="list" id="cList"></div>
        </div>
        <div class="panel" id="p-perf" hidden>
          <label><span data-i18n="sleepMin"></span><input id="pfSleep" type="number" min="0" max="1440"></label>
          <label><span data-i18n="sleepExc"></span><input id="pfExc" dir="ltr" placeholder="example.com, music.site"></label>
          <button id="pfSave" data-i18n="save" style="background:var(--acc);color:#fff;width:100%;margin-bottom:10px"></button>
          <div id="pfBox"></div>
        </div>
        <div class="panel" id="p-pw" hidden>
          <label><span data-i18n="site"></span><input id="pwSite"></label>
          <label><span data-i18n="user"></span><input id="pwUser"></label>
          <label><span data-i18n="pass"></span><input id="pwPass" type="password"></label>
          <button id="pwAdd" data-i18n="add" style="background:var(--acc);color:#fff;margin-bottom:12px"></button>
          <div class="list"></div>
        </div>
        <div class="panel" id="p-set" hidden>
          <label><span data-i18n="language"></span><select id="sLang"><option value="ar">العربية</option><option value="fr">Français</option><option value="en">English</option></select></label>
          <label><span data-i18n="theme"></span><select id="sTheme"><option value="dark" data-i18n="dark"></option><option value="light" data-i18n="light"></option></select></label>
          <label><span data-i18n="engine"></span><select id="sEngine"></select></label>
          <div class="bar"><input id="eName" data-i18n-ph="engName"><input id="eUrl" dir="ltr" placeholder="https://site/?q=%s"><button id="eAdd">＋</button></div>
          <div class="list" id="eList" style="margin-bottom:10px"></div>
          <label><span data-i18n="homepage"></span><input id="sHome" placeholder="https://" dir="ltr"></label>
          <label><span data-i18n="background"></span><select id="sBg"><option value="aurora">Aurora</option><option value="graphite">Graphite</option><option value="ocean">Ocean</option><option value="sunset">Sunset</option><option value="plain">Plain</option></select></label>
          <label class="inline"><input type="checkbox" id="sBmBar"><span data-i18n="showBm"></span></label>
          <label class="inline"><input type="checkbox" id="sClock"><span data-i18n="showClock"></span></label>
          <label class="inline"><input type="checkbox" id="sRestore"><span data-i18n="restoreS"></span></label>
          <label class="inline"><input type="checkbox" id="sDlAsk"><span data-i18n="dlAsk"></span></label>
          <h4 data-i18n="sugT"></h4>
          <label class="inline"><input type="checkbox" id="sSugH"><span data-i18n="sugH"></span></label>
          <label class="inline"><input type="checkbox" id="sSugB"><span data-i18n="sugB"></span></label>
          <label class="inline"><input type="checkbox" id="sSugT"><span data-i18n="sugTab"></span></label>
          <label class="inline"><input type="checkbox" id="sSugR"><span data-i18n="sugR"></span></label>
          <h4>SEIFRO AI</h4>
          <label><span data-i18n="provider"></span><select id="aiProv"><option value="gemini">Gemini</option><option value="openai">OpenAI-compatible (Groq...)</option></select></label>
          <label><span data-i18n="model"></span><input id="aiModel" dir="ltr"></label>
          <label><span data-i18n="endpoint"></span><input id="aiEndpoint" dir="ltr"></label>
          <label><span data-i18n="apiKey"></span><input id="aiKey" type="password" dir="ltr" autocomplete="off"></label>
          <button id="sSave" data-i18n="save" style="background:var(--acc);color:#fff;width:100%"></button>
          <h4 data-i18n="bookmarks"></h4>
          <div class="bar"><button id="bmImport" data-i18n="import"></button><button id="bmExport" data-i18n="export"></button></div>
          <p style="color:var(--mut);font-size:12px"><span data-i18n="popupBlocked"></span>: <b id="popN">0</b></p>
        </div>
        <div class="panel" id="p-app" hidden><div id="appHost"></div></div>
      </div>
    </div>
  </div>
</div>
<div id="ctxBg" hidden></div><div id="ctx" hidden></div><div id="toast" hidden></div>
<div id="dlg" class="modal" hidden><div class="mbox"><div id="dlgT" style="margin-bottom:8px"></div><input id="dlgI"><div class="bar" style="margin:10px 0 0;justify-content:flex-end"><button id="dlgNo" data-i18n="cancel"></button><button id="dlgOk" style="background:var(--acc);color:#fff">OK</button></div></div></div>
<div id="cmd" class="modal" hidden><div class="mbox"><input id="cmdI" data-i18n-ph="cmdPh" autocomplete="off"><div id="cmdL"></div></div></div>
<div id="shot" class="modal" hidden><div id="shotBox">
  <div id="shotBar">
    <button data-t="pen">✎</button><button data-t="arrow">➜</button><button data-t="rect">▭</button><button data-t="ellipse">◯</button><button data-t="text">T</button><button data-t="crop">✂</button>
    <input type="color" id="shC" value="#ff4d4f" style="padding:0;width:34px;height:30px">
    <select id="shW"><option value="2">2</option><option value="4" selected>4</option><option value="6">6</option><option value="8">8</option></select>
    <button id="shUndo">↶</button>
    <select id="shF"><option value="png">PNG</option><option value="jpg">JPG</option><option value="webp">WEBP</option></select>
    <button id="shSave" data-i18n="save"></button><button id="shCopy" data-i18n="copyImg"></button><button id="shX">✕</button>
  </div>
  <div id="shotCv"><canvas id="cv"></canvas></div>
</div></div>

<script>
(function(){
'use strict';
const $=s=>document.querySelector(s),$$=s=>Array.prototype.slice.call(document.querySelectorAll(s));
const API=window.seifro;
const APPS={messages:'https://seifjaballah77-eng.github.io/wasel-social/',translator:'https://seifjaballah77-eng.github.io/seif-translation/'};
const COLORS=['#5b9dff','#ff6b6b','#ffb44c','#4cd08a','#b78bff','#ff8bd0'];
const DEFSITES=[{url:'https://www.google.com',title:'Google'},{url:'https://www.youtube.com',title:'YouTube'},{url:'https://github.com',title:'GitHub'},{url:'https://www.wikipedia.org',title:'Wikipedia'}];
const BRANDS=['google.com','youtube.com','facebook.com','paypal.com','amazon.com','microsoft.com','apple.com','github.com','instagram.com','twitter.com','wikipedia.org','netflix.com','linkedin.com','whatsapp.com','outlook.com','yahoo.com','tiktok.com','telegram.org','dropbox.com','binance.com'];
const PTITLE={ai:'ai',notes:'notes',bm:'bookmarks',hist:'history',dl:'downloads',priv:'privacy',clip:'clipT',perf:'perfT',pw:'passwords',set:'settings',app:'apps'};

/* ---------- الترجمة [ar, fr, en] ---------- */
const L={
newTab:['تبويب جديد','Nouvel onglet','New tab'],searchPh:['ابحث أو اكتب رابطاً','Rechercher ou saisir une URL','Search or type a URL'],searchFor:['بحث عن','Rechercher','Search for'],
errTitle:['تعذّر فتح الصفحة','Impossible d’ouvrir la page','This page can’t be reached'],retry:['إعادة المحاولة','Réessayer','Try again'],
gMorning:['صباح الخير ☀','Bonjour ☀','Good morning ☀'],gAfternoon:['مساء الخير 🌤','Bon après-midi 🌤','Good afternoon 🌤'],gEvening:['مساء النور 🌙','Bonsoir 🌙','Good evening 🌙'],
back:['رجوع','Précédent','Back'],forward:['تقدم','Suivant','Forward'],reload:['إعادة تحميل','Actualiser','Reload'],home:['الرئيسية','Accueil','Home'],
bookmarks:['المفضلة','Favoris','Bookmarks'],history:['السجل','Historique','History'],downloads:['التنزيلات','Téléchargements','Downloads'],passwords:['كلمات المرور','Mots de passe','Passwords'],
privacy:['الخصوصية','Confidentialité','Privacy'],settings:['الإعدادات','Paramètres','Settings'],ai:['SEIFRO AI','SEIFRO AI','SEIFRO AI'],messages:['SEIF Messages','SEIF Messages','SEIF Messages'],translator:['SEIF Translator','SEIF Translator','SEIF Translator'],
notes:['الملاحظات','Notes','Notes'],clipT:['سجل النسخ','Historique du presse-papiers','Clipboard history'],perfT:['مراقب الأداء','Moniteur de performance','Performance monitor'],apps:['التطبيقات','Applications','Apps'],
split:['عرض مقسّم','Vue partagée','Split view'],cmdT:['مركز الأوامر (Ctrl+K)','Centre de commandes (Ctrl+K)','Command Center (Ctrl+K)'],cmdPh:['اكتب أمراً أو ابحث...','Tapez une commande ou cherchez...','Type a command or search...'],
find:['بحث في الصفحة','Rechercher dans la page','Find in page'],pin:['تثبيت التبويب','Épingler','Pin tab'],unpin:['إلغاء التثبيت','Désépingler','Unpin tab'],duplicate:['تكرار التبويب','Dupliquer','Duplicate tab'],
closeOthers:['إغلاق التبويبات الأخرى','Fermer les autres onglets','Close other tabs'],closeTab:['إغلاق التبويب','Fermer l’onglet','Close tab'],
newGroup:['مجموعة جديدة...','Nouveau groupe...','New group...'],ungroup:['إزالة من المجموعة / حل المجموعة','Retirer du groupe / dissocier','Ungroup'],groupName:['اسم المجموعة','Nom du groupe','Group name'],
rename:['إعادة تسمية','Renommer','Rename'],collapse:['طي / فتح','Réduire / Développer','Collapse / Expand'],closeGroup:['إغلاق المجموعة','Fermer le groupe','Close group'],
moveTo:['نقل إلى مساحة','Déplacer vers l’espace','Move to space'],moved:['تم النقل','Déplacé','Moved'],sleepNow:['تعليق التبويب','Mettre en veille','Sleep tab'],
newPriv:['تبويب خاص جديد','Nouvel onglet privé','New private tab'],restore:['استعادة تبويب مغلق','Rouvrir un onglet fermé','Reopen closed tab'],
zoomIn:['تكبير','Zoom +','Zoom in'],zoomOut:['تصغير','Zoom -','Zoom out'],zoomReset:['حجم افتراضي','Zoom par défaut','Reset zoom'],print:['حفظ PDF / طباعة','Enregistrer en PDF','Save as PDF'],
reader:['وضع القراءة','Mode lecture','Focus Reader'],translate:['ترجمة الصفحة','Traduire la page','Translate page'],devtools:['أدوات المطوّر','Outils de développement','Developer tools'],
bookmarked:['تمت الإضافة للمفضلة','Ajouté aux favoris','Bookmarked'],unbookmarked:['أُزيلت من المفضلة','Retiré des favoris','Bookmark removed'],
clearAll:['مسح الكل','Tout effacer','Clear all'],filter:['تصفية...','Filtrer...','Filter...'],noItems:['لا توجد عناصر','Aucun élément','Nothing here'],
site:['الموقع','Site','Site'],user:['اسم المستخدم','Utilisateur','Username'],pass:['كلمة المرور','Mot de passe','Password'],add:['إضافة','Ajouter','Add'],copyPass:['نسخ','Copier','Copy'],copied:['تم النسخ','Copié','Copied'],
notSecure:['غير آمن (HTTP)','Non sécurisé (HTTP)','Not secure (HTTP)'],secure:['اتصال مشفّر','Connexion chiffrée','Encrypted connection'],
aiHello:['مرحباً! أنا SEIFRO AI. اسألني أو اطلب تلخيص الصفحة.','Bonjour ! Je suis SEIFRO AI. Posez-moi une question ou demandez un résumé.','Hi! I am SEIFRO AI. Ask me anything or ask for a page summary.'],
aiPh:['اكتب سؤالك...','Votre question...','Type your question...'],summarize:['لخّص الصفحة','Résumer la page','Summarize page'],explain:['اشرح التحديد','Expliquer la sélection','Explain selection'],clear:['مسح','Effacer','Clear'],
thinking:['...جاري التفكير','Réflexion...','Thinking...'],aiSetup:['أضف مفتاح API من الإعدادات لتفعيل المساعد.','Ajoutez une clé API dans les paramètres.','Add an API key in Settings to enable the assistant.'],
language:['اللغة','Langue','Language'],theme:['المظهر','Thème','Theme'],dark:['داكن','Sombre','Dark'],light:['فاتح','Clair','Light'],engine:['محرك البحث الافتراضي','Moteur de recherche par défaut','Default search engine'],
engName:['اسم المحرك','Nom du moteur','Engine name'],engBad:['أدخل اسماً ورابطاً يحتوي %s','Entrez un nom et une URL contenant %s','Enter a name and a URL containing %s'],
homepage:['الصفحة الرئيسية (اختياري)','Page d’accueil (optionnel)','Home page (optional)'],background:['الخلفية','Arrière-plan','Background'],
showBm:['إظهار شريط المفضلة','Afficher la barre de favoris','Show bookmarks bar'],showClock:['إظهار الساعة','Afficher l’horloge','Show clock'],restoreS:['استعادة التبويبات عند التشغيل','Restaurer les onglets au démarrage','Restore tabs on startup'],
dlAsk:['اسأل عن مكان الحفظ لكل تنزيل','Demander l’emplacement à chaque téléchargement','Ask where to save each download'],
sugT:['اقتراحات شريط العنوان','Suggestions de la barre d’adresse','Address bar suggestions'],sugH:['من السجل','Depuis l’historique','From history'],sugB:['من المفضلة','Depuis les favoris','From bookmarks'],
sugTab:['من التبويبات المفتوحة','Depuis les onglets ouverts','From open tabs'],sugR:['اقتراحات من محرك البحث (ترسل ما تكتبه إليه)','Suggestions du moteur (envoie votre saisie)','Search-engine suggestions (sends what you type)'],
provider:['المزوّد','Fournisseur','Provider'],model:['النموذج','Modèle','Model'],endpoint:['عنوان API','URL de l’API','API endpoint'],apiKey:['مفتاح API (يُحفظ مشفراً ولا يظهر هنا)','Clé API (chiffrée, jamais affichée)','API key (stored encrypted, never shown)'],
save:['حفظ','Enregistrer','Save'],saved:['تم','OK','Done'],import:['استيراد','Importer','Import'],export:['تصدير','Exporter','Export'],popupBlocked:['نوافذ منبثقة محجوبة','Pop-ups bloquées','Popups blocked'],
noPage:['افتح صفحة ويب أولاً','Ouvrez d’abord une page web','Open a web page first'],summarizePrompt:['لخّص لي هذه الصفحة بنقاط واضحة.','Résume cette page en points clairs.','Summarize this page in clear bullet points.'],
explainPrompt:['اشرح لي هذا النص:','Explique ce texte :','Explain this text:'],privConfirm:['هذا تبويب خاص. هل تريد إرسال محتوى الصفحة إلى مزوّد الذكاء الاصطناعي؟','Onglet privé. Envoyer le contenu de la page au fournisseur d’IA ?','This is a private tab. Send the page content to the AI provider?'],
confirmClear:['سيتم مسح الكوكيز والتخزين والسجل لكل المساحات. متابعة؟','Cookies, stockage et historique de tous les espaces seront effacés. Continuer ?','Cookies, storage and history for all spaces will be cleared. Continue?'],
copyUrl:['نسخ الرابط','Copier l’URL','Copy URL'],newDl:['بدأ التنزيل','Téléchargement démarré','Download started'],open:['فتح','Ouvrir','Open'],folder:['المجلد','Dossier','Folder'],remove:['حذف','Retirer','Delete'],
openTab:['فتح في تبويب','Ouvrir dans un onglet','Open in tab'],openSplit:['فتح في العرض المقسّم','Ouvrir en vue partagée','Open in split view'],
sp_work:['العمل','Travail','Work'],sp_study:['الدراسة','Études','Study'],sp_personal:['شخصي','Personnel','Personal'],sp_fun:['الترفيه','Divertissement','Entertainment'],
workspace:['مساحة عمل','Espace de travail','Workspace'],newSpace:['مساحة جديدة...','Nouvel espace...','New workspace...'],renameSpace:['إعادة تسمية المساحة','Renommer l’espace','Rename workspace'],
delSpace:['حذف المساحة الحالية','Supprimer l’espace actuel','Delete current workspace'],confirmDelSpace:['سيتم حذف تبويبات ومفضلات وبيانات هذه المساحة. متابعة؟','Onglets, favoris et données de cet espace seront supprimés. Continuer ?','Tabs, bookmarks and data of this workspace will be deleted. Continue?'],
spaceName:['اسم المساحة','Nom de l’espace','Workspace name'],crashRestored:['تمت استعادة الجلسة بعد إغلاق غير متوقع','Session restaurée après une fermeture inattendue','Session restored after an unexpected exit'],
splitClose:['إغلاق العرض المقسّم','Fermer la vue partagée','Close split view'],splitDir:['تبديل اتجاه التقسيم','Changer l’orientation','Toggle split direction'],
risk_userinfo:['الرابط يحتوي اسم مستخدم قبل النطاق، وهذا أسلوب خداع شائع','L’URL contient des identifiants avant le domaine (technique de tromperie courante)','URL has credentials before the domain, a common trick'],
risk_punycode:['النطاق بأحرف دولية وقد يقلّد موقعاً آخر، تحقق منه','Domaine à caractères internationaux, il peut imiter un autre site','Domain uses international characters and may imitate another site'],
risk_ip:['الموقع يستخدم عنوان IP بدل اسم نطاق','Le site utilise une adresse IP au lieu d’un nom de domaine','Site uses a raw IP address instead of a domain'],
risk_look:['نطاق يشبه موقعاً معروفاً','Domaine ressemblant à un site connu','Domain looks like a well-known site'],risk_brand:['اسم موقع معروف داخل نطاق فرعي مشبوه','Nom d’un site connu dans un sous-domaine suspect','Well-known name inside a suspicious subdomain'],
c_newtab:['تبويب جديد','Nouvel onglet','New Tab'],c_newpriv:['تبويب خاص','Onglet privé','New Private Tab'],c_closetab:['إغلاق التبويب','Fermer l’onglet','Close Tab'],c_restore:['استعادة تبويب مغلق','Rouvrir un onglet fermé','Restore Closed Tab'],
c_settings:['فتح الإعدادات','Ouvrir les paramètres','Open Settings'],c_split:['العرض المقسّم (تشغيل/إيقاف)','Vue partagée (activer/désactiver)','Split View'],c_splitdir:['تبديل اتجاه التقسيم','Changer l’orientation','Toggle Split Direction'],
c_clear:['مسح بيانات التصفح','Effacer les données de navigation','Clear Browsing Data'],c_dark:['تبديل الوضع الداكن/الفاتح','Basculer clair/sombre','Toggle Dark Mode'],c_downloads:['فتح التنزيلات','Ouvrir les téléchargements','Open Downloads'],
c_newspace:['إنشاء مساحة عمل','Créer un espace de travail','Create Workspace'],c_reader:['وضع القراءة','Mode lecture','Reader Mode'],c_notes:['الملاحظات السريعة','Notes rapides','Quick Notes'],
c_capture:['التقاط الجزء المرئي','Capturer la zone visible','Capture Visible Area'],c_capfull:['التقاط الصفحة كاملة','Capturer la page entière','Capture Full Page'],c_caparea:['التقاط منطقة محددة','Capturer une zone','Capture Selected Area'],
c_perf:['مراقب الأداء','Moniteur de performance','Performance Monitor'],c_clip:['سجل النسخ','Historique du presse-papiers','Clipboard History'],c_privacy:['الخصوصية والأذونات','Confidentialité et autorisations','Privacy Shield'],
c_history:['السجل','Historique','History'],c_bookmarks:['المفضلة','Favoris','Bookmarks'],c_passwords:['كلمات المرور','Mots de passe','Passwords'],c_find:['بحث في الصفحة','Rechercher dans la page','Find in Page'],
c_print:['حفظ PDF','Enregistrer en PDF','Save as PDF'],c_sleepall:['تعليق التبويبات الأخرى','Mettre en veille les autres onglets','Sleep Other Tabs'],c_devtools:['أدوات المطوّر','Outils de développement','Developer Tools'],
c_ai:['SEIFRO AI','SEIFRO AI','SEIFRO AI'],c_messages:['SEIF Messages','SEIF Messages','SEIF Messages'],c_translator:['SEIF Translator','SEIF Translator','SEIF Translator'],c_zoomin:['تكبير','Zoom +','Zoom In'],c_zoomout:['تصغير','Zoom -','Zoom Out'],c_zoom0:['حجم افتراضي','Zoom par défaut','Reset Zoom'],
/* الخصوصية */
shieldOn:['حجب المتتبعات من الجهات الخارجية','Bloquer les traqueurs tiers','Block third-party trackers'],autoplayG:['التشغيل التلقائي للوسائط (عام)','Lecture automatique (global)','Media autoplay (global)'],blocked:['المحجوب في هذه الصفحة','Bloqués sur cette page','Blocked on this page'],
siteT:['إعدادات الموقع','Paramètres du site','Site profile'],ask:['اسأل','Demander','Ask'],allow:['سماح','Autoriser','Allow'],block:['منع','Bloquer','Block'],def:['افتراضي','Par défaut','Default'],
perm_camera:['الكاميرا','Caméra','Camera'],perm_mic:['الميكروفون','Microphone','Microphone'],perm_geolocation:['الموقع الجغرافي','Localisation','Location'],perm_notifications:['الإشعارات','Notifications','Notifications'],
autoplayS:['تشغيل الفيديو تلقائياً في هذا الموقع','Lecture auto sur ce site','Autoplay on this site'],zoomL:['التكبير في هذا الموقع','Zoom sur ce site','Zoom on this site'],resetZoom:['إعادة الضبط','Réinitialiser','Reset'],
shieldExc:['استثناء هذا الموقع من الحماية','Exclure ce site de la protection','Disable protection for this site'],clearSite:['مسح بيانات هذا الموقع','Effacer les données de ce site','Clear this site data'],
cookiesT:['كوكيز الموقع','Cookies du site','Site cookies'],notifT:['مركز الإشعارات','Centre des notifications','Notification center'],profilesT:['المواقع ذات إعدادات خاصة','Sites avec profil','Sites with custom profile'],
reset:['إعادة ضبط','Réinitialiser','Reset'],clearData:['مسح بيانات التصفح لكل المساحات','Effacer toutes les données','Clear all browsing data'],
/* الأداء */
sleepMin:['تعليق التبويبات الخاملة بعد (دقائق، 0 = معطّل)','Veille après (minutes, 0 = désactivé)','Sleep idle tabs after (minutes, 0 = off)'],sleepExc:['مواقع مستثناة من التعليق','Sites exclus de la veille','Sites excluded from sleep'],
procs:['العمليات','Processus','Processes'],sysFree:['الذاكرة الحرة للنظام','Mémoire libre du système','System free memory'],tabsCount:['التبويبات','Onglets','Tabs'],sleeping:['معلّقة','En veille','Sleeping'],heavy:['العمليات الأثقل','Processus les plus lourds','Heaviest processes'],
/* التنزيلات */
chooseDir:['اختيار مجلد التنزيل','Choisir le dossier','Choose folder'],clearDone:['مسح المنتهية','Effacer les terminés','Clear finished'],
dl_progressing:['جارٍ التنزيل','En cours','Downloading'],dl_paused:['متوقف مؤقتاً','En pause','Paused'],dl_completed:['اكتمل','Terminé','Completed'],dl_cancelled:['أُلغي','Annulé','Cancelled'],dl_interrupted:['انقطع التنزيل','Interrompu','Interrupted'],
/* ملاحظات / نسخ / قراءة / التقاط */
linkSite:['ربط بالموقع الحالي','Lier au site actuel','Link to current site'],emptyNote:['ملاحظة فارغة','Note vide','Empty note'],clipOn:['تفعيل سجل النسخ','Activer l’historique','Enable clipboard history'],
clipNote:['يحفظ النصوص التي تنسخها في الذاكرة فقط ويُمسح عند الإغلاق. يتجاهل ما يشبه كلمات المرور والمفاتيح وأرقام البطاقات.','Garde les textes copiés en mémoire uniquement, effacés à la fermeture. Ignore ce qui ressemble à des mots de passe, clés ou numéros de carte.','Keeps copied text in memory only, cleared on exit. Skips anything that looks like a password, key or card number.'],
rBack:['العودة للصفحة الأصلية','Retour à la page d’origine','Back to original page'],rFail:['تعذّر استخراج المقال من هذه الصفحة','Impossible d’extraire l’article de cette page','Could not extract an article from this page'],
fullFail:['تعذّر التقاط الصفحة كاملة، تم التقاط الجزء المرئي فقط','Capture complète impossible, zone visible uniquement','Full-page capture failed, captured the visible area only'],copyImg:['نسخ الصورة','Copier l’image','Copy image'],
cancel:['إلغاء','Annuler','Cancel']
};
let S,ENG=[],PROF={},SPD,BM=[],GROUPS={},HIST=[],tabs=[],activeId=0,split=null,closedStack=[],seq=0,dlMap={},blockedN=0,aiMsgs=[],typed='',selIdx=-1,suggItems=[],curPanel='',sessT=null,remoteT=null,lpT=null,lpHover=false,notes=[],noteId=null,noteT=null,cmdItems=[],cmdSel=0,dragId=0;
const LI=()=>({ar:0,fr:1,en:2}[S&&S.lang]||0);
const tr=k=>{const a=L[k];return a?(a[LI()]||a[2]):k;};
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function h(tag,props){const e=document.createElement(tag);if(props)for(const k in props){const v=props[k];if(k==='class')e.className=v;else if(k==='text')e.textContent=v;else if(k.slice(0,2)==='on')e.addEventListener(k.slice(2),v);else e.setAttribute(k,v);}for(let i=2;i<arguments.length;i++){const c=arguments[i];if(c==null)continue;e.appendChild(typeof c==='string'?document.createTextNode(c):c);}return e;}
const cur=()=>tabs.find(x=>x.id===activeId);
const isHttp=u=>/^https?:\/\//i.test(u||'');
const hostOf=u=>{try{return new URL(u).hostname;}catch(e){return '';}};
const inSplit=id=>!!split&&(split.a===id||split.b===id);
const fmtB=n=>n>1048576?(n/1048576).toFixed(1)+' MB':Math.round(n/1024)+' KB';
const fmtK=k=>Math.round(k/1024)+' MB';
function toast(m){const e=$('#toast');e.textContent=m;e.hidden=false;clearTimeout(toast.t);toast.t=setTimeout(()=>{e.hidden=true;},2600);}
function askText(title,def){return new Promise(res=>{const d=$('#dlg'),i=$('#dlgI');$('#dlgT').textContent=title;i.value=def||'';d.hidden=false;setTimeout(()=>{i.focus();i.select();},20);const done=v=>{d.hidden=true;$('#dlgOk').onclick=null;$('#dlgNo').onclick=null;i.onkeydown=null;res(v);};$('#dlgOk').onclick=()=>done(i.value.trim()||null);$('#dlgNo').onclick=()=>done(null);i.onkeydown=e=>{if(e.key==='Enter')done(i.value.trim()||null);else if(e.key==='Escape')done(null);};});}
function mkSel(opts,val,fn){const s=h('select');opts.forEach(o=>s.appendChild(h('option',{value:o[0],text:o[1]})));s.value=val;s.onchange=()=>fn(s.value);return s;}
const addr=$('#addr'),hl=$('#hl'),sugg=$('#sugg');

/* ---------- محركات البحث والروابط ---------- */
const curEng=()=>ENG.find(e=>e.id===S.engine)||ENG[0]||{url:'https://www.google.com/search?q=%s',home:'https://www.google.com',name:'Google'};
const searchUrl=q=>curEng().url.replace('%s',encodeURIComponent(q));
function looksLikeUrl(s){s=(s||'').trim();if(!s||/\s/.test(s))return false;if(/^[a-z][a-z0-9+.-]*:\/\//i.test(s))return /^https?:\/\//i.test(s);if(/^(localhost|(\d{1,3}\.){3}\d{1,3})(:\d+)?([\/?#]|$)/i.test(s))return true;return /^([a-z0-9\u00a1-\uffff-]+\.)+[a-z\u00a1-\uffff]{2,}(:\d+)?([\/?#].*)?$/i.test(s);}
function toUrl(s){s=s.trim();if(looksLikeUrl(s)){if(/^https?:\/\//i.test(s))return s;return (/^(localhost|\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/i.test(s)?'http://':'https://')+s;}return searchUrl(s);}
function regDom(hh){const p=hh.split('.');if(p.length<=2)return hh;const l=p[p.length-1],s=p[p.length-2];return (l.length===2&&/^(co|com|org|net|gov|edu|ac)$/.test(s))?p.slice(-3).join('.'):p.slice(-2).join('.');}
function lev(a,b){const m=a.length,n=b.length;let p=[],i,j;for(j=0;j<=n;j++)p[j]=j;for(i=1;i<=m;i++){const c=[i];for(j=1;j<=n;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(a[i-1]===b[j-1]?0:1));p=c;}return p[n];}
function riskOf(u){
  let x;try{x=new URL(u);}catch(e){return null;}
  const host=x.hostname.toLowerCase();if(!host||host==='localhost')return null;
  if(x.username||x.password)return {k:'userinfo'};
  if(/^\d{1,3}(\.\d{1,3}){3}$/.test(host))return /^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)?null:{k:'ip'};
  const rd=regDom(host);if(BRANDS.indexOf(rd)>=0)return null;
  if(/(^|\.)xn--/.test(host))return {k:'punycode'};
  const nm=rd.replace(/0/g,'o').replace(/1/g,'l').replace(/3/g,'e').replace(/5/g,'s'),sub=host.slice(0,host.length-rd.length);
  for(let i=0;i<BRANDS.length;i++){const b=BRANDS[i];
    if(Math.abs(nm.length-b.length)<=1&&lev(nm,b)<=1)return {k:'look',b:b};
    const bl=b.split('.')[0];if(bl.length>=6&&sub.indexOf(bl)>=0)return {k:'brand',b:b};}
  return null;
}
const riskText=r=>'⚠ '+tr('risk_'+r.k)+(r.b?' ('+r.b+')':'');
function highlight(v){
  if(!looksLikeUrl(v))return '<span class="c-txt">'+esc(v)+'</span>';
  const m=/^(https?:\/\/)?([^\/?#\s]*)([\s\S]*)$/i.exec(v);
  const sch=m[1]||'',host=m[2]||'',rest=m[3]||'';
  const hp=/^(.*?)(:\d+)?$/.exec(host),hn=hp[1],rd=regDom(hn.toLowerCase()),idx=Math.max(0,hn.length-rd.length);
  return '<span class="c-sch">'+esc(sch)+'</span><span class="c-sub">'+esc(hn.slice(0,idx))+'</span><span class="c-dom">'+esc(hn.slice(idx))+'</span><span class="c-port">'+esc(hp[2]||'')+'</span><span class="c-path">'+esc(rest)+'</span>';
}
function renderHL(){hl.innerHTML=highlight(addr.value);hl.style.transform='translateX('+(-addr.scrollLeft)+'px)';}
setInterval(()=>{if(document.activeElement===addr)hl.style.transform='translateX('+(-addr.scrollLeft)+'px)';},40);

/* ---------- سكربتات تُحقن داخل الصفحات ---------- */
function apInject(){
  if(window.__sfAP)return;window.__sfAP=1;
  function act(){return navigator.userActivation&&navigator.userActivation.hasBeenActive;}
  document.addEventListener('play',function(e){var m=e.target;try{if(m&&m.pause&&!act())m.pause();}catch(x){}},true);
  [].forEach.call(document.querySelectorAll('video,audio'),function(m){try{if(!m.paused&&!act())m.pause();}catch(x){}});
}
function readerInject(P){
  try{
    var d=document;if(d.getElementById('__sfr'))return;
    var title=d.title,i,j;
    var bad=/(^|[\s_-])(ad|ads|advert|banner|sidebar|comments?|share|social|promo|newsletter|related|popup|modal|cookie|footer|nav|menu|toolbar)([\s_-]|$)/i;
    var cs=[].slice.call(d.querySelectorAll('article,main,[role=main],section,div')),sc=[],mx=0;
    for(i=0;i<cs.length;i++){var ps=cs[i].querySelectorAll('p'),s=0;for(j=0;j<ps.length;j++){var tl=(ps[j].innerText||'').trim().length;if(tl>40)s+=tl;}if(cs[i].tagName==='ARTICLE')s=s*1.3;sc.push(s);if(s>mx)mx=s;}
    var best=null,bl=1e12;
    for(i=0;i<cs.length;i++){if(mx>0&&sc[i]>=mx*0.8){var ln=(cs[i].innerText||'').length;if(ln<bl){bl=ln;best=cs[i];}}}
    var blocks=[];
    if(best&&mx>=200){
      var els=best.querySelectorAll('h1,h2,h3,h4,p,li,blockquote,pre,img');
      for(i=0;i<els.length;i++){
        var e=els[i],tg=e.tagName.toLowerCase(),skip=false,p=e;
        while(p&&p!==best){var cn=typeof p.className==='string'?p.className:'';if(/^(NAV|ASIDE|FOOTER|FORM|BUTTON|FIGCAPTION)$/.test(p.tagName)||bad.test(cn+' '+(p.id||''))){skip=true;break;}p=p.parentElement;}
        if(skip)continue;
        if(tg==='img'){if(e.src&&(e.naturalWidth||0)>250)blocks.push(['img',e.src]);}
        else{var t=(e.innerText||'').trim();if(t.length>(tg==='li'?1:3))blocks.push([tg,t]);}
      }
    }
    var TH={light:['#ffffff','#222222'],sepia:['#f4ecd8','#3b3226'],dark:['#1b1d21','#e3e6eb']};
    var FF={serif:'Georgia,"Times New Roman",serif',sans:'"Segoe UI",Tahoma,Arial,sans-serif',arabic:'"Traditional Arabic","Simplified Arabic",Tahoma,serif',mono:'Consolas,"Courier New",monospace'};
    d.head.innerHTML='';d.body.innerHTML='';
    var tt=d.createElement('title');tt.textContent=title;d.head.appendChild(tt);
    var bar=d.createElement('div'),art=d.createElement('div');art.id='__sfr';
    d.body.appendChild(bar);d.body.appendChild(art);
    function btn(txt,fn){var b=d.createElement('button');b.textContent=txt;b.style.cssText='font:14px Segoe UI,Tahoma,sans-serif;padding:5px 10px;margin:0 3px;border:1px solid #8886;border-radius:8px;background:transparent;color:inherit;cursor:pointer';b.onclick=fn;bar.appendChild(b);return b;}
    function sel(opts,val,fn){var s=d.createElement('select');s.style.cssText='font:14px Segoe UI,Tahoma,sans-serif;margin:0 3px;padding:4px;border-radius:8px;background:transparent;color:inherit;border:1px solid #8886';opts.forEach(function(o){var op=d.createElement('option');op.value=o;op.textContent=o;op.style.color='#000';s.appendChild(op);});s.value=val;s.onchange=function(){fn(s.value);};bar.appendChild(s);}
    function ap(){
      var t=TH[P.theme]||TH.sepia;
      d.documentElement.style.background=t[0];
      d.body.style.cssText='margin:0;background:'+t[0]+';color:'+t[1]+';';
      bar.style.cssText='position:fixed;top:0;left:0;right:0;z-index:99;padding:8px 12px;background:'+t[0]+';border-bottom:1px solid #8884;direction:ltr;text-align:center;color:'+t[1];
      art.style.cssText='max-width:'+P.width+'px;margin:0 auto;padding:80px 24px 60px;font:'+P.size+'px/1.9 '+(FF[P.font]||FF.serif)+';';
      console.log('__SFR__'+JSON.stringify({size:P.size,font:P.font,width:P.width,theme:P.theme}));
    }
    btn('A−',function(){P.size=Math.max(12,P.size-2);ap();});btn('A+',function(){P.size=Math.min(40,P.size+2);ap();});
    sel(['serif','sans','arabic','mono'],P.font,function(v){P.font=v;ap();});
    btn('↔−',function(){P.width=Math.max(400,P.width-80);ap();});btn('↔+',function(){P.width=Math.min(1200,P.width+80);ap();});
    sel(['light','sepia','dark'],P.theme,function(v){P.theme=v;ap();});
    btn('⟲ '+(P.back||'Back'),function(){location.reload();});
    var h1=d.createElement('h1');h1.textContent=title;h1.setAttribute('dir','auto');h1.style.cssText='font-size:1.5em;line-height:1.4;margin:0 0 24px';art.appendChild(h1);
    if(!blocks.length){var m=d.createElement('p');m.textContent=P.fail||'Could not extract an article';art.appendChild(m);}
    blocks.forEach(function(b){
      var el;
      if(b[0]==='img'){el=d.createElement('img');el.src=b[1];el.style.cssText='max-width:100%;height:auto;display:block;margin:18px auto;border-radius:8px';}
      else{
        el=d.createElement(b[0]==='li'?'p':b[0]);el.textContent=(b[0]==='li'?'• ':'')+b[1];el.setAttribute('dir','auto');
        if(/^h/.test(b[0]))el.style.cssText='line-height:1.4;margin:28px 0 12px';
        else if(b[0]==='blockquote')el.style.cssText='margin:18px 0;padding:4px 16px;border-inline-start:4px solid #8886;opacity:.9';
        else if(b[0]==='pre')el.style.cssText='white-space:pre-wrap;font:14px/1.5 Consolas,monospace;background:#8882;padding:12px;border-radius:8px;overflow:auto';
        else el.style.cssText='margin:0 0 18px';
      }
      art.appendChild(el);
    });
    ap();
  }catch(err){console.log('reader error '+err);}
}

/* ---------- التبويبات ---------- */
function newTab(url,o){
  o=o||{};
  const priv=!!o.priv;
  const t={id:++seq,title:tr('newTab'),url:'',favicon:'',loading:false,pinned:!!o.pinned,group:o.group||null,priv:priv,isNew:true,wv:null,wcid:null,ready:false,lazy:null,app:o.app||null,part:o.part||(priv?'seifro-private':'persist:sp-'+SPD.active),audible:false,last:Date.now(),sh:0,risk:null};
  tabs.push(t);
  if(url){t.isNew=false;t.url=url;if(o.title)t.title=o.title;if(o.lazy){t.lazy=url;if(!o.title)t.title=url.replace(/^https?:\/\//,'');}else navigate(t,url);}
  regroup();
  if(!o.noActivate)activate(t.id);else renderTabs();
  if(!url&&!o.noActivate)setTimeout(function(){addr.focus();},50);
  saveSpace();
  return t;
}
function navigate(tab,url){
  tab.isNew=false;tab.url=url;tab.loading=true;tab.lazy=null;
  if(!tab.wv){
    const wv=document.createElement('webview');
    wv.setAttribute('partition',tab.part);wv.setAttribute('allowpopups','true');wv.setAttribute('src',url);
    bindWV(tab,wv);tab.wv=wv;$('#views').appendChild(wv);
  }else{try{tab.wv.loadURL(url).catch(()=>{});}catch(e){tab.wv.setAttribute('src',url);}}
  if(tab.id===activeId||inSplit(tab.id)){showActive();syncToolbar();}
  renderTabs();
}
function bindWV(tab,wv){
  wv.addEventListener('did-start-loading',()=>{tab.loading=true;renderTabs();if(tab.id===activeId)syncToolbar();});
  wv.addEventListener('did-stop-loading',()=>{tab.loading=false;renderTabs();if(tab.id===activeId)syncToolbar();});
  wv.addEventListener('page-title-updated',e=>{tab.title=e.title||tab.url;renderTabs();if(!tab.priv&&isHttp(tab.url))histAdd(tab.url,e.title,true);});
  wv.addEventListener('page-favicon-updated',e=>{tab.favicon=(e.favicons&&e.favicons[0])||'';renderTabs();});
  wv.addEventListener('did-navigate',e=>onNav(tab,e.url));
  wv.addEventListener('did-navigate-in-page',e=>{if(e.isMainFrame)onNav(tab,e.url);});
  wv.addEventListener('dom-ready',()=>{
    tab.ready=true;try{tab.wcid=wv.getWebContentsId();}catch(_){}
    applySite(tab);
    if(tab.wcid)API.invoke('shield:get',tab.wcid).then(r=>{tab.sh=r.n;if(tab.id===activeId)updShield();});
    if(tab.id===activeId)syncToolbar();
  });
  wv.addEventListener('did-fail-load',e=>{if(!e.isMainFrame||e.errorCode===-3)return;showError(tab,e);});
  wv.addEventListener('render-process-gone',()=>{tab.loading=false;toast('⚠ '+tr('errTitle'));renderTabs();});
  wv.addEventListener('media-started-playing',()=>{tab.audible=true;renderTabs();});
  wv.addEventListener('media-paused',()=>{try{tab.audible=wv.isCurrentlyAudible();}catch(_){tab.audible=false;}renderTabs();});
  wv.addEventListener('update-target-url',e=>{if(tab.id===activeId||inSplit(tab.id))linkPreview(e.url);});
  wv.addEventListener('console-message',e=>{const m=e.message||'';if(m.indexOf('__SFR__')===0){try{saveReaderPrefs(JSON.parse(m.slice(7)));}catch(_){}}});
  wv.addEventListener('focus',()=>{if(split&&inSplit(tab.id)&&activeId!==tab.id){activeId=tab.id;showActive();renderTabs();syncToolbar();}});
  wv.addEventListener('found-in-page',e=>{if(tab.id===activeId&&e.result)$('#fcount').textContent=e.result.activeMatchOrdinal+'/'+e.result.matches;});
}
function applySite(tab){
  if(!tab.wv||!tab.ready)return;
  const host=hostOf(tab.url),p=PROF[host]||{};
  try{tab.wv.setZoomLevel(typeof p.zoom==='number'?p.zoom:0);}catch(_){}
  const ap=(p.autoplay&&p.autoplay!=='default')?p.autoplay:S.autoplay;
  if(ap==='block'&&isHttp(tab.url))tab.wv.executeJavaScript('('+apInject.toString()+')()').catch(function(){});
}
function onNav(tab,url){
  if(!isHttp(url))return;
  tab.url=url;tab.isNew=false;
  if(!tab.priv)histAdd(url,tab.title,false);
  renderTabs();
  if(tab.id===activeId){syncToolbar();updateStar();}
  applyRisk(tab);saveSpace();
}
function showError(tab,e){
  const u=e.validatedURL||tab.url;
  const html='<html><head><meta charset="utf-8"><title>'+esc(tr('errTitle'))+'</title></head><body style="font-family:Segoe UI,sans-serif;background:#14161a;color:#e8ecf2;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center"><div><h1 style="font-size:56px;margin:0">😕</h1><h2>'+esc(tr('errTitle'))+'</h2><p style="color:#8b94a3">'+esc(u)+'</p><p style="color:#8b94a3">'+esc(e.errorDescription||'')+'</p><p><a style="color:#5b9dff" href="'+esc(u)+'">'+esc(tr('retry'))+'</a></p></div></body></html>';
  tab.url=u;tab.loading=false;
  try{tab.wv.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html)).catch(()=>{});}catch(_){}
}
function applyRisk(tab){
  tab.risk=isHttp(tab.url)?riskOf(tab.url):null;
  if(tab.id!==activeId)return;
  const w=$('#warnbar');
  if(tab.risk){$('#warnT').textContent=riskText(tab.risk)+' — '+hostOf(tab.url);w.hidden=false;}else w.hidden=true;
}
function activate(id){
  const a=tabs.find(x=>x.id===id);if(!a)return;
  if(split&&!inSplit(id))closeSplit();
  activeId=id;a.last=Date.now();
  if(a.lazy){const u=a.lazy;a.lazy=null;navigate(a,u);}
  showActive();renderTabs();syncToolbar();updateStar();applyRisk(a);updShield();
  if(!$('#findbar').hidden)closeFind();
  saveSpace();
}
function showActive(){
  const a=cur(),vis={};
  if(split&&inSplit(activeId)){vis[split.a]=1;vis[split.b]=1;}else vis[activeId]=1;
  tabs.forEach(x=>{if(x.wv){x.wv.classList.toggle('active',!!vis[x.id]);x.wv.classList.toggle('focused',!!split&&x.id===activeId);}});
  layoutSplit();
  $('#newtab').hidden=!(a&&a.isNew&&!split);
  if(a&&a.isNew&&!split)renderNewTab();
  else if(a&&a.wv){try{a.wv.focus();}catch(_){}}
}
function closeTab(id,noStack){
  const i=tabs.findIndex(x=>x.id===id);if(i<0)return;const tab=tabs[i];
  if(inSplit(id))closeSplit();
  if(!noStack&&!tab.priv&&isHttp(tab.url)){closedStack.push({url:tab.url,pinned:tab.pinned,group:tab.group});if(closedStack.length>20)closedStack.shift();}
  if(tab.wv){try{tab.wv.remove();}catch(e){}}
  tabs.splice(i,1);
  if(!tabs.length){newTab();return;}
  if(id===activeId)activate(tabs[Math.min(i,tabs.length-1)].id);else renderTabs();
  saveSpace();
}
function restoreClosed(){const c=closedStack.pop();if(c)newTab(c.url,{pinned:c.pinned,group:c.group});}
function regroup(){
  const pin=tabs.filter(x=>x.pinned),rest=tabs.filter(x=>!x.pinned),out=[],done={};
  rest.forEach(t=>{if(!t.group){out.push(t);return;}if(done[t.group])return;done[t.group]=1;rest.forEach(u=>{if(u.group===t.group)out.push(u);});});
  tabs=pin.concat(out);
}
function reorder(from,to){
  if(!from||from===to)return;
  const a=tabs.findIndex(x=>x.id===from),b=tabs.findIndex(x=>x.id===to);if(a<0||b<0)return;
  const m=tabs.splice(a,1)[0];tabs.splice(b,0,m);regroup();renderTabs();saveSpace();
}
function renderTabs(){
  const box=$('#tabs');box.innerHTML='';let lastG=null,actEl=null;
  tabs.forEach(t=>{
    const g=(!t.pinned&&t.group)?t.group:null;
    if(g&&g!==lastG){const gi=GROUPS[g]||{};box.appendChild(h('div',{class:'gchip',style:'background:'+g,title:gi.name||'',onclick:()=>toggleGroup(g),oncontextmenu:ev=>{ev.preventDefault();groupMenu(ev,g);}},(gi.name||'●')+(gi.collapsed?' ▸':'')));}
    lastG=g;
    if(g&&GROUPS[g]&&GROUPS[g].collapsed&&t.id!==activeId)return;
    const ic=t.loading?h('div',{class:'spin'}):(t.favicon?h('img',{src:t.favicon}):h('span',{text:t.priv?'🕶':'🌐'}));
    const el=h('div',{class:'tab'+(t.id===activeId?' active':'')+(inSplit(t.id)?' insplit':'')+(t.pinned?' pinned':'')+(t.priv?' priv':'')+(t.lazy?' sleep':''),title:t.title,draggable:'true'},ic,h('span',{class:'tt',text:(t.lazy?'💤 ':'')+(t.audible?'🔊 ':'')+t.title}),h('button',{class:'x',text:'✕',onclick:ev=>{ev.stopPropagation();closeTab(t.id);}}));
    if(g)el.style.borderTopColor=g;
    el.addEventListener('click',()=>activate(t.id));
    el.addEventListener('auxclick',ev=>{if(ev.button===1){ev.preventDefault();closeTab(t.id);}});
    el.addEventListener('contextmenu',ev=>{ev.preventDefault();tabMenu(ev,t);});
    el.addEventListener('dragstart',ev=>{dragId=t.id;ev.dataTransfer.effectAllowed='move';ev.dataTransfer.setData('text/plain',String(t.id));});
    el.addEventListener('dragover',ev=>ev.preventDefault());
    el.addEventListener('drop',ev=>{ev.preventDefault();reorder(dragId,t.id);});
    box.appendChild(el);if(t.id===activeId)actEl=el;
  });
  if(actEl)try{actEl.scrollIntoView({inline:'nearest',block:'nearest'});}catch(_){}
}
function tabMenu(ev,t){
  const items=[
    {label:tr('duplicate'),fn:()=>{if(t.url)newTab(t.url,{priv:t.priv});}},
    {label:t.pinned?tr('unpin'):tr('pin'),fn:()=>{t.pinned=!t.pinned;if(t.pinned)t.group=null;regroup();renderTabs();saveSpace();}},
    {label:tr('sleepNow'),disabled:!t.wv,fn:()=>{if(!sleepTab(t,true))toast(tr('noPage'));}},
    {sep:1},{label:tr('newGroup'),fn:()=>newGroupFor(t)}
  ];
  Object.keys(GROUPS).forEach(c=>items.push({label:'● '+(GROUPS[c].name||c),fn:()=>{t.group=c;t.pinned=false;regroup();renderTabs();saveSpace();}}));
  if(t.group)items.push({label:tr('ungroup'),fn:()=>{t.group=null;regroup();renderTabs();saveSpace();}});
  items.push({sep:1});
  SPD.list.forEach(sp=>{if(sp.id!==SPD.active&&!t.priv)items.push({label:'◧ '+tr('moveTo')+': '+spaceName(sp),fn:()=>moveTabToSpace(t,sp.id)});});
  items.push({sep:1},{label:tr('closeOthers'),fn:()=>{tabs.filter(x=>x.id!==t.id&&!x.pinned).forEach(x=>closeTab(x.id));activate(t.id);}},{label:tr('restore'),disabled:!closedStack.length,fn:restoreClosed},{label:tr('closeTab'),fn:()=>closeTab(t.id)});
  showMenu(ev.clientX,ev.clientY,items);
}
async function newGroupFor(t){
  const n=await askText(tr('groupName'),'');if(n===null)return;
  const c=COLORS.find(x=>!GROUPS[x])||('hsl('+Math.floor(Math.random()*360)+',60%,60%)');
  GROUPS[c]={name:n,collapsed:false};t.group=c;t.pinned=false;regroup();renderTabs();saveSpace();
}
function toggleGroup(g){GROUPS[g]=GROUPS[g]||{};GROUPS[g].collapsed=!GROUPS[g].collapsed;renderTabs();saveSpace();}
function groupMenu(ev,g){
  showMenu(ev.clientX,ev.clientY,[
    {label:tr('rename'),fn:async()=>{const n=await askText(tr('groupName'),(GROUPS[g]||{}).name||'');if(n!==null){GROUPS[g]=GROUPS[g]||{};GROUPS[g].name=n;renderTabs();saveSpace();}}},
    {label:tr('collapse'),fn:()=>toggleGroup(g)},
    {label:tr('ungroup'),fn:()=>{tabs.forEach(t=>{if(t.group===g)t.group=null;});delete GROUPS[g];regroup();renderTabs();saveSpace();}},
    {label:tr('closeGroup'),fn:()=>{tabs.filter(t=>t.group===g).forEach(t=>closeTab(t.id));delete GROUPS[g];saveSpace();}}
  ]);
}

/* ---------- المساحات (Spaces) ---------- */
const spaceName=sp=>sp.d?tr('sp_'+sp.id):sp.name;
function renderSpaceBtn(){const sp=SPD.list.find(s=>s.id===SPD.active)||SPD.list[0];$('#bSpace').textContent='◧ '+spaceName(sp);}
function saveSpace(now){
  clearTimeout(sessT);
  const run=()=>{
    const real=tabs.filter(x=>!x.priv&&!x.app&&isHttp(x.url));
    const t=real.map(x=>({url:x.url,title:x.title,pinned:x.pinned,group:x.group}));
    const act=Math.max(0,real.indexOf(cur()));
    SPD.tabs[SPD.active]=t;SPD.bm[SPD.active]=BM;SPD.groups[SPD.active]=GROUPS;SPD.act[SPD.active]=act;
    API.invoke('space:save',SPD.active,{tabs:t,bm:BM,groups:GROUPS,act:act});
  };
  if(now)run();else sessT=setTimeout(run,500);
}
function spaceMenu(){
  const r=$('#bSpace').getBoundingClientRect(),items=[];
  SPD.list.forEach(sp=>items.push({label:(sp.id===SPD.active?'✓ ':'    ')+spaceName(sp),fn:()=>switchSpace(sp.id)}));
  items.push({sep:1},{label:tr('newSpace'),fn:createSpace});
  const c=SPD.list.find(s=>s.id===SPD.active);
  if(c&&!c.d)items.push({label:tr('renameSpace'),fn:renameSpace},{label:tr('delSpace'),fn:deleteSpace});
  showMenu(r.left,r.bottom+4,items);
}
function switchSpace(id){
  if(id===SPD.active||!SPD.list.some(s=>s.id===id))return;
  saveSpace(true);closeSplit();
  tabs.filter(x=>!x.priv).forEach(x=>{if(x.wv){try{x.wv.remove();}catch(_){}}});
  tabs=tabs.filter(x=>x.priv);closedStack=[];
  SPD.active=id;API.invoke('space:meta',SPD.list,SPD.active);
  BM=(SPD.bm[id]||[]).slice();GROUPS=SPD.groups[id]||{};
  const saved=SPD.tabs[id]||[];
  saved.forEach(s=>newTab(s.url,{pinned:s.pinned,group:s.group,lazy:true,noActivate:true,title:s.title}));
  const real=tabs.filter(x=>!x.priv);
  if(!real.length)newTab();else activate(real[Math.min(SPD.act[id]||0,real.length-1)].id);
  renderSpaceBtn();renderBmBar();updateStar();renderTabs();
}
async function createSpace(){
  const n=await askText(tr('spaceName'),'');if(!n)return;
  const id='x'+Date.now().toString(36);
  SPD.list.push({id:id,name:n.slice(0,40),d:0});SPD.tabs[id]=[];SPD.bm[id]=[];SPD.groups[id]={};SPD.act[id]=0;
  API.invoke('space:meta',SPD.list,SPD.active);switchSpace(id);
}
async function renameSpace(){
  const c=SPD.list.find(s=>s.id===SPD.active);if(!c||c.d)return;
  const n=await askText(tr('spaceName'),c.name);if(!n)return;
  c.name=n.slice(0,40);API.invoke('space:meta',SPD.list,SPD.active);renderSpaceBtn();
}
function deleteSpace(){
  const c=SPD.list.find(s=>s.id===SPD.active);if(!c||c.d||!confirm(tr('confirmDelSpace')))return;
  const id=c.id,next=SPD.list.find(s=>s.id!==id);
  switchSpace(next.id);
  SPD.list=SPD.list.filter(s=>s.id!==id);delete SPD.tabs[id];delete SPD.bm[id];delete SPD.groups[id];delete SPD.act[id];
  API.invoke('space:meta',SPD.list,SPD.active);API.invoke('space:delete',id);
}
function moveTabToSpace(t,id){
  if(id===SPD.active||!isHttp(t.url))return;
  const arr=SPD.tabs[id]=SPD.tabs[id]||[];
  arr.push({url:t.url,title:t.title,pinned:t.pinned,group:null});
  API.invoke('space:save',id,{tabs:arr});
  closeTab(t.id,true);toast(tr('moved'));
}

/* ---------- العرض المقسّم ---------- */
function enterSplit(urlB){
  const a=cur();
  if(!a||a.isNew||!a.wv||a.lazy){toast(tr('noPage'));return;}
  if(split)closeSplit();
  const b=newTab(urlB||curEng().home,{priv:a.priv,noActivate:true,part:a.part});
  split={a:a.id,b:b.id,dir:'v',ratio:50};
  showActive();renderTabs();
}
function closeSplit(){if(!split)return;split=null;showActive();renderTabs();}
function toggleSplit(){if(split)closeSplit();else enterSplit();}
function splitDir(){if(!split){toast(tr('noPage'));return;}split.dir=split.dir==='v'?'h':'v';layoutSplit();}
function openInSplit(url,op){
  if(split&&op&&inSplit(op.id)){const oid=split.a===op.id?split.b:split.a,o=tabs.find(x=>x.id===oid);if(o){navigate(o,url);return;}}
  if(op&&op.id!==activeId)activate(op.id);
  enterSplit(url);
}
function layoutSplit(){
  const bar=$('#splitbar');
  tabs.forEach(x=>{if(x.wv){x.wv.style.left='';x.wv.style.top='';x.wv.style.width='';x.wv.style.height='';}});
  if(!(split&&inSplit(activeId))){bar.hidden=true;return;}
  const A=tabs.find(x=>x.id===split.a),B=tabs.find(x=>x.id===split.b);
  if(!A||!B||!A.wv||!B.wv){bar.hidden=true;return;}
  const r=split.ratio;
  if(split.dir==='v'){
    A.wv.style.width=r+'%';B.wv.style.left=r+'%';B.wv.style.width=(100-r)+'%';
    bar.className='v';bar.style.cssText='left:calc('+r+'% - 3px)';
  }else{
    A.wv.style.height=r+'%';B.wv.style.top=r+'%';B.wv.style.height=(100-r)+'%';
    bar.className='h';bar.style.cssText='top:calc('+r+'% - 3px)';
  }
  bar.hidden=false;
}
function splitDrag(){
  const sh=$('#dragShield');sh.hidden=false;
  const mv=e=>{if(!split)return;const r=$('#content').getBoundingClientRect();split.ratio=Math.max(15,Math.min(85,split.dir==='v'?(e.clientX-r.left)*100/r.width:(e.clientY-r.top)*100/r.height));layoutSplit();};
  const up=()=>{sh.hidden=true;document.removeEventListener('mousemove',mv);document.removeEventListener('mouseup',up);};
  document.addEventListener('mousemove',mv);document.addEventListener('mouseup',up);
}

/* ---------- تعليق التبويبات (Tab Sleep) ---------- */
function exceptHost(host){return (S.sleepExcept||'').split(/[\s,;]+/).filter(Boolean).some(x=>host===x||host.endsWith('.'+x));}
function sleepTab(t,force){
  if(!t||!t.wv||t.priv||!isHttp(t.url))return false;
  if(t.id===activeId||inSplit(t.id)||t.audible)return false;
  const host=hostOf(t.url);
  if(!force&&exceptHost(host))return false;
  if(Object.keys(dlMap).some(k=>dlMap[k].state==='progressing'&&hostOf(dlMap[k].url)===host))return false;
  t.lazy=t.url;try{t.wv.remove();}catch(_){}
  t.wv=null;t.ready=false;t.wcid=null;t.loading=false;t.audible=false;t.sh=0;
  renderTabs();return true;
}
function sleepOthers(){let n=0;tabs.forEach(t=>{if(sleepTab(t,false))n++;});toast('💤 '+n);}
function sleepTick(){
  if(!(S.sleepMin>0))return;
  const now=Date.now(),lim=S.sleepMin*60000;
  tabs.forEach(t=>{if(t.id===activeId||inSplit(t.id))t.last=now;});
  tabs.forEach(t=>{if(now-t.last>lim)sleepTab(t,false);});
}

/* ---------- شريط الأدوات / العنوان ---------- */
function syncToolbar(){
  const a=cur();if(!a)return;
  if(document.activeElement!==addr){addr.value=a.isNew?'':a.url;renderHL();}
  const lock=$('#lock');
  if(a.isNew||!a.url){lock.textContent='🔍';lock.className='';lock.title='';}
  else if(a.risk){lock.textContent='⚠';lock.className='danger';lock.title=riskText(a.risk);}
  else if(/^https:/i.test(a.url)){lock.textContent='🔒';lock.className='secure';lock.title='HTTPS';}
  else{lock.textContent='⚠';lock.className='warn';lock.title=tr('notSecure');}
  let cb=false,cf=false;
  try{if(a.wv&&a.ready){cb=a.wv.canGoBack();cf=a.wv.canGoForward();}}catch(_){}
  $('#bBack').disabled=!cb;$('#bFwd').disabled=!cf;
  $('#bReload').textContent=a.loading?'✕':'⟳';
  $('#bSplit').style.color=split?'var(--acc)':'';
  updateStar();
}
function updShield(){const a=cur(),n=(a&&a.sh)||0;$('#shN').textContent=n||'';$('#shN').hidden=!n;}
function updateStar(){const a=cur(),on=a&&BM.some(b=>b.url===a.url);$('#bStar').textContent=on?'★':'☆';$('#bStar').style.color=on?'#ffb44c':'';}
function go(text){text=(text||'').trim();if(!text)return;const a=cur();if(!a)return;navigate(a,toUrl(text));}
function reload(){const a=cur();if(!a||!a.wv)return;try{if(a.loading)a.wv.stop();else a.wv.reload();}catch(_){}}
function goBack(){const a=cur();try{if(a&&a.wv&&a.wv.canGoBack())a.wv.goBack();}catch(_){}}
function goFwd(){const a=cur();try{if(a&&a.wv&&a.wv.canGoForward())a.wv.goForward();}catch(_){}}
function goHome(){const a=cur();if(!a)return;if(S.home&&isHttp(S.home))navigate(a,S.home);else{if(split)closeSplit();a.isNew=true;a.url='';a.title=tr('newTab');showActive();renderTabs();syncToolbar();}}
function autoComplete(){
  const v=addr.value;if(!v||/\s/.test(v)||addr.selectionStart!==v.length)return;
  const vl=v.toLowerCase().replace(/^https?:\/\//,'').replace(/^www\./,'');if(!vl)return;
  const hasPath=/[\/?#]/.test(vl),cands=BM.map(b=>b.url).concat(HIST.map(x=>x.url));
  for(let i=0;i<cands.length;i++){
    const s=cands[i].replace(/^https?:\/\/(www\.)?/i,''),comp=hasPath?s:s.split(/[\/?#]/)[0];
    if(comp.toLowerCase().indexOf(vl)===0&&comp.length>vl.length){addr.value=v+comp.slice(vl.length);addr.setSelectionRange(v.length,addr.value.length);return;}
  }
}
function updateSugg(){
  const q=typed.trim(),ql=q.toLowerCase();suggItems=[];selIdx=-1;
  if(!q){closeSugg();return;}
  suggItems.push({kind:'go',text:q,url:null});
  const seen={};
  const add=(kind,text,url,tid)=>{if(suggItems.length>=10||seen[url])return;if(url.toLowerCase().indexOf(ql)>=0||(text||'').toLowerCase().indexOf(ql)>=0){seen[url]=1;suggItems.push({kind:kind,text:text||url,url:url,tid:tid});}};
  if(S.suggestTabs)tabs.forEach(t=>{if(isHttp(t.url)&&t.id!==activeId)add('tab',t.title,t.url,t.id);});
  if(S.suggestBm)BM.forEach(b=>add('bm',b.title,b.url));
  if(S.suggestHist)HIST.slice(0,500).forEach(x=>add('hist',x.title,x.url));
  const a=cur();
  if(S.suggestRemote&&!looksLikeUrl(q)&&!(a&&a.priv)){
    clearTimeout(remoteT);
    remoteT=setTimeout(async()=>{const r=await API.invoke('sugg:remote',q);if(typed.trim()!==q)return;r.forEach(s=>{if(suggItems.length<13&&!suggItems.some(i=>i.text===s))suggItems.push({kind:'sr',text:s,url:null});});renderSugg();},220);
  }
  renderSugg();
}
function pick(it){closeSugg();if(it.kind==='tab'&&it.tid)activate(it.tid);else go(it.url||it.text);addr.blur();}
function renderSugg(){
  sugg.innerHTML='';
  suggItems.forEach((it,i)=>{
    const ic={go:'',tab:'▭ ',bm:'★ ',hist:'🕘 ',sr:'🔍 '}[it.kind];
    const label=it.kind==='go'?(looksLikeUrl(it.text)?'→ '+it.text:'🔍 '+tr('searchFor')+' "'+it.text+'"'):(ic+it.text);
    const el=h('div',{class:'si'+(i===selIdx?' sel':'')},h('div',{class:'grow'},h('div',{class:'t1',text:label}),it.url&&it.url!==it.text?h('div',{class:'u',text:it.url}):null));
    el.addEventListener('mousedown',e=>{e.preventDefault();pick(it);});
    sugg.appendChild(el);
  });
  sugg.hidden=!suggItems.length;
}
function closeSugg(){suggItems=[];selIdx=-1;sugg.hidden=true;}

/* ---------- السجل / المفضلة ---------- */
function histAdd(url,title,titleOnly){
  if(!isHttp(url))return;
  const i=HIST.findIndex(x=>x.url===url);let n=1;
  if(i>=0){n=(HIST[i].n||1)+(titleOnly?0:1);HIST.splice(i,1);}
  HIST.unshift({url:url,title:title||'',ts:Date.now(),n:n});
  if(HIST.length>5000)HIST.length=5000;
  API.invoke('history:add',{url:url,title:title||'',titleOnly:!!titleOnly});
}
function toggleBookmark(){
  const a=cur();if(!a||!isHttp(a.url))return;
  const i=BM.findIndex(b=>b.url===a.url);
  if(i>=0){BM.splice(i,1);toast(tr('unbookmarked'));}else{BM.unshift({url:a.url,title:a.title,ts:Date.now()});toast(tr('bookmarked'));}
  saveSpace();updateStar();renderBmBar();if(curPanel==='bm')renderBm();
}
function renderBmBar(){
  const bar=$('#bmbar');bar.innerHTML='';
  if(!S.showBmBar||!BM.length){bar.hidden=true;return;}
  bar.hidden=false;
  BM.slice(0,14).forEach(b=>{
    const c=h('div',{class:'chip',title:b.url},h('span',{text:'★'}),h('span',{text:b.title||b.url}));
    c.addEventListener('click',()=>go(b.url));
    c.addEventListener('auxclick',e=>{if(e.button===1){e.preventDefault();newTab(b.url);}});
    bar.appendChild(c);
  });
}

/* ---------- القوائم ---------- */
function showMenu(x,y,items){
  const m=$('#ctx');m.innerHTML='';
  items.forEach(it=>{
    if(it.sep){m.appendChild(h('div',{class:'sep'}));return;}
    const b=h('button',{class:'mi',text:it.label});if(it.disabled)b.disabled=true;
    b.addEventListener('click',()=>{hideMenu();if(it.fn)it.fn();});m.appendChild(b);
  });
  $('#ctxBg').hidden=false;m.hidden=false;
  const r=m.getBoundingClientRect();
  m.style.left=Math.max(4,Math.min(x,innerWidth-r.width-4))+'px';
  m.style.top=Math.max(4,Math.min(y,innerHeight-r.height-4))+'px';
}
function hideMenu(){$('#ctx').hidden=true;$('#ctxBg').hidden=true;}
function mainMenu(){
  const r=$('#bMenu').getBoundingClientRect();
  showMenu(Math.max(4,r.right-250),r.bottom+4,[
    {label:tr('newTab')+'  Ctrl+T',fn:()=>newTab()},{label:tr('newPriv')+'  Ctrl+Shift+N',fn:()=>newTab(null,{priv:true})},{label:tr('restore')+'  Ctrl+Shift+T',fn:restoreClosed},{sep:1},
    {label:tr('cmdT'),fn:openCmd},{label:tr('split'),fn:toggleSplit},{label:tr('splitDir'),fn:splitDir},{sep:1},
    {label:tr('bookmarks'),fn:()=>openPanel('bm')},{label:tr('history')+'  Ctrl+H',fn:()=>openPanel('hist')},{label:tr('downloads')+'  Ctrl+J',fn:()=>openPanel('dl')},{label:tr('notes'),fn:()=>openPanel('notes')},{label:tr('clipT'),fn:()=>openPanel('clip')},{label:tr('passwords'),fn:()=>openPanel('pw')},{sep:1},
    {label:tr('find')+'  Ctrl+F',fn:openFind},{label:tr('zoomIn'),fn:()=>zoom(0.5)},{label:tr('zoomOut'),fn:()=>zoom(-0.5)},{label:tr('zoomReset'),fn:()=>zoom(0)},{sep:1},
    {label:tr('reader'),fn:readerMode},{label:tr('translate'),fn:translatePage},{label:tr('print'),fn:()=>tabAct('pdf')},
    {label:tr('c_capture'),fn:()=>capture('visible')},{label:tr('c_caparea'),fn:()=>capture('area')},{label:tr('c_capfull'),fn:()=>capture('full')},{label:tr('devtools')+'  F12',fn:()=>tabAct('devtools')},{sep:1},
    {label:tr('perfT'),fn:()=>openPanel('perf')},{label:tr('privacy'),fn:()=>openPanel('priv')},{label:tr('settings'),fn:()=>openPanel('set')}
  ]);
}

/* ---------- أدوات الصفحة ---------- */
function setProf(host,p){
  if(!host)return;
  const o=PROF[host]=PROF[host]||{};
  if(p.perms){o.perms=o.perms||{};Object.keys(p.perms).forEach(k=>{if(p.perms[k]==='ask')delete o.perms[k];else o.perms[k]=p.perms[k];});}
  ['zoom','autoplay','shield'].forEach(k=>{if(p[k]!==undefined)o[k]=p[k];});
  API.invoke('prof:set',host,p);
}
function zoom(d){
  const a=cur();if(!a||!a.wv||!a.ready||!isHttp(a.url))return;
  const host=hostOf(a.url),c=(PROF[host]&&typeof PROF[host].zoom==='number')?PROF[host].zoom:0;
  const z=d===0?0:Math.max(-3,Math.min(5,c+d));
  setProf(host,{zoom:z});try{a.wv.setZoomLevel(z);}catch(_){}
  toast(Math.round(Math.pow(1.2,z)*100)+'%');
}
function openFind(){const a=cur();if(!a||!a.wv)return;$('#findbar').hidden=false;$('#fq').focus();$('#fq').select();}
function closeFind(){$('#findbar').hidden=true;const a=cur();try{if(a&&a.wv)a.wv.stopFindInPage('clearSelection');}catch(_){}$('#fcount').textContent='';}
function doFind(fwd,next){const a=cur(),v=$('#fq').value;if(!a||!a.wv)return;try{if(!v){a.wv.stopFindInPage('clearSelection');$('#fcount').textContent='';return;}a.wv.findInPage(v,next?{findNext:true,forward:fwd}:{});}catch(_){}}
async function tabAct(kind){
  const a=cur();
  if(!a||!a.wv||!a.ready||!a.wcid||!isHttp(a.url)){toast(tr('noPage'));return;}
  let r;
  if(kind==='pdf')r=await API.invoke('tab:pdf',a.wcid);
  else if(kind==='devtools'){await API.invoke('tab:devtools',a.wcid);return;}
  if(r&&r.ok)toast(tr('saved'));else if(r&&r.error)toast(r.error);
}
function readerMode(){
  const a=cur();if(!a||!a.wv||!a.ready||!isHttp(a.url)){toast(tr('noPage'));return;}
  const P=Object.assign({},S.reader,{back:tr('rBack'),fail:tr('rFail')});
  a.wv.executeJavaScript('('+readerInject.toString()+')('+JSON.stringify(P)+')').catch(function(){});
}
function saveReaderPrefs(p){
  if(!p||typeof p!=='object')return;
  S.reader={size:+p.size||19,font:p.font||'serif',width:+p.width||720,theme:p.theme||'sepia'};
  API.invoke('db:set','settings',{reader:S.reader});
}
function translatePage(){const a=cur();if(!a||!isHttp(a.url)){toast(tr('noPage'));return;}navigate(a,'https://translate.google.com/translate?sl=auto&tl='+S.lang+'&u='+encodeURIComponent(a.url));}

/* ---------- معاينة الروابط ---------- */
function linkPreview(url){
  const c=$('#lpv');clearTimeout(lpT);
  if(!url){lpT=setTimeout(function(){if(!lpHover)c.hidden=true;},1800);return;}
  if(!isHttp(url))return;
  c.innerHTML='';
  const r=riskOf(url),known=BM.concat(HIST).find(x=>x.url===url);
  const d=h('div',{class:'lpd'});d.innerHTML=highlight(url);
  c.appendChild(h('div',{class:'r1',text:hostOf(url)+(/^https:/i.test(url)?' 🔒':' ⚠')}));
  c.appendChild(d);
  if(known&&known.title)c.appendChild(h('div',{class:'r2',text:known.title}));
  if(r)c.appendChild(h('div',{class:'lpw',text:riskText(r)}));
  c.appendChild(h('div',{class:'acts'},
    h('button',{text:tr('openTab'),onclick:()=>{newTab(url,{priv:!!(cur()&&cur().priv)});c.hidden=true;}}),
    h('button',{text:tr('openSplit'),onclick:()=>{openInSplit(url,cur());c.hidden=true;}}),
    h('button',{text:tr('copyUrl'),onclick:()=>{API.invoke('clip:write',url);toast(tr('copied'));}})));
  c.hidden=false;
}

/* ---------- Smart Capture ---------- */
const Ed={base:null,ops:[],tool:'pen',cur:null};
async function capture(mode){
  const a=cur();
  if(!a||!a.wv||!a.ready||!a.wcid||!isHttp(a.url)){toast(tr('noPage'));return;}
  const r=await API.invoke('cap:data',a.wcid,mode==='full');
  if(r.error){toast(r.error);return;}
  if(mode==='full'&&!r.full)toast(tr('fullFail'));
  openEditor(r.data,mode==='area');
}
function openEditor(url,crop){
  const im=new Image();
  im.onload=function(){const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;c.getContext('2d').drawImage(im,0,0);Ed.base=c;Ed.ops=[];Ed.cur=null;setTool(crop?'crop':'pen');$('#shot').hidden=false;edDraw();};
  im.src=url;
}
function setTool(t){Ed.tool=t;$$('#shotBar [data-t]').forEach(b=>b.classList.toggle('on',b.dataset.t===t));}
function drawOp(x,o){
  x.save();x.strokeStyle=o.c;x.fillStyle=o.c;x.lineWidth=o.w;x.lineCap='round';x.lineJoin='round';
  if(o.t==='pen'){x.beginPath();o.p.forEach((q,i)=>{if(i)x.lineTo(q[0],q[1]);else x.moveTo(q[0],q[1]);});x.stroke();}
  else if(o.t==='rect'){x.strokeRect(o.x1,o.y1,o.x2-o.x1,o.y2-o.y1);}
  else if(o.t==='ellipse'){x.beginPath();x.ellipse((o.x1+o.x2)/2,(o.y1+o.y2)/2,Math.abs(o.x2-o.x1)/2,Math.abs(o.y2-o.y1)/2,0,0,Math.PI*2);x.stroke();}
  else if(o.t==='arrow'){const a=Math.atan2(o.y2-o.y1,o.x2-o.x1),hl2=Math.max(12,o.w*4);x.beginPath();x.moveTo(o.x1,o.y1);x.lineTo(o.x2,o.y2);x.stroke();x.beginPath();x.moveTo(o.x2,o.y2);x.lineTo(o.x2-hl2*Math.cos(a-0.45),o.y2-hl2*Math.sin(a-0.45));x.lineTo(o.x2-hl2*Math.cos(a+0.45),o.y2-hl2*Math.sin(a+0.45));x.closePath();x.fill();}
  else if(o.t==='text'){x.font='bold '+(o.w*5+10)+'px Segoe UI,Tahoma,sans-serif';x.textBaseline='top';x.fillText(o.s,o.x1,o.y1);}
  else if(o.t==='crop'){x.setLineDash([8,6]);x.strokeStyle='#ffffff';x.lineWidth=2;x.strokeRect(o.x1,o.y1,o.x2-o.x1,o.y2-o.y1);}
  x.restore();
}
function edDraw(){const cv=$('#cv');cv.width=Ed.base.width;cv.height=Ed.base.height;const x=cv.getContext('2d');x.drawImage(Ed.base,0,0);Ed.ops.forEach(o=>drawOp(x,o));if(Ed.cur)drawOp(x,Ed.cur);}
function edFlat(){const c=document.createElement('canvas');c.width=Ed.base.width;c.height=Ed.base.height;const x=c.getContext('2d');x.drawImage(Ed.base,0,0);Ed.ops.forEach(o=>drawOp(x,o));return c;}
function edPt(e){const cv=$('#cv'),r=cv.getBoundingClientRect();return [(e.clientX-r.left)*cv.width/r.width,(e.clientY-r.top)*cv.height/r.height];}
function edBind(){
  const cv=$('#cv');
  cv.addEventListener('mousedown',async e=>{
    if(!Ed.base)return;
    const p=edPt(e),c=$('#shC').value,w=+$('#shW').value;
    if(Ed.tool==='text'){const s=await askText(tr('notes'),'');if(s){Ed.ops.push({t:'text',x1:p[0],y1:p[1],c:c,w:w,s:s});edDraw();}return;}
    Ed.cur=Ed.tool==='pen'?{t:'pen',p:[p],c:c,w:w}:{t:Ed.tool,x1:p[0],y1:p[1],x2:p[0],y2:p[1],c:c,w:w};
  });
  cv.addEventListener('mousemove',e=>{if(!Ed.cur)return;const p=edPt(e);if(Ed.cur.t==='pen')Ed.cur.p.push(p);else{Ed.cur.x2=p[0];Ed.cur.y2=p[1];}edDraw();});
  window.addEventListener('mouseup',()=>{
    const o=Ed.cur;if(!o)return;Ed.cur=null;
    if(o.t==='crop'){
      const x=Math.min(o.x1,o.x2),y=Math.min(o.y1,o.y2),w=Math.abs(o.x2-o.x1),hh=Math.abs(o.y2-o.y1);
      if(w>=4&&hh>=4){const f=edFlat(),c=document.createElement('canvas');c.width=Math.round(w);c.height=Math.round(hh);c.getContext('2d').drawImage(f,x,y,w,hh,0,0,c.width,c.height);Ed.base=c;Ed.ops=[];}
    }else Ed.ops.push(o);
    edDraw();
  });
  $$('#shotBar [data-t]').forEach(b=>{b.onclick=()=>setTool(b.dataset.t);});
  $('#shUndo').onclick=()=>{Ed.ops.pop();edDraw();};
  $('#shX').onclick=()=>{$('#shot').hidden=true;Ed.base=null;};
  $('#shSave').onclick=async()=>{const f=$('#shF').value,mime=f==='jpg'?'image/jpeg':f==='webp'?'image/webp':'image/png';const r=await API.invoke('cap:save',edFlat().toDataURL(mime,0.92),f);if(r.ok)toast(tr('saved'));else if(r.error)toast(r.error);};
  $('#shCopy').onclick=async()=>{await API.invoke('cap:clip',edFlat().toDataURL('image/png'));toast(tr('copied'));};
}

/* ---------- الصفحة الرئيسية ---------- */
function renderNewTab(){
  const el=$('#newtab');el.className='bg-'+(S.bg||'aurora');el.innerHTML='';
  const box=h('div',{class:'ntbox'});
  box.appendChild(h('div',{class:'logo',text:'SEIFRO'}));
  box.appendChild(h('div',{class:'tag',text:'Explore Beyond.'}));
  const hr=new Date().getHours();
  box.appendChild(h('div',{class:'greet',text:tr(hr<12?'gMorning':hr<18?'gAfternoon':'gEvening')}));
  box.appendChild(h('div',{class:'date',id:'ntDate'}));
  const sf=h('input',{id:'ntSearch',class:'ntsearch',placeholder:tr('searchPh')+' — '+curEng().name,autocomplete:'off',spellcheck:'false'});
  sf.addEventListener('keydown',e=>{if(e.key==='Enter'&&sf.value.trim())go(sf.value);});
  box.appendChild(sf);
  const sites=[],seen={};
  BM.concat(HIST.slice().sort((a,b)=>(b.n||1)-(a.n||1))).concat(DEFSITES).forEach(x=>{try{const u=new URL(x.url);if(sites.length<12&&!seen[u.host]){seen[u.host]=1;sites.push({url:x.url,title:x.title||u.host,host:u.host});}}catch(e){}});
  const tiles=h('div',{class:'tiles'});
  sites.forEach(s=>tiles.appendChild(h('div',{class:'tile',title:s.url,onclick:()=>go(s.url)},h('div',{class:'tl',text:(s.host.replace(/^www\./,'')[0]||'?').toUpperCase()}),h('div',{class:'tn',text:s.title}))));
  box.appendChild(tiles);
  if(S.showClock)box.appendChild(h('div',{class:'widget',id:'ntClock'}));
  box.appendChild(h('div',{class:'apps'},
    h('button',{text:'💬 '+tr('messages'),onclick:()=>openApp('messages',false)}),
    h('button',{text:'🌐 '+tr('translator'),onclick:()=>openApp('translator',false)}),
    h('button',{text:'✦ '+tr('ai'),onclick:()=>openPanel('ai')}),
    h('button',{text:'⚙ '+tr('settings'),onclick:()=>openPanel('set')})));
  el.appendChild(box);tickClock();
}
function tickClock(){
  const d=new Date(),loc={ar:'ar',fr:'fr-FR',en:'en-US'}[S.lang]||'en-US';
  const de=$('#ntDate');if(de)de.textContent=d.toLocaleDateString(loc,{weekday:'long',year:'numeric',month:'long',day:'numeric'});
  const c=$('#ntClock');if(c)c.textContent='🕒 '+d.toLocaleTimeString(loc,{hour:'2-digit',minute:'2-digit'});
}
setInterval(tickClock,15000);

/* ---------- التطبيقات ---------- */
function openApp(k,side){
  const url=APPS[k];if(!url)return;
  if(side){
    openPanel('app');const host=$('#appHost');
    if(host.dataset.k!==k){host.innerHTML='';const wv=document.createElement('webview');wv.setAttribute('partition','persist:sp-apps');wv.setAttribute('allowpopups','true');wv.setAttribute('src',url);wv.style.cssText='width:100%;height:100%';host.appendChild(wv);host.dataset.k=k;}
    $('#dtitle').textContent=tr(k);return;
  }
  let tab=tabs.find(x=>x.app===k);
  if(tab){activate(tab.id);return;}
  tab=newTab(url,{app:k,part:'persist:sp-apps'});
}

/* ---------- اللوحة الجانبية ---------- */
function openPanel(name){
  const d=$('#drawer');d.hidden=false;curPanel=name;
  $$('.panel').forEach(p=>{p.hidden=p.id!=='p-'+name;});
  $$('#dnav button').forEach(b=>b.classList.toggle('on',b.dataset.p===name));
  $('#dtitle').textContent=name==='app'?'SEIF':tr(PTITLE[name]);
  if(name==='bm')renderBm();else if(name==='hist')renderHist();else if(name==='dl')renderDl();else if(name==='pw')renderPw();
  else if(name==='priv')renderPriv();else if(name==='set')renderSet();else if(name==='ai')renderAiOpen();
  else if(name==='notes')renderNotes();else if(name==='clip')renderClip();else if(name==='perf'){$('#pfSleep').value=S.sleepM
