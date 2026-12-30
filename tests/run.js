// Runs the tests in the real app: node tests/run.js [names] [--app path\to\Notes.exe]
// Each tests/<name>.js runs inside the app's page, in its own copy of the app with its own notes folder and settings in a
// temporary folder, so your notes and settings are never touched. It returns { check: 'ok' or what went wrong }.
// "// variants: a, b" in a test runs it once for each, with window.VARIANT set.
// Without --app the tests run on the source. With it they run on a built or installed app.
const fs = require('fs'), path = require('path'), os = require('os'), { spawn, execSync } = require('child_process');
const REPO = path.join(__dirname, '..'), args = process.argv.slice(2), ai = args.indexOf('--app');
const APP = ai < 0 ? null : args.splice(ai, 2)[1];
const AT_ONCE = Math.max(2, Math.min(6, os.cpus().length >> 1)), TIME_LIMIT = 60000;
const T0 = Date.now(), work = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-tests-'));

const PLAN = `---
tags: [demo]
---
# Launch plan

The **budget** for the launch is [ten thousand](https://example.com/ten) dollars, see [[Other|the other note]].

- [ ] Book the venue
- Send the invites -- to everyone

> [!note]
> Remember the deadline.

| Task | Owner | Status |
| --- | --- | --- |
| Design | Ana | done |
| Build | Ben | open |

## Later

The budget is reviewed again in March with $x^2$ maths inside and the budget once more.
`;
function makeNotes(dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'Plan.md'), PLAN);
  fs.writeFileSync(path.join(dir, 'Crlf.md'), 'line one\r\nline two\r\n');
  fs.writeFileSync(path.join(dir, 'Other.md'), '# Other\n');
}

function runApp(exe, before, { name, variant }) {
  const label = name + (variant ? ` (${variant})` : ''), dir = path.join(work, label.replace(/\W+/g, '-')), notes = path.join(dir, 'notes'), tmp = path.join(dir, 'tmp');
  makeNotes(notes); fs.mkdirSync(tmp);
  const script = path.join(dir, 'test.js'), t0 = Date.now();
  fs.writeFileSync(script, `window.VARIANT = ${JSON.stringify(variant || '')};\n` + fs.readFileSync(path.join(__dirname, name + '.js'), 'utf8'));
  return new Promise(done => {
    const p = spawn(exe, [...before, '--root', notes, '--selftest', script], { env: { ...process.env, TEMP: tmp, TMP: tmp }, stdio: 'ignore' });
    const timer = setTimeout(() => p.kill(), TIME_LIMIT);
    p.on('error', e => { clearTimeout(timer); done({ label, ok: 0, bad: ['could not start: ' + e.message] }); });
    p.on('exit', () => {
      clearTimeout(timer); let d; try { d = JSON.parse(fs.readFileSync(script + '.out.json', 'utf8')); } catch { return done({ label, ok: 0, bad: ['the app stopped without a result'], dir }); }
      const r = Object.entries(d.result || { error: 'no result' }), bad = r.filter(([, v]) => v !== 'ok').map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
      done({ label, ok: r.length - bad.length, bad: [...bad, ...d.consoleErrors.map(e => 'console: ' + e)], dir, s: ((Date.now() - t0) / 1000).toFixed(1) });
    });
  });
}
// formatting.mjs tests the formatting commands without the app
function runFormatting() {
  const out = path.join(__dirname, '.tmp', 'editor.mjs'), src = path.join(REPO, 'editor-src');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execSync(`npx esbuild --bundle --format=esm --platform=node --loader=js --log-level=error --outfile="${out}"`, { cwd: src, stdio: ['pipe', 'inherit', 'inherit'],
    input: fs.readFileSync(path.join(src, 'editor.js'), 'utf8') + '\nexport { FORMAT, inlineSpans, EditorState, EditorSelection, markdown, markdownLanguage };' });
  return new Promise(done => { let log = ''; const p = spawn(process.execPath, [path.join(__dirname, 'formatting.mjs')]); p.stdout.on('data', d => log += d); p.stderr.on('data', d => log += d);
    p.on('exit', code => done({ label: 'formatting', ok: +(/cases (\d+)/.exec(log)?.[1] || 0), bad: code ? log.trim().split('\n') : [], note: log.trim().split('\n').pop() })); });
}

(async () => {
  const names = args.length ? args : fs.readdirSync(__dirname).filter(f => f.endsWith('.js') && f !== 'run.js').map(f => f.slice(0, -3)).concat(APP ? [] : 'formatting');
  let exe = APP, before = [];
  if (!APP) { // a copy of the source app, because the app rebuilds its page when it starts
    execSync('npm run build', { cwd: path.join(REPO, 'editor-src'), stdio: ['ignore', 'ignore', 'inherit'] }); require('../desktop/build-web.js')();
    const copy = path.join(work, 'app'); fs.mkdirSync(copy);
    for (const f of ['main.js', 'package.json']) fs.copyFileSync(path.join(REPO, 'desktop', f), path.join(copy, f));
    fs.cpSync(path.join(REPO, 'desktop', 'web'), path.join(copy, 'web'), { recursive: true });
    fs.writeFileSync(path.join(copy, 'build-web.js'), 'module.exports = () => {};\n');
    exe = path.join(REPO, 'desktop', 'node_modules', 'electron', 'dist', 'electron.exe'); before = [copy];
  }
  const jobs = names.flatMap(name => {
    if (name === 'formatting') return [runFormatting];
    const v = /^\/\/ variants: (.*)$/m.exec(fs.readFileSync(path.join(__dirname, name + '.js'), 'utf8'));
    return (v ? v[1].split(',').map(s => s.trim()) : ['']).map(variant => () => runApp(exe, before, { name, variant }));
  });
  let bad = 0, ok = 0; const show = r => { ok += r.ok; bad += r.bad.length; console.log(`${r.bad.length ? 'FAIL' : 'ok  '} ${r.label}: ${r.ok} passed${r.s ? `, ${r.s} s` : ''}${r.note ? ` (${r.note})` : ''}${r.bad.length ? '\n       ' + r.bad.join('\n       ') + (r.dir ? '\n       files: ' + r.dir : '') : ''}`); };
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (jobs.length) show(await jobs.shift()()); }));
  console.log(bad ? `\n${bad} failed, ${ok} passed` : `\nAll ${ok} checks passed in ${Math.round((Date.now() - T0) / 1000)} s`);
  if (!bad && !process.env.KEEP) fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); else console.log('Files kept in ' + work);
  process.exit(bad ? 1 : 0);
})();
