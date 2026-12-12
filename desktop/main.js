/* Notes: desktop app.
   The page (web/index.html) is the same one the browser version uses. Instead of a local web server, the page is served
   from a private notes://app address that only this app's window can load, and the same /api/... requests are answered here:
   listing the notes folder, reading and saving notes, pasted images, rename/move, Recycle Bin, open in default app. */
const { app, BrowserWindow, protocol, shell, dialog, Menu, screen } = require('electron');
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), crypto = require('crypto');
const { Readable } = require('stream');

const WEB = path.join(__dirname, 'web');
const ORIGIN = 'notes://app';
const TOKEN = crypto.randomBytes(24).toString('base64url');
const UPLOAD_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif']);
const MAX_UPLOAD = 50 * 1024 * 1024, MAX_MD = 5 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', 'site-packages', '$recycle.bin', 'system volume information']);
const SKIP_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
const MIME = {
  md: 'text/markdown; charset=utf-8', txt: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8', json: 'application/json; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg',
  js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', html: 'text/plain; charset=utf-8',
};

// --root and --selftest are for testing only; they use a separate, throwaway settings folder.
const argVal = n => { const i = process.argv.indexOf(n); return i > 0 && i < process.argv.length - 1 ? process.argv[i + 1] : null; };
const TEST_ROOT = argVal('--root'), SELFTEST = argVal('--selftest');
if (TEST_ROOT || SELFTEST) app.setPath('userData', path.join(os.tmpdir(), 'notes-app-test-profile'));

/* ---------- dev mode: started from source (the "Notes (Dev)" shortcut or npm start), not installed ----------
   Each start (and Ctrl+R) rebuilds the page from ../index.html, ../lib and ../editor-src, so a change shows up
   by just reopening the app. main.js changes need a restart. "npm run dev-shortcut" makes the shortcuts. */
const DEV = !app.isPackaged;
const DEV_ID = 'local.notes.dev';
function devRebuild() {
  const problems = [];
  try { // rebuild the editor bundle if its source is newer
    const src = path.join(__dirname, '..', 'editor-src'), out = path.join(__dirname, '..', 'lib', 'editor.js');
    if (fs.existsSync(src) && fs.statSync(path.join(src, 'editor.js')).mtimeMs > (fs.existsSync(out) ? fs.statSync(out).mtimeMs : 0))
      require('child_process').execSync('npm run build', { cwd: src, stdio: 'pipe', windowsHide: true });
  } catch (e) { problems.push('Building the editor failed, so the previous editor is used:\n' + String(e.stderr || e.message).slice(0, 1500)); }
  try { delete require.cache[require.resolve('./build-web.js')]; require('./build-web.js')(); }
  catch (e) { problems.push('Copying the page failed, so the previous copy is used:\n' + String(e.message).slice(0, 1500)); }
  INDEX = null;
  if (problems.length) dialog.showErrorBox('Notes (Dev)', problems.join('\n\n'));
}
async function makeDevShortcuts() {
  const { nativeImage } = require('electron');
  // Shortcut icons have to be .ico: wrap a 256-pixel PNG in an .ico header.
  const png = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.png')).resize({ width: 256, height: 256 }).toPNG();
  const head = Buffer.alloc(22); head.writeUInt16LE(1, 2); head.writeUInt16LE(1, 4); head.writeUInt16LE(1, 10); head.writeUInt16LE(32, 12);
  head.writeUInt32LE(png.length, 14); head.writeUInt32LE(22, 18);
  const ico = path.join(app.getPath('userData'), 'notes-dev.ico');
  fs.mkdirSync(path.dirname(ico), { recursive: true }); fs.writeFileSync(ico, Buffer.concat([head, png]));
  const opts = { target: process.execPath, args: `"${__dirname}"`, cwd: __dirname, icon: ico, iconIndex: 0, appUserModelId: DEV_ID, description: 'Notes, run from source' };
  const made = [];
  for (const dir of [path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'), app.getPath('desktop')]) {
    const lnk = path.join(dir, 'Notes (Dev).lnk');
    if (shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'replace' : 'create', opts)) made.push(lnk);
  }
  console.log('Shortcuts:\n' + made.join('\n'));
}

protocol.registerSchemesAsPrivileged([{ scheme: 'notes', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

/* ---------- settings ---------- */
const CONFIG = () => path.join(app.getPath('userData'), 'config.json');
const loadConfig = () => { try { return JSON.parse(fs.readFileSync(CONFIG(), 'utf8')); } catch { return {}; } };
const saveConfig = c => { fs.mkdirSync(path.dirname(CONFIG()), { recursive: true }); fs.writeFileSync(CONFIG(), JSON.stringify(c, null, 2)); };
const state = { root: null };

/* ---------- paths: everything stays inside the chosen folder ---------- */
class Refused extends Error {}
const realOrSelf = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const rootDir = () => realOrSelf(state.root);
function realDeep(p) { // resolve links in the part of the path that exists, keep the rest as typed
  let cur = p; const rest = [];
  while (!fs.existsSync(cur)) { const up = path.dirname(cur); if (up === cur) break; rest.unshift(path.basename(cur)); cur = up; }
  return path.join(realOrSelf(cur), ...rest);
}
function resolveRel(rel) {
  const parts = String(rel || '').replace(/\\/g, '/').split('/').filter(x => x && x !== '.');
  if (parts.some(x => x === '..' || x.includes(':'))) throw new Refused('bad path');
  const r = rootDir(), p = realDeep(path.join(r, ...parts));
  const inside = path.relative(r, p);
  if (inside.startsWith('..') || path.isAbsolute(inside)) throw new Refused('outside folder');
  return p;
}
const msOf = st => (st.mtimeNs / 1000000n).toString();
const mtime = async p => msOf(await fsp.stat(p, { bigint: true }));

async function scan(base) {
  const out = [];
  async function rec(dir, rel) {
    let ents; try { ents = await fsp.readdir(dir); } catch { return; }
    await Promise.all(ents.map(async n => {
      const l = n.toLowerCase();
      if (n.startsWith('.') || n.startsWith('~$') || SKIP_FILES.has(l)) return;
      const full = path.join(dir, n), p = rel ? rel + '/' + n : n;
      let st; try { st = await fsp.lstat(full, { bigint: true }); } catch { return; }
      if (st.isSymbolicLink()) return;
      if (st.isDirectory()) { if (SKIP_DIRS.has(l)) return; out.push({ p, d: 1, m: Number(st.mtimeNs / 1000000n) }); await rec(full, p); }
      else if (st.isFile()) out.push({ p, s: Number(st.size), m: Number(st.mtimeNs / 1000000n) });
    }));
  }
  await rec(base, '');
  return out;
}

/* ---------- responses ---------- */
const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const reply = (code, body = '', type = 'text/plain; charset=utf-8', extra = {}) => {
  if (body && typeof body === 'object' && !(body instanceof Buffer) && !(body instanceof ReadableStream)) { body = JSON.stringify(body); type = 'application/json; charset=utf-8'; }
  return new Response(code === 204 ? null : body, { status: code, headers: { 'Content-Type': type, ...BASE_HEADERS, ...extra } });
};
const typeOf = p => MIME[path.extname(p).slice(1).toLowerCase()] || 'application/octet-stream';

async function sendFile(p, req, extra = {}) {
  const st = await fsp.stat(p, { bigint: true }); const size = Number(st.size); const type = typeOf(p);
  const headers = { 'X-Mtime': msOf(st), 'Content-Disposition': 'inline', 'Accept-Ranges': 'bytes', ...extra };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') || '');
  if (range && size > 0) { // lets videos and audio seek
    let start = range[1] ? +range[1] : size - +range[2], end = range[1] && range[2] ? +range[2] : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) return reply(416, '', type, { 'Content-Range': `bytes */${size}` });
    const stream = Readable.toWeb(fs.createReadStream(p, { start, end }));
    return reply(206, stream, type, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) });
  }
  if (size > 8 * 1024 * 1024) return reply(200, Readable.toWeb(fs.createReadStream(p)), type, { ...headers, 'Content-Length': String(size) });
  return reply(200, await fsp.readFile(p), type, headers);
}

let INDEX = null, CSP = '';
async function handle(req) {
  const u = new URL(req.url); const route = u.pathname; const method = req.method;
  if (u.host !== 'app') return reply(404, 'not found');
  try {
    if (method === 'GET' && (route === '/' || route === '/index.html')) {
      if (!INDEX) {
        INDEX = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
        // Only the app's own script may run: HTML inside a note can't run scripts or event handlers.
        const hashes = [...INDEX.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => `'sha256-${crypto.createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`); // the browser hashes the script with its line endings turned into \n
        CSP = [`default-src 'self'`, `script-src 'self' ${hashes.join(' ')}`, `style-src 'self' 'unsafe-inline'`, `img-src 'self' data: blob: https: http:`,
          `media-src 'self' data: blob: https:`, `font-src 'self' data:`, `connect-src 'self'`, `frame-src 'self'`, `object-src 'self'`, `base-uri 'none'`, `form-action 'none'`].join('; ');
      }
      return reply(200, INDEX.replace('__MDV_TOKEN__', TOKEN), 'text/html; charset=utf-8', { 'Content-Security-Policy': CSP });
    }
    if (method === 'GET' && route.startsWith('/lib/')) {
      const libDir = path.join(WEB, 'lib'); const f = path.join(WEB, decodeURIComponent(route));
      if (!f.startsWith(libDir + path.sep) || !fs.existsSync(f)) return reply(404, 'not found');
      return reply(200, await fsp.readFile(f), typeOf(f), { 'Cache-Control': DEV ? 'no-store' : 'max-age=86400' });
    }
    if (!route.startsWith('/api/')) return reply(404, 'not found');
    const tok = req.headers.get('x-token') || u.searchParams.get('t') || '';
    if (tok.length !== TOKEN.length || !crypto.timingSafeEqual(Buffer.from(tok), Buffer.from(TOKEN))) return reply(403, 'forbidden');
    const rel = u.searchParams.get('path') || '';

    if (method === 'GET') {
      if (route === '/api/tree') {
        const r = rootDir();
        if (!fs.existsSync(r) || !fs.statSync(r).isDirectory()) return reply(404, { error: `Folder not found: ${r}` });
        return reply(200, { root: r, rootName: path.basename(r) || r, entries: await scan(r) });
      }
      if (route === '/api/raw') {
        const p = resolveRel(rel);
        if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return reply(404, 'not found');
        return sendFile(p, req);
      }
      if (route === '/api/md-all') {
        const out = {};
        for (const e of await scan(rootDir())) {
          if (e.d || !e.p.toLowerCase().endsWith('.md') || e.s > MAX_MD) continue;
          try { out[e.p] = (await fsp.readFile(resolveRel(e.p))).toString('utf8'); } catch {}
        }
        return reply(200, out);
      }
      return reply(404, 'not found');
    }

    if (method === 'PUT' && route === '/api/raw') { // save a note
      const p = resolveRel(rel); const data = Buffer.from(await req.arrayBuffer());
      const expect = req.headers.get('x-expect-mtime');
      if (expect && !req.headers.get('x-force') && fs.existsSync(p) && (await mtime(p)) !== expect) return reply(409, { error: 'changed on disk', mtime: Number(await mtime(p)) });
      const tmp = path.join(path.dirname(p), '.~mdv-' + crypto.randomBytes(4).toString('hex') + '.tmp');
      await fsp.writeFile(tmp, data);
      try { await fsp.rename(tmp, p); } catch (e) { await fsp.rm(tmp, { force: true }); throw e; }
      return reply(200, { mtime: Number(await mtime(p)) });
    }

    if (method !== 'POST') return reply(405, 'method not allowed');
    if (route === '/api/upload') { // pasted/dropped image; never overwrites
      const p = resolveRel(rel);
      if (!UPLOAD_EXTS.has(path.extname(p).toLowerCase())) return reply(400, { error: 'only images can be uploaded' });
      const data = Buffer.from(await req.arrayBuffer());
      if (!data.length || data.length > MAX_UPLOAD) return reply(413, { error: 'image too large' });
      if (fs.existsSync(p)) return reply(409, { error: 'already exists' });
      await fsp.mkdir(path.dirname(p), { recursive: true });
      await fsp.writeFile(p, data, { flag: 'wx' });
      return reply(200, { mtime: Number(await mtime(p)) });
    }
    let b; try { b = JSON.parse(Buffer.from(await req.arrayBuffer()).toString('utf8') || '{}'); } catch { return reply(400, 'bad request'); }
    const need = k => { if (b[k] === undefined) throw Object.assign(new Error(`missing '${k}'`), { code400: true }); return b[k]; };
    if (route === '/api/create') {
      const p = resolveRel(need('path'));
      if (fs.existsSync(p)) return reply(409, { error: 'already exists' });
      if (b.dir) await fsp.mkdir(p, { recursive: true });
      else { await fsp.mkdir(path.dirname(p), { recursive: true }); await fsp.writeFile(p, b.content || '', { flag: 'wx' }); }
      return reply(200, { mtime: Number(await mtime(p)) });
    }
    if (route === '/api/rename') {
      const src = resolveRel(need('from')), dst = resolveRel(need('to'));
      if (!fs.existsSync(src)) return reply(404, { error: 'not found' });
      if (fs.existsSync(dst) && src.toLowerCase() !== dst.toLowerCase()) return reply(409, { error: 'already exists' });
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      await fsp.rename(src, dst);
      return reply(200, { ok: true });
    }
    if (route === '/api/open') {
      const err = await shell.openPath(resolveRel(need('path')));
      return err ? reply(500, err) : reply(200, { ok: true });
    }
    if (route === '/api/reveal') {
      const p = resolveRel(b.path || '');
      if (b.path && fs.existsSync(p)) shell.showItemInFolder(p); else shell.openPath(rootDir());
      return reply(200, { ok: true });
    }
    if (route === '/api/trash') {
      const p = resolveRel(need('path'));
      if (p.toLowerCase() === rootDir().toLowerCase()) return reply(403, { error: 'refusing to delete the whole folder' });
      await shell.trashItem(p);
      return reply(200, { ok: !fs.existsSync(p) });
    }
    if (route === '/api/pick-root') {
      const res = await dialog.showOpenDialog(win, { title: 'Choose the folder to open in Notes', defaultPath: state.root, properties: ['openDirectory'] });
      if (res.canceled || !res.filePaths.length) return reply(200, { cancelled: true });
      state.root = path.normalize(res.filePaths[0]);
      if (!TEST_ROOT) saveConfig({ ...loadConfig(), root: state.root });
      return reply(200, { root: state.root });
    }
    return reply(404, 'not found');
  } catch (e) {
    if (e instanceof Refused) return reply(403, e.message);
    if (e.code400) return reply(400, e.message);
    return reply(500, `${e.code || e.name}: ${e.message}`);
  }
}

/* ---------- the window ---------- */
let win = null;
const BOUNDS = () => path.join(app.getPath('userData'), 'window.json');
function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(BOUNDS(), 'utf8'));
    const area = screen.getDisplayMatching(b).workArea; // still on a connected screen?
    if (b.x + 100 > area.x && b.x < area.x + area.width - 100 && b.y >= area.y - 10 && b.y < area.y + area.height - 100) return b;
  } catch {}
  return { width: 1280, height: 820 };
}
const openExternal = url => { if (/^(https?|mailto):/i.test(url)) shell.openExternal(url); };

function createWindow() {
  const b = SELFTEST ? { width: 1280, height: 800 } : loadBounds();
  win = new BrowserWindow({
    ...b, ...(DEV ? { icon: path.join(__dirname, 'build', 'icon.png') } : {}), minWidth: 560, minHeight: 400, title: 'Notes', backgroundColor: '#2b2b2b', show: false, autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: true, plugins: true },
  });
  if (b.maximized) win.maximize();
  win.once('ready-to-show', () => { if (!SELFTEST) win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(ORIGIN + '/')) { e.preventDefault(); openExternal(url); } });
  win.on('close', () => {
    pending = 'close';
    if (SELFTEST) return;
    try { fs.writeFileSync(BOUNDS(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {}
  });

  const wc = win.webContents;
  // Closing (or reloading) right after typing: the page holds the window open until the note is saved.
  // Wait for that save to finish, then carry on, instead of silently ignoring the click.
  let pending = null, tries = 0;
  wc.on('will-prevent-unload', () => {
    const action = pending; if (!action) return;
    if (++tries > 40) { tries = 0; return action === 'close' ? win.destroy() : wc.reloadIgnoringCache(); } // ~10 s: give up waiting
    setTimeout(() => { if (win.isDestroyed()) return; action === 'close' ? win.close() : wc.reload(); }, 250);
  });
  wc.on('did-start-loading', () => { pending = null; tries = 0; });
  // page zoom: Ctrl + / Ctrl - / Ctrl 0, and Ctrl+R to reload
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown' || !i.control || i.alt) return;
    const k = i.key;
    if (k === '=' || k === '+') { wc.setZoomLevel(Math.min(wc.getZoomLevel() + 0.5, 4)); e.preventDefault(); }
    else if (k === '-' || k === '_') { wc.setZoomLevel(Math.max(wc.getZoomLevel() - 0.5, -3)); e.preventDefault(); }
    else if (k === '0') { wc.setZoomLevel(0); e.preventDefault(); }
    else if (k.toLowerCase() === 'r' && !i.shift) { if (DEV) devRebuild(); pending = 'reload'; wc.reload(); e.preventDefault(); }
    else if (k === 'I' && i.shift) { wc.toggleDevTools(); e.preventDefault(); }
  });
  // the usual right-click menu for text (the app's own menus for files and tables still take precedence)
  wc.on('context-menu', (_e, p) => {
    const items = [];
    if (p.misspelledWord) {
      for (const s of p.dictionarySuggestions.slice(0, 5)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
      if (!p.dictionarySuggestions.length) items.push({ label: 'No suggestions', enabled: false });
      items.push({ label: 'Add to dictionary', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) }, { type: 'separator' });
    }
    if (p.isEditable) items.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste', enabled: p.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' });
    else if (p.selectionText) items.push({ role: 'copy' });
    if (p.linkURL && /^(https?|mailto):/i.test(p.linkURL)) items.push({ type: 'separator' }, { label: 'Copy link', click: () => require('electron').clipboard.writeText(p.linkURL) });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });

  if (SELFTEST) runSelfTest(wc);
  win.loadURL(ORIGIN + '/');
}

// Test mode: run a script in the page, save its result and a screenshot next to it, then quit.
function runSelfTest(wc) {
  const logs = [];
  wc.on('console-message', e => { if (e.level === 'error' || e.level === 'warning') logs.push(e.message); });
  wc.once('did-finish-load', async () => {
    let result;
    try { await new Promise(r => setTimeout(r, 1500)); result = await wc.executeJavaScript(fs.readFileSync(SELFTEST, 'utf8')); }
    catch (e) { result = { error: String(e && e.message || e) }; }
    try { fs.writeFileSync(SELFTEST + '.png', (await wc.capturePage()).toPNG()); } catch {}
    fs.writeFileSync(SELFTEST + '.out.json', JSON.stringify({ result, consoleErrors: logs }, null, 1));
    app.quit();
  });
}

/* ---------- start ---------- */
if (DEV) app.setAppUserModelId(DEV_ID); // so the taskbar groups the window with a pinned "Notes (Dev)"
if (process.argv.includes('--dev-shortcuts')) app.whenReady().then(makeDevShortcuts).catch(e => console.error(e)).finally(() => app.quit());
else if (!SELFTEST && !app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(() => {
    state.root = TEST_ROOT || loadConfig().root || process.env.OneDrive || os.homedir();
    Menu.setApplicationMenu(null);
    if (DEV) devRebuild();
    protocol.handle('notes', handle);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
