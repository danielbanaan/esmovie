const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { probe, exportVideo } = require('./ffmpeg');
const voiceover = require('./voiceover');

const isWin = process.platform === 'win32';
const ffmpegPath = app.isPackaged && isWin ? path.join(process.resourcesPath, 'ffmpeg.exe') : 'ffmpeg';
const fontPath = app.isPackaged ? path.join(process.resourcesPath, 'font.ttf') : path.join(__dirname, 'assets', 'font.ttf');

const sfxDir = app.isPackaged ? path.join(process.resourcesPath, 'sfx') : path.join(__dirname, 'assets', 'sfx');
const userSfxDir = () => path.join(app.getPath('userData'), 'Mijn geluiden');
const toUrl = (p) => require('url').pathToFileURL(p).href;

const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'mkv', 'avi', 'webm', 'mts', '3gp'];
const AUDIO_EXT = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];

let win;
let currentExport = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    backgroundColor: '#16171d',
    title: 'Esmovie',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (process.env.ESMOVIE_DEVTOOLS) win.webContents.openDevTools();
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

ipcMain.handle('pick-videos', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Clips toevoegen',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Video', extensions: VIDEO_EXT }],
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('pick-music', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Muziek kiezen',
    properties: ['openFile'],
    filters: [{ name: 'Audio', extensions: AUDIO_EXT }],
  });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('probe', async (_e, file) => {
  const info = await probe(ffmpegPath, file);
  return { ...info, path: file, name: path.basename(file), url: require('url').pathToFileURL(file).href };
});

ipcMain.handle('save-project', async (_e, project, existingPath) => {
  let file = existingPath;
  if (!file) {
    const r = await dialog.showSaveDialog(win, {
      title: 'Project opslaan',
      defaultPath: 'Mijn vlog.esmovie',
      filters: [{ name: 'Esmovie-project', extensions: ['esmovie'] }],
    });
    if (r.canceled) return null;
    file = r.filePath;
  }
  fs.writeFileSync(file, JSON.stringify(project, null, 2), 'utf8');
  return file;
});

ipcMain.handle('open-project', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Project openen',
    properties: ['openFile'],
    filters: [{ name: 'Esmovie-project', extensions: ['esmovie'] }],
  });
  if (r.canceled) return null;
  const file = r.filePaths[0];
  return { file, project: JSON.parse(fs.readFileSync(file, 'utf8')) };
});

ipcMain.handle('export', async (_e, project) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Video exporteren',
    defaultPath: 'Mijn vlog.mp4',
    filters: [{ name: 'MP4-video', extensions: ['mp4'] }],
  });
  if (r.canceled) return { canceled: true };
  try {
    currentExport = exportVideo(ffmpegPath, project, r.filePath, fontPath, (p) => win.webContents.send('export-progress', p));
    const out = await currentExport.promise;
    return { ok: true, file: out };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    currentExport = null;
  }
});

ipcMain.handle('cancel-export', () => currentExport && currentExport.cancel());
ipcMain.handle('show-file', (_e, file) => shell.showItemInFolder(file));
ipcMain.handle('confirm', async (_e, message) => {
  const r = await dialog.showMessageBox(win, { type: 'question', buttons: ['Ja', 'Nee'], defaultId: 0, cancelId: 1, message });
  return r.response === 0;
});

// ---------- Geluidseffecten ----------
// Ingebouwde effecten staan in resources/sfx (library.json), eigen geluiden in %APPDATA%/Esmovie/Mijn geluiden.
async function sfxLibrary() {
  const list = [];
  try {
    const lib = JSON.parse(fs.readFileSync(path.join(sfxDir, 'library.json'), 'utf8'));
    for (const e of lib) {
      const p = path.join(sfxDir, e.file);
      list.push({ libId: 'builtin:' + e.id, name: e.name, category: e.category, duration: e.duration, path: p, url: toUrl(p) });
    }
  } catch (err) {
    console.error('Geen ingebouwde effecten gevonden', err);
  }
  const own = await scanAudioDir(userSfxDir(), 'user:', 'Mijn geluiden');
  const voices = await scanAudioDir(voiceover.voiceDir(), 'voice:', 'Voice-overs');
  return voices.concat(list, own);
}

// Alle geluiden in een map als bibliotheek-items (eigen geluiden, voice-overs).
async function scanAudioDir(dir, prefix, category) {
  fs.mkdirSync(dir, { recursive: true });
  const files = fs.readdirSync(dir).filter((f) => new RegExp('\\.(' + AUDIO_EXT.join('|') + ')$', 'i').test(f)).sort();
  const items = await Promise.all(
    files.map(async (f) => {
      const p = path.join(dir, f);
      try {
        const info = await probe(ffmpegPath, p);
        if (!info.hasAudio) return null;
        return { libId: prefix + f, name: f.replace(/\.[^.]+$/, ''), category, duration: info.duration, path: p, url: toUrl(p) };
      } catch {
        return null;
      }
    })
  );
  return items.filter(Boolean);
}

ipcMain.handle('sfx-library', () => sfxLibrary());

ipcMain.handle('sfx-import', async (_e, given) => {
  let paths = given;
  if (!paths) {
    const r = await dialog.showOpenDialog(win, {
      title: 'Eigen geluiden importeren',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Audio', extensions: AUDIO_EXT }],
    });
    if (r.canceled) return null;
    paths = r.filePaths;
  }
  const dir = userSfxDir();
  fs.mkdirSync(dir, { recursive: true });
  for (const src of paths) {
    let name = path.basename(src);
    const ext = path.extname(name);
    const base = path.basename(name, ext);
    for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${base} (${i})${ext}`;
    fs.copyFileSync(src, path.join(dir, name));
  }
  return sfxLibrary();
});

ipcMain.handle('sfx-open-folder', () => {
  fs.mkdirSync(userSfxDir(), { recursive: true });
  return shell.openPath(userSfxDir());
});

// ---------- Updates ----------
const updater = require('./updater');
let pendingUpdate = null;
ipcMain.handle('update-check', async () => {
  try {
    const r = await updater.check();
    pendingUpdate = r.available ? r : null;
    return { ...r, url: undefined };
  } catch (err) {
    return { available: false, error: err.message };
  }
});
ipcMain.handle('update-install', async () => {
  if (!pendingUpdate) return { ok: false, error: 'Geen update gevonden.' };
  try {
    await updater.install(pendingUpdate, (p) => win.webContents.send('update-progress', p));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('app-version', () => app.getVersion());

// ---------- Geluid van link / virale lijst ----------
const { importSound } = require('./linkimport');
ipcMain.handle('sfx-from-link', async (_e, opts) => {
  try {
    const file = await importSound(ffmpegPath, userSfxDir(), { ...opts }, (msg) => win.webContents.send('link-status', msg));
    return { ok: true, name: path.basename(file).replace(/\.[^.]+$/, ''), library: await sfxLibrary() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
// ---------- Video van link (YouTube) ----------
const { importVideo, cancelVideo } = require('./linkimport');
const linkVideoDir = () => path.join(app.getPath('videos'), 'Esmovie', "YouTube-video's");
ipcMain.handle('video-from-link', async (_e, opts) => {
  try {
    const file = await importVideo(ffmpegPath, linkVideoDir(), { ...opts }, (msg, pct) => win.webContents.send('video-link-status', { msg, pct }));
    return { ok: true, path: file, name: path.basename(file) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
ipcMain.handle('video-link-cancel', () => cancelVideo());
ipcMain.handle('video-link-folder', () => {
  fs.mkdirSync(linkVideoDir(), { recursive: true });
  return shell.openPath(linkVideoDir());
});
ipcMain.handle('viral-list', () => JSON.parse(fs.readFileSync(path.join(__dirname, 'assets', 'viral.json'), 'utf8')));
ipcMain.handle('open-search', (_e, site, q) => {
  const u = encodeURIComponent(String(q));
  const url = site === 'myinstants' ? `https://www.myinstants.com/en/search/?name=${u}` : `https://www.youtube.com/results?search_query=${u}+sound+effect`;
  return shell.openExternal(url);
});
ipcMain.handle('sfx-delete', async (_e, libId) => {
  const id = String(libId);
  const dir = id.startsWith('user:') ? userSfxDir() : id.startsWith('voice:') ? voiceover.voiceDir() : null;
  if (!dir) return null;
  const file = path.join(dir, path.basename(id.slice(id.indexOf(':') + 1)));
  fs.rmSync(file, { force: true });
  return sfxLibrary();
});

// ---------- Voice-over (ElevenLabs) ----------
// De sleutel zelf gaat nooit naar het venster; alleen of er een is en een gemaskeerde versie.
const voiceErr = (fn) => async (...a) => {
  try {
    return { ok: true, ...(await fn(...a)) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
};
ipcMain.handle('voice-key-status', () => {
  const k = voiceover.readKey();
  return { hasKey: !!k, masked: voiceover.mask(k) };
});
ipcMain.handle('voice-key-save', voiceErr(async (_e, key) => {
  await voiceover.testKey(key);
  voiceover.saveKey(key);
  return { masked: voiceover.mask(voiceover.readKey()) };
}));
ipcMain.handle('voice-key-clear', () => { voiceover.clearKey(); return { ok: true }; });
ipcMain.handle('voice-options', voiceErr(async () => {
  const [voices, models, account] = await Promise.all([voiceover.voices(), voiceover.models(), voiceover.account()]);
  return { voices, models, account };
}));
ipcMain.handle('voice-generate', voiceErr(async (_e, opts) => {
  const file = await voiceover.generate(opts || {});
  const library = await sfxLibrary();
  return { libId: 'voice:' + path.basename(file), library };
}));
ipcMain.handle('voice-open-folder', () => {
  fs.mkdirSync(voiceover.voiceDir(), { recursive: true });
  return shell.openPath(voiceover.voiceDir());
});
ipcMain.handle('open-elevenlabs-keys', () => shell.openExternal('https://elevenlabs.io/app/settings/api-keys'));
// ---------- Mediabrowser: miniaturen en achtergronden ----------
const media = require('./media');
ipcMain.handle('media-thumbs', async (_e, file, duration, count) => {
  const r = await media.thumbnails(ffmpegPath, path.join(app.getPath('userData'), 'thumbs'), file, duration, count);
  return r && { times: r.times, urls: r.files.map((f) => (f ? toUrl(f) : null)) };
});
ipcMain.handle('make-background', async (_e, spec, format) => {
  try {
    const file = await media.background(ffmpegPath, path.join(app.getPath('userData'), 'Achtergronden'), spec, format);
    const info = await probe(ffmpegPath, file);
    return { ok: true, path: file, url: toUrl(file), duration: info.duration };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// ---------- Clip-effecten (preview van geluid-effecten) ----------
ipcMain.handle('fx-audio', async (_e, file, audioId) => {
  try {
    const { renderFxAudio } = require('./fxaudio');
    const out = await renderFxAudio(ffmpegPath, path.join(app.getPath('userData'), 'fx-cache'), file, audioId);
    return { ok: true, url: toUrl(out) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});
