/* Notes: desktop app.
   The page (web/index.html) is the same one the browser version uses. Instead of a local web server, the page is served
   from a private notes://app address that only this app's window can load, and the same /api/... requests are answered here:
   listing the notes folder, reading and saving notes, pasted images, rename/move, Recycle Bin, open in default app. */
const { app, BrowserWindow, protocol, shell, dialog, Menu, net, screen } = require('electron');
const fs = require('fs'), fsp = fs.promises, path = require('path'), os = require('os'), crypto = require('crypto');
const { Readable } = require('stream');

const WEB = path.join(__dirname, 'web');
const ORIGIN = 'notes://app';
const TOKEN = crypto.randomBytes(24).toString('base64url');
const UPLOAD_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif']);
const MAX_UPLOAD = 50 * 1024 * 1024, MAX_MD = 5 * 1024 * 1024;
const SKIP_DIRS = new Set(['node_modules', '__pycache__', 'venv', 'site-packages', '$recycle.bin', 'system volume information']);
const MD_ONLY_FILES = /\.(md|png|jpe?g|gif|webp|bmp|svg|avif|ico|pdf)$/i; // what a "Markdown only" folder lists: notes, plus what notes can embed
const SKIP_FILES = new Set(['desktop.ini', 'thumbs.db', '.ds_store']);
const MIME = {
  md: 'text/markdown; charset=utf-8', txt: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8', json: 'application/json; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', avif: 'image/avif', ico: 'image/x-icon',
  pdf: 'application/pdf', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg',
  js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', html: 'text/plain; charset=utf-8',
};

// --root, --other (repeatable) and --selftest are for testing only; they use a separate, throwaway settings folder.
const argVal = n => { const i = process.argv.indexOf(n); return i > 0 && i < process.argv.length - 1 ? process.argv[i + 1] : null; };
const TEST_OTHERS = process.argv.filter((_, i, a) => a[i - 1] === '--other');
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
    const newest = () => Math.max(...fs.readdirSync(src).filter(f => f.endsWith('.js')).map(f => fs.statSync(path.join(src, f)).mtimeMs));
    if (fs.existsSync(src) && newest() > (fs.existsSync(out) ? fs.statSync(out).mtimeMs : 0))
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
const state = { root: null, others: [] };

/* ---------- other folders, shown under the main one ----------
   Saved as { path, all } (all = every file type, otherwise Markdown only). The page addresses their files as ":id/path":
   a file name can't contain ":", so this never clashes with a path in the main folder. The id comes from the folder's
   path, so a folder that is removed and added again keeps its groups and hidden items. */
const otherId = p => ':' + crypto.createHash('sha1').update(p.toLowerCase()).digest('hex').slice(0, 10);
const makeOther = (p, all = false) => { p = path.normalize(p); return { id: otherId(p), path: p, name: path.basename(p) || p, all: !!all }; };
const samePath = (a, b) => realOrSelf(a).toLowerCase() === realOrSelf(b).toLowerCase();
const listOthers = () => state.others.filter(o => !samePath(o.path, state.root)); // not shown twice while it is the main folder
const saveOthers = () => { if (!TEST_ROOT) saveConfig({ ...loadConfig(), others: state.others.map(o => ({ path: o.path, all: o.all })) }); };

/* ---------- paths: everything stays inside the chosen folders ---------- */
class Refused extends Error {}
const realOrSelf = p => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
const rootDir = () => realOrSelf(state.root);
function realDeep(p) { // resolve links in the part of the path that exists, keep the rest as typed
  let cur = p; const rest = [];
  while (!fs.existsSync(cur)) { const up = path.dirname(cur); if (up === cur) break; rest.unshift(path.basename(cur)); cur = up; }
  return path.join(realOrSelf(cur), ...rest);
}
const partsOf = rel => String(rel || '').replace(/\\/g, '/').split('/').filter(x => x && x !== '.');
function baseDir(rel) { // the folder a path belongs to: the main one, or another one (":id/...")
  const first = partsOf(rel)[0] || '';
  if (!first.startsWith(':')) return rootDir();
  const o = state.others.find(x => x.id === first); if (!o) throw new Refused('this folder is no longer in the sidebar');
  return realOrSelf(o.path);
}
function resolveRel(rel) {
  const r = baseDir(rel), parts = partsOf(rel); if (parts[0] && parts[0].startsWith(':')) parts.shift();
  if (parts.some(x => x === '..' || x.includes(':'))) throw new Refused('bad path');
  const p = realDeep(path.join(r, ...parts));
  const inside = path.relative(r, p);
  if (inside.startsWith('..') || path.isAbsolute(inside)) throw new Refused('outside folder');
  return p;
}
const isBase = rel => resolveRel(rel).toLowerCase() === baseDir(rel).toLowerCase();
const msOf = st => (st.mtimeNs / 1000000n).toString();
const mtime = async p => msOf(await fsp.stat(p, { bigint: true }));

async function scan(base, mdOnly = false) {
  const out = [];
  async function rec(dir, rel) {
    let ents; try { ents = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    await Promise.all(ents.map(async ent => {
      const n = ent.name, l = n.toLowerCase();
      if (mdOnly && ent.isFile() && !MD_ONLY_FILES.test(n)) return; // skipped before stat, which is the slow part in a big repo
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

/* ---------- new versions ----------
   Asks GitHub for the latest release's number. Nothing about you or your notes is sent. */
const REPO = 'ding-andrew07/md-viewer';
const newer = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
async function latestVersion() {
  const r = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Notes' }, credentials: 'omit', signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error('GitHub answered ' + r.status);
  const m = /^v?(\d+\.\d+\.\d+)$/.exec((await r.json()).tag_name || ''); if (!m) throw new Error('no version number');
  return m[1];
}

/* ---------- exporting a note ---------- */
async function askWhere(note, name) {
  const ext = path.extname(name).slice(1); if (!/^(pdf|docx)$/.test(ext)) throw new Refused('not a PDF or Word file');
  const suggested = path.join(path.dirname(resolveRel(note)), path.basename(name));
  if (SELFTEST) return suggested;
  const r = await dialog.showSaveDialog(win, { title: 'Export', defaultPath: suggested, filters: [{ name: ext === 'pdf' ? 'PDF' : 'Word document', extensions: [ext] }] });
  return r.canceled ? null : r.filePath;
}
async function saveExport(p, data) {
  try { await fsp.writeFile(p, data); }
  catch (e) { return reply(500, /^(EBUSY|EPERM|EACCES)$/.test(e.code) ? `“${path.basename(p)}” can't be replaced. Is it open in another app?` : e.message); }
  return reply(200, { name: path.basename(p), folder: path.basename(path.dirname(p)) || path.dirname(p) });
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
        const r = baseDir(rel);
        if (!fs.existsSync(r) || !fs.statSync(r).isDirectory()) return reply(404, { error: `Folder not found: ${r}` });
        if (rel) return reply(200, { entries: await scan(r, !state.others.find(o => o.id === rel)?.all) });
        const entries = await scan(r);
        return reply(200, { root: r, rootName: path.basename(r) || r, others: listOthers(), entries });
      }
      if (route === '/api/stat') { // when was this file last changed?
        const p = resolveRel(rel); if (!fs.existsSync(p)) return reply(404, 'not found');
        return reply(200, { mtime: Number(await mtime(p)) });
      }
      if (route === '/api/raw') {
        const p = resolveRel(rel);
        if (!fs.existsSync(p) || !fs.statSync(p).isFile()) return reply(404, 'not found');
        return sendFile(p, req);
      }
      if (route === '/api/update') { // from source or in a test, only when asked (?now=1)
        const current = app.isPackaged ? app.getVersion() : require('./package.json').version;
        if ((DEV || SELFTEST) && !u.searchParams.get('now')) return reply(200, { current });
        const v = await latestVersion();
        return reply(200, { current, latest: v, newer: newer(v, current), url: `https://github.com/${REPO}/releases/tag/v${v}` });
      }
      if (route === '/api/md-all') {
        const out = {}, base = rel ? rel + '/' : '';
        for (const e of await scan(baseDir(rel), true)) {
          if (e.d || !e.p.toLowerCase().endsWith('.md') || e.s > MAX_MD) continue;
          try { out[e.p] = (await fsp.readFile(resolveRel(base + e.p))).toString('utf8'); } catch {}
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
    if (route === '/api/export-file') { // a Word document the page has made
      const p = await askWhere(rel, u.searchParams.get('name')); if (!p) return reply(200, { cancelled: true });
      return saveExport(p, Buffer.from(await req.arrayBuffer()));
    }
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
    if (route === '/api/export-pdf') { // the page has put the note in #print, which is all that shows on paper
      const p = await askWhere(need('path'), need('name')); if (!p) return reply(200, { cancelled: true });
      const wc = win.webContents, zoom = wc.getZoomLevel(); // zooming the app shouldn't change the PDF
      try { wc.setZoomLevel(0); return saveExport(p, await wc.printToPDF({ pageSize: b.letter ? 'Letter' : 'A4', printBackground: true, preferCSSPageSize: false, margins: { top: .87, bottom: .87, left: .87, right: .87 }, generateTaggedPDF: true, generateDocumentOutline: true })); }
      finally { wc.setZoomLevel(zoom); }
    }
    if (route === '/api/create') {
      const p = resolveRel(need('path'));
      if (fs.existsSync(p)) return reply(409, { error: 'already exists' });
      if (b.dir) await fsp.mkdir(p, { recursive: true });
      else { await fsp.mkdir(path.dirname(p), { recursive: true }); await fsp.writeFile(p, b.content || '', { flag: 'wx' }); }
      return reply(200, { mtime: Number(await mtime(p)) });
    }
    if (route === '/api/rename') {
      const src = resolveRel(need('from')), dst = resolveRel(need('to'));
      if (isBase(b.from) || isBase(b.to)) return reply(403, { error: 'refusing to move the whole folder' });
      if (!fs.existsSync(src)) return reply(404, { error: 'not found' });
      if (fs.existsSync(dst) && src.toLowerCase() !== dst.toLowerCase()) return reply(409, { error: 'already exists' });
      await fsp.mkdir(path.dirname(dst), { recursive: true });
      try { await fsp.rename(src, dst); }
      catch (e) { if (e.code === 'EXDEV') return reply(400, { error: 'the folders are on different drives' }); throw e; }
      return reply(200, { ok: true });
    }
    if (route === '/api/open') {
      const err = await shell.openPath(resolveRel(need('path')));
      return err ? reply(500, err) : reply(200, { ok: true });
    }
    if (route === '/api/reveal') {
      const p = resolveRel(b.path || '');
      if (!isBase(b.path) && fs.existsSync(p)) shell.showItemInFolder(p); else shell.openPath(baseDir(b.path));
      return reply(200, { ok: true });
    }
    if (route === '/api/trash') {
      const p = resolveRel(need('path'));
      if (isBase(b.path)) return reply(403, { error: 'refusing to delete the whole folder' });
      if (SELFTEST && TEST_ROOT) await fsp.rm(p, { recursive: true }); // a test's own files don't belong in the Recycle Bin
      else await shell.trashItem(p);
      return reply(200, { ok: !fs.existsSync(p) });
    }
    if (route === '/api/pick-root') {
      const res = await dialog.showOpenDialog(win, { title: 'Choose the main folder to open in Notes', defaultPath: state.root, properties: ['openDirectory'] });
      if (res.canceled || !res.filePaths.length) return reply(200, { cancelled: true });
      state.root = path.normalize(res.filePaths[0]);
      if (!TEST_ROOT) saveConfig({ ...loadConfig(), root: state.root });
      return reply(200, { root: state.root });
    }
    if (route === '/api/add-other') {
      const res = await dialog.showOpenDialog(win, { title: 'Choose another folder to show in the sidebar', properties: ['openDirectory'] });
      if (res.canceled || !res.filePaths.length) return reply(200, { cancelled: true });
      const o = makeOther(res.filePaths[0]);
      if (samePath(o.path, state.root)) return reply(409, { error: 'that is already the main folder' });
      const had = state.others.find(x => samePath(x.path, o.path));
      if (!had) { state.others.push(o); saveOthers(); }
      return reply(200, { id: (had || o).id, others: listOthers() });
    }
    if (route === '/api/set-other' || route === '/api/remove-other') { // removing only takes it out of the sidebar
      const o = state.others.find(x => x.id === need('id'));
      if (o && route === '/api/set-other') o.all = !!b.all;
      else state.others = state.others.filter(x => x !== o);
      saveOthers();
      return reply(200, { others: listOthers() });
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
    try { await wc.capturePage(); await new Promise(r => setTimeout(r, 300)); } catch {} // a hidden window draws late: the first picture would be old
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
    const saved = TEST_ROOT ? TEST_OTHERS.map(p => ({ path: p })) : loadConfig().others;
    state.others = (Array.isArray(saved) ? saved : []).filter(o => o && typeof o.path === 'string').map(o => makeOther(o.path, o.all));
    Menu.setApplicationMenu(null);
    if (DEV) devRebuild();
    protocol.handle('notes', handle);
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}
