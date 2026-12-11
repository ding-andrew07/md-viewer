"""Local helper for the Markdown Notes viewer.

Serves the app on http://127.0.0.1:8777 and gives it access to one folder on this PC:
listing files, reading and saving notes, and opening files in their default Windows app.
Only this machine can reach it, and every request must carry a random token that only
the app's own page knows, so other websites cannot use it.

Run:  pythonw server.py            (opens the app window; no console)
      python server.py --no-browser --root "C:\\some\\folder"   (for testing)
"""
import json, os, sys, secrets, stat, subprocess, threading, time, mimetypes, urllib.parse, urllib.request, webbrowser
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

HERE = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(HERE, 'config.json')
PORT = 8777   # (--port N to change, for testing)
VERSION = 2   # bump when this file changes, so a newer launch replaces an older helper that is still running
UPLOAD_EXTS = {'.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg', '.avif'}
MAX_UPLOAD = 50 * 1024 * 1024
TOKEN = secrets.token_urlsafe(24)
SKIP_DIRS = {'node_modules', '__pycache__', 'venv', 'site-packages', '$recycle.bin', 'system volume information'}
SKIP_FILES = {'desktop.ini', 'thumbs.db', '.ds_store'}
HIDDEN = stat.FILE_ATTRIBUTE_HIDDEN | stat.FILE_ATTRIBUTE_SYSTEM
MAX_MD = 5 * 1024 * 1024

if sys.stderr is None:  # pythonw has no console: keep errors in a log file instead of crashing
    sys.stderr = sys.stdout = open(os.path.join(HERE, 'server.log'), 'a', encoding='utf-8')

def load_config():
    try:
        with open(CONFIG, encoding='utf-8') as f: return json.load(f)
    except Exception: return {}

def save_config(cfg):
    with open(CONFIG, 'w', encoding='utf-8') as f: json.dump(cfg, f, indent=2)

def arg(name):
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv[:-1] else None

if arg('--port'): PORT = int(arg('--port'))
state = {'root': arg('--root') or load_config().get('root') or os.environ.get('OneDrive') or os.path.expanduser('~')}
pick_lock = threading.Lock()

def root():
    return os.path.realpath(state['root'])

def resolve(rel):
    """Turn a '/'-separated path relative to the root into an absolute path, refusing anything outside it."""
    parts = [p for p in (rel or '').replace('\\', '/').split('/') if p not in ('', '.')]
    if any(p == '..' or ':' in p for p in parts): raise PermissionError('bad path')
    r = root(); p = os.path.realpath(os.path.join(r, *parts))
    try: inside = os.path.commonpath([r, p]) == r
    except ValueError: inside = False   # different drive
    if not inside: raise PermissionError('outside folder')
    return p

def mtime(path):
    return os.stat(path).st_mtime_ns // 1_000_000

def skip(entry, st):
    n = entry.name
    if n.startswith('.') or n.startswith('~$') or n.lower() in SKIP_FILES: return True
    return bool(getattr(st, 'st_file_attributes', 0) & HIDDEN)

def scan(base):
    out = []
    def rec(d, rel):
        try: entries = list(os.scandir(d))
        except OSError: return
        for e in entries:
            try: st = e.stat(follow_symlinks=False)
            except OSError: continue
            if skip(e, st): continue
            p = rel + '/' + e.name if rel else e.name
            if e.is_dir(follow_symlinks=False):
                if e.name.lower() in SKIP_DIRS: continue
                out.append({'p': p, 'd': 1, 'm': st.st_mtime_ns // 1_000_000})
                rec(e.path, p)
            elif e.is_file(follow_symlinks=False):
                out.append({'p': p, 's': st.st_size, 'm': st.st_mtime_ns // 1_000_000})
    rec(base, '')
    return out

def trash(path):
    """Send a file or folder to the Recycle Bin (recoverable)."""
    kind = 'DeleteDirectory' if os.path.isdir(path) else 'DeleteFile'
    q = path.replace("'", "''")
    cmd = ("Add-Type -AssemblyName Microsoft.VisualBasic; "
           f"[Microsoft.VisualBasic.FileIO.FileSystem]::{kind}('{q}', 'OnlyErrorDialogs', 'SendToRecycleBin')")
    subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', cmd], check=True,
                   creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0), capture_output=True)

def pick_folder():
    import tkinter as tk
    from tkinter import filedialog
    w = tk.Tk(); w.withdraw(); w.attributes('-topmost', True)
    try: return filedialog.askdirectory(initialdir=state['root'], title='Choose the folder to open in Notes', parent=w)
    finally: w.destroy()

class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *a): pass

    # ---------- helpers ----------
    def send(self, code, body=b'', ctype='application/json; charset=utf-8', headers=None):
        if isinstance(body, (dict, list)): body = json.dumps(body, ensure_ascii=False).encode('utf-8')
        elif isinstance(body, str): body = body.encode('utf-8')
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        for k, v in (headers or {}).items(): self.send_header(k, v)
        self.end_headers()
        if self.command != 'HEAD': self.wfile.write(body)

    def body(self):
        n = int(self.headers.get('Content-Length') or 0)
        return self.rfile.read(n) if n else b''

    def json_body(self):
        return json.loads(self.body() or b'{}')

    def allowed(self, q):
        host = (self.headers.get('Host') or '').lower()
        if host not in (f'127.0.0.1:{PORT}', f'localhost:{PORT}'): return False   # blocks DNS-rebinding tricks
        tok = self.headers.get('X-Token') or (q.get('t') or [''])[0]
        return secrets.compare_digest(tok, TOKEN)

    def route(self):
        u = urllib.parse.urlsplit(self.path)
        return u.path, urllib.parse.parse_qs(u.query)

    # ---------- GET ----------
    def do_GET(self):
        path, q = self.route()
        try:
            if path == '/ping': return self.send(200, f'mdv {VERSION}', 'text/plain')
            if (self.headers.get('Host') or '').lower() not in (f'127.0.0.1:{PORT}', f'localhost:{PORT}'):
                return self.send(403, 'forbidden', 'text/plain')
            if path in ('/', '/index.html'):
                with open(os.path.join(HERE, 'index.html'), encoding='utf-8') as f:
                    return self.send(200, f.read().replace('__MDV_TOKEN__', TOKEN), 'text/html; charset=utf-8')
            if path.startswith('/lib/'):
                p = os.path.realpath(os.path.join(HERE, 'lib', os.path.basename(path)))
                if os.path.isfile(p):
                    with open(p, 'rb') as f: return self.send(200, f.read(), mimetypes.guess_type(p)[0] or 'application/octet-stream')
                return self.send(404, 'not found', 'text/plain')
            if not path.startswith('/api/'): return self.send(404, 'not found', 'text/plain')
            if not self.allowed(q): return self.send(403, 'forbidden', 'text/plain')
            rel = (q.get('path') or [''])[0]
            if path == '/api/tree':
                r = root()
                if not os.path.isdir(r): return self.send(404, {'error': f'Folder not found: {r}'})
                return self.send(200, {'root': r, 'rootName': os.path.basename(r) or r, 'entries': scan(r)})
            if path == '/api/raw':
                p = resolve(rel)
                if not os.path.isfile(p): return self.send(404, 'not found', 'text/plain')
                ctype = mimetypes.guess_type(p)[0] or 'application/octet-stream'
                if p.lower().endswith('.md'): ctype = 'text/markdown'
                if ctype.startswith('text/') or ctype in ('application/json', 'application/javascript'): ctype += '; charset=utf-8'
                with open(p, 'rb') as f: data = f.read()
                return self.send(200, data, ctype, {'X-Mtime': str(mtime(p)), 'Content-Disposition': 'inline'})
            if path == '/api/md-all':
                out = {}; r = root()
                for e in scan(r):
                    if 'd' not in e and e['p'].lower().endswith('.md') and e['s'] <= MAX_MD:
                        try:
                            with open(resolve(e['p']), 'rb') as f: out[e['p']] = f.read().decode('utf-8', 'replace')
                        except OSError: pass
                return self.send(200, out)
            return self.send(404, 'not found', 'text/plain')
        except PermissionError as e: self.send(403, str(e), 'text/plain')
        except Exception as e: self.send(500, f'{type(e).__name__}: {e}', 'text/plain')

    # ---------- PUT: save a note ----------
    def do_PUT(self):
        path, q = self.route()
        try:
            if path != '/api/raw' or not self.allowed(q): return self.send(403, 'forbidden', 'text/plain')
            p = resolve((q.get('path') or [''])[0]); data = self.body()
            expect = self.headers.get('X-Expect-Mtime')
            if expect and not self.headers.get('X-Force') and os.path.exists(p) and str(mtime(p)) != expect:
                return self.send(409, {'error': 'changed on disk', 'mtime': mtime(p)})
            tmp = os.path.join(os.path.dirname(p), '.~mdv-' + secrets.token_hex(4) + '.tmp')
            with open(tmp, 'wb') as f: f.write(data)
            os.replace(tmp, p)
            return self.send(200, {'mtime': mtime(p)})
        except PermissionError as e: self.send(403, str(e), 'text/plain')
        except Exception as e: self.send(500, f'{type(e).__name__}: {e}', 'text/plain')

    # ---------- POST: actions ----------
    def do_POST(self):
        path, q = self.route()
        try:
            if path == '/quit':  # sent by a newer launch; the custom header can't be sent cross-site without CORS, which we don't allow
                host = (self.headers.get('Host') or '').lower()
                if host in (f'127.0.0.1:{PORT}', f'localhost:{PORT}') and self.headers.get('X-Mdv-Launcher') == '1':
                    self.send(200, 'bye', 'text/plain'); threading.Thread(target=self.server.shutdown, daemon=True).start(); return
                return self.send(403, 'forbidden', 'text/plain')
            if not path.startswith('/api/') or not self.allowed(q): return self.send(403, 'forbidden', 'text/plain')
            if path == '/api/upload':  # pasted/dropped image: raw bytes in the body; never overwrites
                p = resolve((q.get('path') or [''])[0])
                if os.path.splitext(p)[1].lower() not in UPLOAD_EXTS: return self.send(400, {'error': 'only images can be uploaded'})
                n = int(self.headers.get('Content-Length') or 0)
                if not 0 < n <= MAX_UPLOAD: return self.send(413, {'error': 'image too large'})
                if os.path.exists(p): return self.send(409, {'error': 'already exists'})
                os.makedirs(os.path.dirname(p), exist_ok=True)
                with open(p, 'xb') as f: f.write(self.rfile.read(n))
                return self.send(200, {'mtime': mtime(p)})
            b = self.json_body()
            if path == '/api/create':
                p = resolve(b['path'])
                if os.path.exists(p): return self.send(409, {'error': 'already exists'})
                if b.get('dir'): os.makedirs(p)
                else:
                    os.makedirs(os.path.dirname(p), exist_ok=True)
                    with open(p, 'x', encoding='utf-8', newline='') as f: f.write(b.get('content', ''))
                return self.send(200, {'mtime': mtime(p)})
            if path == '/api/rename':
                src, dst = resolve(b['from']), resolve(b['to'])
                if not os.path.exists(src): return self.send(404, {'error': 'not found'})
                if os.path.exists(dst) and os.path.normcase(src) != os.path.normcase(dst): return self.send(409, {'error': 'already exists'})
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                os.rename(src, dst)
                return self.send(200, {'ok': True})
            if path == '/api/open':
                os.startfile(resolve(b['path']))
                return self.send(200, {'ok': True})
            if path == '/api/reveal':
                p = resolve(b['path'])
                subprocess.Popen(f'explorer /select,"{p}"' if os.path.exists(p) else f'explorer "{root()}"')
                return self.send(200, {'ok': True})
            if path == '/api/trash':
                p = resolve(b['path'])
                if p == root(): return self.send(403, {'error': 'refusing to delete the whole folder'})
                trash(p)
                return self.send(200, {'ok': not os.path.exists(p)})
            if path == '/api/pick-root':
                with pick_lock: chosen = pick_folder()
                if not chosen: return self.send(200, {'cancelled': True})
                state['root'] = os.path.normpath(chosen)
                cfg = load_config(); cfg['root'] = state['root']; save_config(cfg)
                return self.send(200, {'root': state['root']})
            return self.send(404, 'not found', 'text/plain')
        except PermissionError as e: self.send(403, str(e), 'text/plain')
        except KeyError as e: self.send(400, f'missing {e}', 'text/plain')
        except Exception as e: self.send(500, f'{type(e).__name__}: {e}', 'text/plain')

def open_window():
    url = f'http://127.0.0.1:{PORT}/'
    for exe in (r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe', r'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
                r'C:\Program Files\Google\Chrome\Application\chrome.exe'):
        if os.path.exists(exe):
            subprocess.Popen([exe, f'--app={url}']); return
    webbrowser.open(url)

def main():
    try:  # already running? if it's this version (or newer) just open another window, otherwise replace it
        with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/ping', timeout=1) as r: running = r.read().decode('ascii', 'replace')
    except Exception: running = ''
    if running.startswith('mdv'):
        try: v = int(running.split()[1])
        except (IndexError, ValueError): v = 1
        if v >= VERSION:
            if '--no-browser' not in sys.argv: open_window()
            return
        try: urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{PORT}/quit', data=b'', headers={'X-Mdv-Launcher': '1'}), timeout=2).read()
        except Exception: pass
        for _ in range(30):  # wait for the old one to let go of the port
            try: urllib.request.urlopen(f'http://127.0.0.1:{PORT}/ping', timeout=0.3).read(); time.sleep(0.1)
            except Exception: break
    srv = ThreadingHTTPServer(('127.0.0.1', PORT), Handler)
    srv.daemon_threads = True
    print(f'Notes running on http://127.0.0.1:{PORT}/ for folder {state["root"]}', flush=True)
    if '--no-browser' not in sys.argv: threading.Timer(0.4, open_window).start()
    srv.serve_forever()

if __name__ == '__main__':
    main()
