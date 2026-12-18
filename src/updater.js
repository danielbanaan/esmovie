// Automatische updates via GitHub Releases.
// Kijkt naar de nieuwste release van de repo in package.json ("updateRepo"), downloadt de
// Windows-zip, pakt hem uit en laat een klein PowerShell-script de bestanden over de
// huidige installatie kopiëren zodra Esmovie gesloten is. Daarna start Esmovie opnieuw.
const { app, net } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const pkg = require('../package.json');
const REPO = pkg.updateRepo || '';

function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map(Number);
  const pb = String(b).replace(/^v/, '').split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

async function check() {
  if (!REPO) return { available: false, reason: 'Geen update-adres ingesteld.' };
  const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Esmovie-updater' },
  });
  if (res.status === 404) return { available: false, current: pkg.version };
  if (!res.ok) throw new Error(`Kan niet op updates controleren (GitHub gaf ${res.status}).`);
  const rel = await res.json();
  const asset = (rel.assets || []).find((a) => /Windows\.zip$/i.test(a.name));
  const version = String(rel.tag_name || '').replace(/^v/, '');
  if (!asset || !newer(version, pkg.version)) return { available: false, current: pkg.version, latest: version };
  return { available: true, current: pkg.version, version, notes: rel.body || '', url: asset.browser_download_url, size: asset.size };
}

async function download(url, file, size, onProgress) {
  const res = await net.fetch(url, { headers: { 'User-Agent': 'Esmovie-updater' } });
  if (!res.ok || !res.body) throw new Error(`Downloaden mislukt (${res.status}).`);
  const total = Number(res.headers.get('content-length')) || size || 0;
  const out = fs.createWriteStream(file);
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
    if (total && onProgress) onProgress(Math.min(1, got / total));
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
}

const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'"; // PowerShell-tekst tussen enkele quotes

// Downloadt en installeert de update; sluit daarna de app.
async function install(info, onProgress) {
  if (process.platform !== 'win32' || !app.isPackaged) throw new Error('Bijwerken werkt alleen in de Windows-versie.');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'esmovie-update-'));
  const zip = path.join(work, 'update.zip');
  await download(info.url, zip, info.size, (p) => onProgress && onProgress(p * 0.9));
  const target = path.dirname(process.execPath);
  const exe = process.execPath;
  const script = path.join(work, 'update.ps1');
  fs.writeFileSync(
    script,
    [
      '$ErrorActionPreference = "Stop"',
      `$zip = ${psq(zip)}; $work = ${psq(work)}; $target = ${psq(target)}; $exe = ${psq(exe)}`,
      `try { Wait-Process -Id ${process.pid} -Timeout 60 -ErrorAction SilentlyContinue } catch {}`,
      'Start-Sleep -Milliseconds 500',
      '$x = Join-Path $work "x"',
      'Expand-Archive -LiteralPath $zip -DestinationPath $x -Force',
      // Als de zip één map bevat, daar de bestanden uit nemen.
      '$src = $x; $items = @(Get-ChildItem -LiteralPath $x); if ($items.Count -eq 1 -and $items[0].PSIsContainer) { $src = $items[0].FullName }',
      'robocopy $src $target /E /R:5 /W:1 /NFL /NDL /NJH /NJS | Out-Null',
      'Get-ChildItem -LiteralPath $target -Recurse | Unblock-File -ErrorAction SilentlyContinue',
      'Start-Process -FilePath $exe',
      'Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue',
    ].join('\r\n'),
    'utf8'
  );
  onProgress && onProgress(1);
  const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', script], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  p.unref();
  setTimeout(() => app.quit(), 300);
}

module.exports = { check, install, download, newer, REPO };
