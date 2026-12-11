// Builds "dist/Notes Setup <version>.exe". The installer tool (NSIS) can't handle very long folder paths,
// so the build runs in a short temporary folder and the finished installer is copied back here.
const fs = require('fs'), path = require('path'), os = require('os'), { execSync } = require('child_process');
const tmp = path.join(os.tmpdir(), 'notes-build');
fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true });
for (const f of ['package.json', 'package-lock.json', 'main.js']) fs.copyFileSync(path.join(__dirname, f), path.join(tmp, f));
for (const d of ['build', 'web']) fs.cpSync(path.join(__dirname, d), path.join(tmp, d), { recursive: true });
const run = c => execSync(c, { cwd: tmp, stdio: 'inherit' });
run('npm ci --no-audit --no-fund');
run('npx electron-builder --win nsis');
const { version } = require('./package.json'); const name = `Notes Setup ${version}.exe`;
fs.mkdirSync(path.join(__dirname, 'dist'), { recursive: true });
fs.copyFileSync(path.join(tmp, 'dist', name), path.join(__dirname, 'dist', name));
fs.rmSync(tmp, { recursive: true, force: true });
console.log('Installer: ' + path.join(__dirname, 'dist', name));
