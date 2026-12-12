// Copies the app page (../index.html, ../lib) into ./web for the desktop app,
// and bundles KaTeX so maths renders without an internet connection.
const fs = require('fs'), path = require('path');
const out = path.join(__dirname, 'web');

function build() {
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(path.join(out, 'lib', 'katex'), { recursive: true });

  for (const f of fs.readdirSync(path.join(__dirname, '..', 'lib'))) fs.copyFileSync(path.join(__dirname, '..', 'lib', f), path.join(out, 'lib', f));

  const kd = path.join(__dirname, 'node_modules', 'katex', 'dist');
  fs.copyFileSync(path.join(kd, 'katex.min.js'), path.join(out, 'lib', 'katex', 'katex.min.js'));
  fs.copyFileSync(path.join(kd, 'katex.min.css'), path.join(out, 'lib', 'katex', 'katex.min.css'));
  fs.cpSync(path.join(kd, 'fonts'), path.join(out, 'lib', 'katex', 'fonts'), { recursive: true, filter: s => !/\.(ttf|woff)$/.test(s) });

  let html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const n0 = html.length;
  html = html.replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/katex@[\d.]+\/dist\//g, 'lib/katex/');
  if (html.length === n0) throw new Error('KaTeX links not found in index.html');
  fs.writeFileSync(path.join(out, 'index.html'), html);
}

module.exports = build; // the app runs this itself when started from source (see main.js)
if (require.main === module) { build(); console.log('web/ ready'); }
