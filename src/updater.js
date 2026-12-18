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
// Het installatiescript wordt via WMI (Win32_Process.Create) gestart en niet als kindproces van
// Esmovie: een gewoon kindproces kan door Windows samen met Esmovie worden afgesloten, waardoor
// de update na het downloaden nooit werd uitgepakt (gezien bij 0.3.0 -> 0.6.1).
async function install(info, onProgress) {
  if (process.platform !== 'win32' || !app.isPackaged) throw new Error('Bijwerken werkt alleen in de Windows-versie.');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'esmovie-update-'));
  const zip = path.join(work, 'update.zip');
  await download(info.url, zip, info.size, (p) => onProgress && onProgress(p * 0.9));
  const target = path.dirname(process.execPath);
  const exe = process.execPath;
  const log = path.join(app.getPath('userData'), 'update.log');
  const script = path.join(work, 'update.ps1');
  fs.writeFileSync(
    script,
    '\ufeff' +
      [
        `$zip = ${psq(zip)}; $work = ${psq(work)}; $target = ${psq(target)}; $exe = ${psq(exe)}; $log = ${psq(log)}`,
        '$ProgressPreference = "SilentlyContinue"',
        'try { Start-Transcript -LiteralPath $log -Force | Out-Null } catch {}',
        '$Host.UI.RawUI.WindowTitle = "Esmovie bijwerken"',
        `Write-Host "Esmovie wordt bijgewerkt naar versie ${String(info.version).replace(/[^0-9A-Za-z.\-]/g, '')}. Sluit dit venster niet."`,
        'try {',
        `  Wait-Process -Id ${process.pid} -Timeout 60 -ErrorAction SilentlyContinue`,
        '  Get-Process -Name Esmovie -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe } | Wait-Process -Timeout 30 -ErrorAction SilentlyContinue',
        '  Start-Sleep -Milliseconds 800',
        '  Write-Host "Uitpakken..."',
        '  $x = Join-Path $work "x"; New-Item -ItemType Directory -Force -Path $x | Out-Null',
        '  $tar = Join-Path $env:SystemRoot "System32\\tar.exe"',
        '  if (Test-Path $tar) { & $tar -xf $zip -C $x; if ($LASTEXITCODE -ne 0) { throw "tar gaf foutcode $LASTEXITCODE" } }',
        '  else { Expand-Archive -LiteralPath $zip -DestinationPath $x -Force -ErrorAction Stop }',
        '  $src = $x; $items = @(Get-ChildItem -LiteralPath $x); if ($items.Count -eq 1 -and $items[0].PSIsContainer) { $src = $items[0].FullName }',
        '  if (-not (Test-Path (Join-Path $src "Esmovie.exe"))) { throw "Esmovie.exe niet gevonden in de update." }',
        '  Write-Host "Bestanden kopieren..."',
        '  robocopy $src $target /E /R:10 /W:1 /NFL /NDL /NJH /NJS | Out-Null',
        '  if ($LASTEXITCODE -ge 8) { throw "Kopieren mislukt (robocopy $LASTEXITCODE). Staat Esmovie nog open?" }',
        '  Get-ChildItem -LiteralPath $target -Recurse | Unblock-File -ErrorAction SilentlyContinue',
        '  Write-Host "Klaar! Esmovie start opnieuw."',
        '  Start-Process -FilePath $exe',
        '  try { Stop-Transcript | Out-Null } catch {}',
        '  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue',
        '} catch {',
        '  Write-Host ""; Write-Host ("Bijwerken mislukt: " + $_) -ForegroundColor Red',
        '  Write-Host "Je oude versie werkt nog. Je kunt de nieuwe zip ook zelf uitpakken van GitHub."',
        '  try { Stop-Transcript | Out-Null } catch {}',
        '  Read-Host "Druk op Enter om te sluiten" | Out-Null',
        '  Start-Process -FilePath $exe',
        '}',
      ].join('\r\n'),
    'utf8'
  );
  onProgress && onProgress(1);
  const cmdline = `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "${script}"`;
  const launcher = path.join(work, 'launch.ps1');
  fs.writeFileSync(
    launcher,
    '\ufeff' +
      [
        `$script = ${psq(script)}`,
        '$cl = \'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "\' + $script + \'"\'',
        'try { $r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cl } -ErrorAction Stop; if ($r.ReturnValue -ne 0) { throw "WMI $($r.ReturnValue)" } }',
        'catch { Start-Process -FilePath powershell.exe -ArgumentList @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", (\'"\' + $script + \'"\')) }',
      ].join('\r\n'),
    'utf8'
  );
  await new Promise((resolve) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', launcher], {
      stdio: 'ignore',
      windowsHide: true,
    });
    p.on('exit', resolve);
    p.on('error', resolve);
    setTimeout(resolve, 15000);
  });
  setTimeout(() => app.quit(), 300);
}

module.exports = { check, install, download, newer, REPO };
