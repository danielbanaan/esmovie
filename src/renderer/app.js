// Esmovie - editor-logica (tijdlijn, preview, bewerkingen)
const $ = (id) => document.getElementById(id);
const TEXT_SIZES = { small: 0.045, medium: 0.07, large: 0.1 }; // zelfde als src/ffmpeg.js
const ASPECT = { landscape: 16 / 9, portrait: 9 / 16, square: 1 };
const VIDEO_EXT = /\.(mp4|mov|m4v|mkv|avi|webm|mts|3gp)$/i;
const AUDIO_EXT = /\.(mp3|wav|m4a|aac|ogg|flac)$/i;
const MIN_LEN = 0.1;

let project = { version: 1, format: 'landscape', clips: [], texts: [], music: null, clipVolume: 1, sfx: [], media: [] };
let projectFile = null;
let selected = null; // { type: 'clip'|'text'|'sfx', id }
let pps = 40; // pixels per seconde in de tijdlijn
let t = 0; // positie afspeelkop (sec op de tijdlijn)
let playing = false;
let cur = -1; // index van de clip die in de <video> staat
let idSeq = 1;
const uid = () => 'x' + Date.now().toString(36) + (idSeq++);

const video = $('video');
const music = new Audio();

// ---------- Hulpfuncties ----------
function fmt(s) {
  s = Math.max(0, s || 0);
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`;
}
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const len = (c) => c.out - c.in;
function starts() {
  let acc = 0;
  return project.clips.map((c) => { const s = acc; acc += len(c); return s; });
}
const total = () => project.clips.reduce((a, c) => a + len(c), 0);
function locate(time) {
  const st = starts();
  for (let i = 0; i < project.clips.length; i++) {
    if (time < st[i] + len(project.clips[i]) - 1e-6) return { i, offset: time - st[i] };
  }
  return null;
}
let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
}

// ---------- Ongedaan maken ----------
const undoStack = [];
const redoStack = [];
function snapshot() {
  const s = JSON.stringify(project);
  if (undoStack[undoStack.length - 1] !== s) undoStack.push(s);
  if (undoStack.length > 100) undoStack.shift();
  redoStack.length = 0;
}
function restore(from, to) {
  const now = JSON.stringify(project);
  let s = from.pop();
  while (s === now) s = from.pop();
  if (!s) return;
  to.push(now);
  project = JSON.parse(s);
  cur = -1;
  selected = null;
  render();
  seek(Math.min(t, total()));
}
const undo = () => restore(undoStack, redoStack);
const redo = () => restore(redoStack, undoStack);

// ---------- Media toevoegen ----------
// Video's gaan eerst naar de mediabibliotheek (project.media). Met toTimeline komen ze ook
// achteraan (of op plek `at`) in de tijdlijn.
const mediaFromClip = (c) => ({ id: uid(), path: c.path, url: c.url, name: c.name, duration: c.duration, hasAudio: c.hasAudio, kind: c.kind });
function ensureMedia() {
  project.media = project.media || [];
  for (const c of project.clips) if (!project.media.some((m) => m.path === c.path)) project.media.push(mediaFromClip(c));
}
async function addVideos(paths, toTimeline = false, at = null) {
  if (!paths.length) return [];
  snapshot();
  ensureMedia();
  const items = [];
  for (const p of paths) {
    try {
      let m = project.media.find((x) => x.path === p);
      if (!m) {
        const info = await window.api.probe(p);
        if (!info.hasVideo) { toast(`${info.name} heeft geen beeld en is overgeslagen.`); continue; }
        m = { id: uid(), path: info.path, url: info.url, name: info.name, duration: info.duration, hasAudio: info.hasAudio };
        project.media.push(m);
      }
      items.push(m);
    } catch (e) {
      toast(e.message);
    }
  }
  if (toTimeline && items.length) placeMedia(items, at, false);
  else render();
  return items;
}
// Zet media-items als clips in de tijdlijn, op index `at` (of achteraan).
function placeMedia(items, at = null, snap = true, len = null) {
  if (snap) snapshot();
  const wasEmpty = !project.clips.length;
  let i = at == null ? project.clips.length : clamp(at, 0, project.clips.length);
  let last;
  for (const m of items) {
    last = { id: uid(), path: m.path, url: m.url, name: m.name, duration: m.duration, hasAudio: m.hasAudio, kind: m.kind, in: 0, out: len ? Math.min(len, m.duration) : m.duration };
    project.clips.splice(i++, 0, last);
  }
  if (last) selected = { type: 'clip', id: last.id };
  cur = -1;
  if (wasEmpty || pps * total() < 200) fitZoom();
  render();
  seek(t);
}
// Index in de tijdlijn net na de clip onder de afspeelkop.
function indexAfterPlayhead() {
  const loc = locate(t);
  return loc ? loc.i + 1 : project.clips.length;
}
// Index in de tijdlijn die het dichtst bij tijd `time` op een clipgrens ligt.
function boundaryIndex(time) {
  const st = starts();
  let best = project.clips.length, bd = Infinity;
  for (let i = 0; i <= project.clips.length; i++) {
    const x = i < st.length ? st[i] : total();
    if (Math.abs(x - time) < bd) { bd = Math.abs(x - time); best = i; }
  }
  return best;
}

// ---------- Miniaturen ----------
const thumbCache = new Map(); // pad -> { times, urls } of 'busy'
const thumbCount = (d) => clamp(Math.round(d / 2), 4, 40);
function getThumbs(m) {
  const c = thumbCache.get(m.path);
  if (c) return c === 'busy' ? null : c;
  thumbCache.set(m.path, 'busy');
  window.api.mediaThumbs(m.path, m.duration, thumbCount(m.duration)).then((r) => {
    thumbCache.set(m.path, r || { times: [], urls: [] });
    render();
  }).catch(() => thumbCache.set(m.path, { times: [], urls: [] }));
  return null;
}
function thumbAt(th, time) {
  if (!th || !th.urls.length) return null;
  let k = 0;
  for (let i = 0; i < th.times.length; i++) if (Math.abs(th.times[i] - time) < Math.abs(th.times[k] - time)) k = i;
  for (let d = 0; d < th.urls.length; d++) {
    if (th.urls[k - d]) return th.urls[k - d];
    if (th.urls[k + d]) return th.urls[k + d];
  }
  return null;
}

async function setMusic(p) {
  if (!p) return;
  try {
    const info = await window.api.probe(p);
    if (!info.hasAudio) return toast('Dit bestand bevat geen geluid.');
    snapshot();
    project.music = { path: info.path, url: info.url, name: info.name, duration: info.duration, volume: project.music?.volume ?? 0.4 };
    render();
  } catch (e) {
    toast(e.message);
  }
}

// ---------- Bewerkingen ----------
function selectedClipIndex() {
  return selected?.type === 'clip' ? project.clips.findIndex((c) => c.id === selected.id) : -1;
}
function split() {
  const loc = locate(t);
  if (!loc) return toast('Zet de afspeelkop op een clip om te knippen.');
  const c = project.clips[loc.i];
  const at = c.in + loc.offset;
  if (at - c.in < MIN_LEN || c.out - at < MIN_LEN) return toast('Te dicht bij de rand van de clip om te knippen.');
  snapshot();
  const second = { ...c, id: uid(), in: at };
  c.out = at;
  project.clips.splice(loc.i + 1, 0, second);
  selected = { type: 'clip', id: second.id };
  cur = -1;
  render();
  seek(t);
}
function deleteSelected() {
  if (!selected) return toast('Selecteer eerst een clip, tekst of effect.');
  snapshot();
  if (selected.type === 'clip') project.clips = project.clips.filter((c) => c.id !== selected.id);
  else if (selected.type === 'sfx') { project.sfx = project.sfx.filter((x) => x.id !== selected.id); syncSfx(true); }
  else project.texts = project.texts.filter((x) => x.id !== selected.id);
  selected = null;
  cur = -1;
  render();
  seek(Math.min(t, total()));
}
function addText() {
  if (!project.clips.length) return toast('Voeg eerst een clip toe.');
  snapshot();
  const start = Math.min(t, Math.max(0, total() - 1));
  const tx = { id: uid(), text: 'Jouw tekst', start, end: Math.min(total(), start + 3), position: 'bottom', size: 'medium', color: '#ffffff' };
  project.texts.push(tx);
  selected = { type: 'text', id: tx.id };
  render();
  $('iText').focus();
  $('iText').select();
}

// ---------- Preview / afspelen ----------
function loadClip(i, offset) {
  const c = project.clips[i];
  const src = c.url;
  if (video.dataset.src !== src) {
    video.dataset.src = src;
    video.src = src;
  }
  cur = i;
  video.currentTime = c.in + offset;
  video.volume = clamp(project.clipVolume, 0, 1);
}
function seek(time) {
  t = clamp(time, 0, total());
  const loc = locate(t);
  if (loc) loadClip(loc.i, loc.offset);
  else if (!project.clips.length) { video.removeAttribute('src'); delete video.dataset.src; cur = -1; }
  syncMusic(true);
  syncSfx(true);
  updateFrame();
}
function play() {
  if (!project.clips.length) return;
  if (t >= total() - 0.05) seek(0);
  playing = true;
  $('btnPlay').textContent = '❚❚';
  const loc = locate(t);
  if (loc && cur !== loc.i) loadClip(loc.i, loc.offset);
  video.play().catch(() => {});
  syncMusic(true);
  syncSfx(true);
}
function pause() {
  playing = false;
  $('btnPlay').textContent = '▶';
  video.pause();
  music.pause();
  syncSfx(true);
}
function syncMusic(force) {
  const m = project.music;
  if (!m) { music.pause(); return; }
  if (music.dataset.src !== m.url) { music.dataset.src = m.url; music.src = m.url; }
  music.volume = clamp(m.volume, 0, 1);
  const want = m.duration ? t % m.duration : t;
  if (force || Math.abs(music.currentTime - want) > 0.3) music.currentTime = want;
  if (playing && music.paused) music.play().catch(() => {});
  if (!playing && !music.paused) music.pause();
}
function tick() {
  if (playing && cur >= 0 && project.clips[cur]) {
    const c = project.clips[cur];
    const st = starts();
    t = st[cur] + (video.currentTime - c.in);
    if (video.currentTime >= c.out - 0.03 || video.ended) {
      if (cur + 1 < project.clips.length) {
        t = st[cur + 1];
        loadClip(cur + 1, 0);
        video.play().catch(() => {});
      } else {
        t = total();
        pause();
      }
    }
    syncMusic(false);
    syncSfx(false);
    updateFrame();
  }
  requestAnimationFrame(tick);
}

function layoutStage() {
  const wrap = $('stageWrap');
  const W = wrap.clientWidth - 24, H = wrap.clientHeight - 24;
  const a = ASPECT[project.format] || ASPECT.landscape;
  let w = W, h = W / a;
  if (h > H) { h = H; w = H * a; }
  $('stage').style.width = w + 'px';
  $('stage').style.height = h + 'px';
  renderOverlay();
}
function renderOverlay() {
  const el = $('overlay');
  const H = $('stage').clientHeight;
  const W = $('stage').clientWidth;
  const active = project.texts.filter((x) => t >= x.start && t <= x.end && x.text.trim());
  el.innerHTML = '';
  for (const x of active) {
    const d = document.createElement('div');
    d.className = 'txt';
    const base = Math.min(W, H) * (TEXT_SIZES[x.size] || TEXT_SIZES.medium);
    const size = Math.min(base, (W * 0.9) / (Math.max(1, [...x.text.trim()].length) * 0.68)); // zelfde als src/ffmpeg.js
    d.style.fontSize = size + 'px';
    d.style.color = x.color;
    d.style.webkitTextStrokeWidth = Math.max(2, size * 0.12) + 'px';
    d.textContent = x.text.trim();
    if (x.position === 'top') d.style.top = H * 0.08 + 'px';
    else if (x.position === 'center') { d.style.top = '50%'; d.style.transform = 'translateY(-50%)'; }
    else d.style.bottom = H * 0.08 + 'px';
    el.appendChild(d);
  }
}
function updateFrame() {
  $('tNow').textContent = fmt(t);
  $('playhead').style.left = 70 + t * pps + 'px';
  renderOverlay();
  // afspeelkop in beeld houden tijdens afspelen
  if (playing) {
    const sc = $('tlScroll');
    const x = 70 + t * pps;
    if (x > sc.scrollLeft + sc.clientWidth - 40) sc.scrollLeft = x - 100;
  }
}

// ---------- Tijdlijn tekenen ----------
function fitZoom() {
  const w = $('tlScroll').clientWidth - 120;
  const tot = total();
  if (tot > 0) pps = clamp(w / tot, 2, 200);
  $('zoom').value = pps;
}
function render() {
  const tot = total();
  $('tTotal').textContent = fmt(tot);
  $('emptyMsg').classList.toggle('hidden', project.clips.length > 0);
  $('format').value = project.format;
  $('clipVolume').value = project.clipVolume;
  const inner = $('tlInner');
  inner.style.width = 70 + Math.max(tot + 10, 30) * pps + 'px';

  // liniaal
  const ruler = $('ruler');
  ruler.innerHTML = '';
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((s) => s * pps >= 60) || 600;
  for (let s = 0; s <= tot + 10; s += step) {
    const d = document.createElement('div');
    d.className = 'tick';
    d.style.left = s * pps + 'px';
    d.textContent = fmt(s).replace(/\.0$/, '');
    ruler.appendChild(d);
  }

  // videospoor
  const tv = $('trackVideo');
  tv.querySelectorAll('.block').forEach((b) => b.remove());
  const st = starts();
  project.clips.forEach((c, i) => {
    const b = document.createElement('div');
    b.className = 'block clip' + (selected?.id === c.id ? ' selected' : '');
    b.style.left = st[i] * pps + 'px';
    b.style.width = Math.max(4, len(c) * pps) + 'px';
    b.title = `${c.name}\n${fmt(len(c))}`;
    const w = Math.max(4, len(c) * pps);
    const th = getThumbs(c);
    let strip = '';
    if (th) {
      const tileW = 66 * (ASPECT[project.format] || 16 / 9) > 120 ? 120 : 66 * (ASPECT[project.format] || 16 / 9);
      const n = Math.min(200, Math.ceil(w / tileW));
      for (let k = 0; k < n; k++) {
        const u = thumbAt(th, c.in + ((k + 0.5) * tileW) / pps);
        strip += u ? `<img src="${u}" style="width:${tileW}px" />` : `<i style="width:${tileW}px;flex-shrink:0"></i>`;
      }
    }
    b.innerHTML = `<div class="strip">${strip}</div><div class="cliplbl">${escapeHtml(c.name)}<span class="dur">${fmt(len(c))}</span></div><div class="handle l"></div><div class="handle r"></div>`;
    b.dataset.id = c.id;
    b.draggable = true;
    attachClipEvents(b, c);
    tv.appendChild(b);
  });

  // tekstspoor
  const tt = $('trackText');
  tt.querySelectorAll('.block').forEach((b) => b.remove());
  project.texts.forEach((x) => {
    const b = document.createElement('div');
    b.className = 'block text' + (selected?.id === x.id ? ' selected' : '');
    b.style.left = x.start * pps + 'px';
    b.style.width = Math.max(4, (x.end - x.start) * pps) + 'px';
    b.innerHTML = `${escapeHtml(x.text)}<div class="handle l"></div><div class="handle r"></div>`;
    attachTextEvents(b, x);
    tt.appendChild(b);
  });

  // effectenspoor (overlappende effecten om en om in twee rijen)
  const ts = $('trackSfx');
  ts.querySelectorAll('.block').forEach((b) => b.remove());
  const laneEnd = [-1, -1];
  [...project.sfx].sort((a, b) => a.start - b.start).forEach((x) => {
    let lane = laneEnd[0] <= x.start ? 0 : laneEnd[1] <= x.start ? 1 : laneEnd[0] <= laneEnd[1] ? 0 : 1;
    laneEnd[lane] = x.start + x.duration;
    const b = document.createElement('div');
    b.className = 'block sfx' + (lane ? ' lane1' : '') + (selected?.id === x.id ? ' selected' : '');
    b.style.left = x.start * pps + 'px';
    b.style.width = Math.max(6, x.duration * pps) + 'px';
    b.title = `${x.name}\n${fmt(x.start)}`;
    b.textContent = '🔊 ' + x.name;
    attachSfxEvents(b, x);
    ts.appendChild(b);
  });

  // muziekspoor
  const tm = $('trackMusic');
  tm.querySelectorAll('.block').forEach((b) => b.remove());
  if (project.music) {
    const b = document.createElement('div');
    b.className = 'block music';
    b.style.left = '0px';
    b.style.width = Math.max(4, tot * pps) + 'px';
    b.textContent = '♪ ' + project.music.name;
    tm.appendChild(b);
  }
  $('btnMusic').textContent = project.music ? '♪ Andere muziek kiezen' : '♪ Achtergrondmuziek kiezen';
  $('musicInfo').classList.toggle('hidden', !project.music);
  if (project.music) {
    $('musicName').textContent = project.music.name;
    $('musicVolume').value = project.music.volume;
  }

  renderInspector();
  layoutStage();
  updateFrame();
  if (typeof renderBrowser === 'function') renderBrowser();
}
function escapeHtml(s) {
  return s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

function renderInspector() {
  const ci = selectedClipIndex();
  const tx = selected?.type === 'text' ? project.texts.find((x) => x.id === selected.id) : null;
  const sx = selSfx();
  const had = !$('inspector').classList.contains('hidden');
  const has = ci >= 0 || !!tx || !!sx || !!document.querySelector('#inspector [data-keep-open]:not(.hidden)');
  $('inspector').classList.toggle('hidden', !has);
  if (had !== has) requestAnimationFrame(layoutStage);
  $('inspClip').classList.toggle('hidden', ci < 0);
  $('inspText').classList.toggle('hidden', !tx);
  $('inspSfx').classList.toggle('hidden', !sx);
  if (sx) {
    $('iSfxName').textContent = '🔊 ' + sx.name;
    $('iSfxLen').textContent = `Lengte ${fmt(sx.duration)}`;
    setIfIdle('iSStart', sx.start.toFixed(2));
    setIfIdle('iSVol', sx.volume);
    $('iSVolTxt').textContent = Math.round(sx.volume * 100) + '%' + (sx.volume > 1 ? ' (boven 100% hoor je pas in de export)' : '');
  }
  if (ci >= 0) {
    const c = project.clips[ci];
    $('iClipName').textContent = c.name;
    $('iClipLen').textContent = `Origineel ${fmt(c.duration)} · in tijdlijn ${fmt(len(c))}`;
    setIfIdle('iIn', c.in.toFixed(1));
    setIfIdle('iOut', c.out.toFixed(1));
  }
  if (tx) {
    setIfIdle('iText', tx.text);
    setIfIdle('iTStart', tx.start.toFixed(1));
    setIfIdle('iTEnd', tx.end.toFixed(1));
    $('iTPos').value = tx.position;
    $('iTSize').value = tx.size;
    $('iTColor').value = tx.color;
  }
}
function setIfIdle(id, v) {
  if (document.activeElement !== $(id)) $(id).value = v;
}

// ---------- Slepen in de tijdlijn ----------
let suppressTrackClick = false;
function startDrag(e, onMove, onEnd) {
  e.preventDefault();
  e.stopPropagation();
  suppressTrackClick = true;
  const x0 = e.clientX;
  snapshot();
  const move = (ev) => onMove((ev.clientX - x0) / pps);
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    setTimeout(() => (suppressTrackClick = false), 0);
    onEnd && onEnd();
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}
function select(type, id) {
  selected = { type, id };
  render();
}

let dragClipId = null;
function attachClipEvents(b, c) {
  b.querySelector('.handle.l').addEventListener('mousedown', (e) => {
    select('clip', c.id);
    const in0 = c.in;
    startDrag(e, (d) => { c.in = clamp(in0 + d, 0, c.out - MIN_LEN); cur = -1; render(); }, () => seek(t));
  });
  b.querySelector('.handle.r').addEventListener('mousedown', (e) => {
    select('clip', c.id);
    const out0 = c.out;
    startDrag(e, (d) => { c.out = clamp(out0 + d, c.in + MIN_LEN, c.duration); cur = -1; render(); }, () => seek(Math.min(t, total())));
  });
  b.addEventListener('click', (e) => { e.stopPropagation(); select('clip', c.id); });
  b.addEventListener('dragstart', (e) => {
    if (e.target.classList.contains('handle')) return e.preventDefault();
    dragClipId = c.id;
    e.dataTransfer.effectAllowed = 'move';
  });
  b.addEventListener('dragend', () => { dragClipId = null; });
  b.addEventListener('dragover', (e) => {
    if (!dragClipId) return;
    e.preventDefault();
    const r = b.getBoundingClientRect();
    const after = e.clientX > r.left + r.width / 2;
    b.classList.toggle('dropafter', after);
    b.classList.toggle('dropbefore', !after);
  });
  b.addEventListener('dragleave', () => b.classList.remove('dropbefore', 'dropafter'));
  b.addEventListener('drop', (e) => {
    if (!dragClipId) return;
    e.preventDefault();
    e.stopPropagation();
    const after = b.classList.contains('dropafter');
    b.classList.remove('dropbefore', 'dropafter');
    if (dragClipId === c.id) return;
    snapshot();
    const from = project.clips.findIndex((x) => x.id === dragClipId);
    const [moved] = project.clips.splice(from, 1);
    let to = project.clips.findIndex((x) => x.id === c.id);
    if (after) to++;
    project.clips.splice(to, 0, moved);
    selected = { type: 'clip', id: moved.id };
    dragClipId = null;
    cur = -1;
    render();
    seek(t);
  });
}
function attachTextEvents(b, x) {
  const maxT = () => Math.max(total(), x.end);
  b.addEventListener('mousedown', (e) => {
    if (e.target.classList.contains('handle')) return;
    select('text', x.id);
    const s0 = x.start, e0 = x.end, d = e0 - s0;
    startDrag(e, (dt) => { x.start = clamp(s0 + dt, 0, Math.max(0, maxT() - d)); x.end = x.start + d; render(); });
  });
  b.querySelector('.handle.l').addEventListener('mousedown', (e) => {
    select('text', x.id);
    const s0 = x.start;
    startDrag(e, (dt) => { x.start = clamp(s0 + dt, 0, x.end - MIN_LEN); render(); });
  });
  b.querySelector('.handle.r').addEventListener('mousedown', (e) => {
    select('text', x.id);
    const e0 = x.end;
    startDrag(e, (dt) => { x.end = clamp(e0 + dt, x.start + MIN_LEN, maxT() + 60); render(); });
  });
  b.addEventListener('click', (e) => e.stopPropagation());
}

// klikken op liniaal/sporen = afspeelkop verplaatsen
function timeFromEvent(e) {
  const r = $('tlInner').getBoundingClientRect();
  return (e.clientX - r.left - 70) / pps;
}
$('ruler').addEventListener('mousedown', (e) => {
  const was = playing;
  pause();
  seek(timeFromEvent(e));
  const move = (ev) => seek(timeFromEvent(ev));
  const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); if (was) play(); };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
});
['trackVideo', 'trackText', 'trackSfx', 'trackMusic'].forEach((id) =>
  $(id).addEventListener('click', (e) => {
    if (suppressTrackClick) return;
    pause();
    selected = null;
    seek(timeFromEvent(e));
    render();
  })
);

// ---------- Geluidseffecten ----------
let sfxLib = [];
const sfxPlayers = new Map(); // effect-id -> Audio (voor de preview tijdens afspelen)
const previewAudio = new Audio();
let previewKey = null;
const selSfx = () => (selected?.type === 'sfx' ? project.sfx.find((x) => x.id === selected.id) : null);

async function loadSfxLibrary(list) {
  sfxLib = list || (await window.api.sfxLibrary());
  const cats = [...new Set(sfxLib.map((e) => e.category))];
  const sel = $('sfxCat');
  const keep = sel.value;
  sel.innerHTML = '<option value="">Alle categorieën</option>' + cats.map((c) => `<option>${escapeHtml(c)}</option>`).join('');
  sel.value = cats.includes(keep) ? keep : '';
  // paden van ingebouwde effecten bijwerken (bv. als de app verplaatst is)
  project.sfx = project.sfx.map(relinkSfx);
  renderSfxLibrary();
}
function relinkSfx(x) {
  const e = sfxLib.find((l) => l.libId === x.libId);
  return e ? { ...x, path: e.path, url: e.url } : x;
}
function renderSfxLibrary() {
  const q = $('sfxSearch').value.trim().toLowerCase();
  const cat = $('sfxCat').value;
  const list = $('sfxList');
  list.innerHTML = '';
  let lastCat = null;
  const items = sfxLib.filter((e) => (!cat || e.category === cat) && (!q || (e.name + ' ' + e.category).toLowerCase().includes(q)));
  if (!items.length) list.innerHTML = '<p class="hint" style="padding:6px">Geen effecten gevonden.</p>';
  for (const e of items) {
    if (e.category !== lastCat) {
      lastCat = e.category;
      const h = document.createElement('div');
      h.className = 'sfxcat';
      h.textContent = e.category;
      list.appendChild(h);
    }
    const row = document.createElement('div');
    row.className = 'sfxitem' + (previewKey === e.libId ? ' playing' : '');
    row.draggable = true;
    row.title = e.name;
    const own = e.libId.startsWith('user:');
    row.innerHTML = `<button class="pv" title="Beluisteren">▶</button><span class="nm"></span><span class="d">${e.duration.toFixed(1)}s</span>` +
      (own ? '<button class="del" title="Uit Mijn geluiden verwijderen">🗑</button>' : '') + '<button class="add" title="Op de afspeelkop zetten">+</button>';
    if (own) row.querySelector('.del').onclick = async () => {
      if (!(await window.api.confirm(`"${e.name}" verwijderen uit Mijn geluiden?`))) return;
      const list = await window.api.sfxDelete(e.libId);
      if (list) loadSfxLibrary(list);
    };
    row.querySelector('.nm').textContent = e.name;
    row.querySelector('.pv').onclick = () => previewSound(e.libId, e.url, 1);
    row.querySelector('.add').onclick = () => addSfx(e, t);
    row.addEventListener('dragstart', (ev) => {
      ev.dataTransfer.setData('application/x-esmovie-sfx', e.libId);
      ev.dataTransfer.effectAllowed = 'copy';
    });
    list.appendChild(row);
  }
}
function previewSound(key, url, vol) {
  if (previewKey === key && !previewAudio.paused) {
    previewAudio.pause();
    previewKey = null;
  } else {
    previewAudio.src = url;
    previewAudio.volume = clamp(vol, 0, 1);
    previewAudio.currentTime = 0;
    previewAudio.play().catch(() => {});
    previewKey = key;
  }
  renderSfxLibrary();
}
previewAudio.addEventListener('ended', () => { previewKey = null; renderSfxLibrary(); });

function addSfx(e, start) {
  if (!project.clips.length) return toast('Voeg eerst een clip toe.');
  snapshot();
  const x = { id: uid(), libId: e.libId, name: e.name, path: e.path, url: e.url, duration: e.duration, start: clamp(start, 0, Math.max(0, total() - 0.05)), volume: 1 };
  project.sfx.push(x);
  selected = { type: 'sfx', id: x.id };
  render();
  if (!playing) previewSound('placed', x.url, x.volume);
}

function syncSfx(force) {
  const live = new Set();
  for (const x of project.sfx) {
    live.add(x.id);
    let a = sfxPlayers.get(x.id);
    const active = playing && t >= x.start && t < x.start + x.duration;
    if (!active) {
      if (a && !a.paused) a.pause();
      continue;
    }
    if (!a) { a = new Audio(); sfxPlayers.set(x.id, a); }
    if (a.dataset.src !== x.url) { a.dataset.src = x.url; a.src = x.url; }
    a.volume = clamp(x.volume, 0, 1) * 1;
    const want = t - x.start;
    if (force || a.paused) {
      if (Math.abs(a.currentTime - want) > 0.08) a.currentTime = want;
      if (a.paused) a.play().catch(() => {});
    }
  }
  for (const [id, a] of sfxPlayers) if (!live.has(id)) { a.pause(); sfxPlayers.delete(id); }
}

function attachSfxEvents(b, x) {
  b.addEventListener('mousedown', (e) => {
    select('sfx', x.id);
    const s0 = x.start;
    startDrag(e, (dt) => { x.start = clamp(s0 + dt, 0, Math.max(0, total() - 0.05)); render(); });
  });
  b.addEventListener('click', (e) => e.stopPropagation());
}

// effect uit de lijst op de tijdlijn laten vallen
let dropMark = null;
function showDropMark(time) {
  if (!dropMark) { dropMark = document.createElement('div'); dropMark.className = 'dropmark'; $('tlInner').appendChild(dropMark); }
  const i = boundaryIndex(time);
  dropMark.style.left = 70 + (i < project.clips.length ? starts()[i] : total()) * pps + 'px';
}
function hideDropMark() { dropMark?.remove(); dropMark = null; }
$('tlInner').addEventListener('dragover', (e) => {
  const types = [...e.dataTransfer.types];
  if (types.includes('application/x-esmovie-sfx')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
  else if (types.includes('application/x-esmovie-media')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; showDropMark(Math.max(0, timeFromEvent(e))); }
});
$('tlInner').addEventListener('dragleave', (e) => { if (!$('tlInner').contains(e.relatedTarget)) hideDropMark(); });
$('tlInner').addEventListener('drop', (e) => {
  hideDropMark();
  const mid = e.dataTransfer.getData('application/x-esmovie-media');
  if (!mid) return;
  e.preventDefault();
  e.stopPropagation();
  const m = (project.media || []).find((x) => x.id === mid);
  if (m) placeMedia([m], boundaryIndex(Math.max(0, timeFromEvent(e))), true, m.kind === 'bg' ? 4 : null);
});
$('tlInner').addEventListener('drop', (e) => {
  const id = e.dataTransfer.getData('application/x-esmovie-sfx');
  if (!id) return;
  e.preventDefault();
  e.stopPropagation();
  const item = sfxLib.find((l) => l.libId === id);
  if (item) addSfx(item, Math.max(0, timeFromEvent(e)));
});

$('sfxSearch').oninput = renderSfxLibrary;
$('sfxCat').onchange = renderSfxLibrary;
$('btnSfxImport').onclick = async () => {
  const list = await window.api.sfxImport();
  if (!list) return;
  await loadSfxLibrary(list);
  $('sfxCat').value = 'Mijn geluiden';
  renderSfxLibrary();
  toast('Geluiden toegevoegd aan "Mijn geluiden".');
};
// Geluid van link
let busyLink = false;
window.api.onLinkStatus((m) => { $('lkStatus').textContent = m; $('vrStatus').textContent = m; });
$('btnLink').onclick = () => { $('linkModal').classList.remove('hidden'); $('lkStatus').textContent = ''; $('lkUrl').focus(); };
$('lkClose').onclick = () => { if (!busyLink) $('linkModal').classList.add('hidden'); };
async function fetchSound(opts) {
  busyLink = true;
  try {
    const r = await window.api.sfxFromLink(opts);
    if (r.ok) {
      await loadSfxLibrary(r.library);
      $('sfxCat').value = 'Mijn geluiden';
      $('sfxSearch').value = '';
      renderSfxLibrary();
    }
    return r;
  } finally {
    busyLink = false;
  }
}
$('lkGo').onclick = async () => {
  if (busyLink) return;
  $('lkGo').disabled = true;
  const r = await fetchSound({ url: $('lkUrl').value, name: $('lkName').value, from: $('lkFrom').value, to: $('lkTo').value });
  $('lkGo').disabled = false;
  if (r.ok) {
    $('lkStatus').textContent = `✓ "${r.name}" staat in Mijn geluiden. Plak gerust nog een link.`;
    ['lkUrl', 'lkName', 'lkFrom', 'lkTo'].forEach((id) => ($(id).value = ''));
  } else $('lkStatus').textContent = '✗ ' + r.error;
};

// Top 100 virale geluiden
let viral = null;
const viralDone = new Set();
async function renderViral() {
  viral = viral || (await window.api.viralList());
  const q = $('vrSearch').value.trim().toLowerCase();
  const list = $('vrList');
  list.innerHTML = '';
  sfxLib.filter((e) => e.libId.startsWith('user:')).forEach((e) => viralDone.add(e.name));
  viral.forEach((v, i) => {
    if (q && !v.name.toLowerCase().includes(q)) return;
    const row = document.createElement('div');
    row.className = 'vritem' + (viralDone.has(v.name) ? ' done' : '');
    row.innerHTML = `<span class="nr">${i + 1}</span><span class="nm"></span><button class="add">${viralDone.has(v.name) ? '✓ Toegevoegd' : '⬇ Toevoegen'}</button><button class="yt">YouTube</button><button class="mi">Myinstants</button>`;
    row.querySelector('.nm').textContent = v.name;
    row.querySelector('.yt').onclick = () => window.api.openSearch('youtube', v.q);
    row.querySelector('.mi').onclick = () => window.api.openSearch('myinstants', v.q);
    const add = row.querySelector('.add');
    add.onclick = async () => {
      if (busyLink) return toast('Even wachten, er wordt al een geluid opgehaald.');
      add.disabled = true;
      add.textContent = 'Bezig…';
      const r = await fetchSound({ query: v.q, name: v.name });
      add.disabled = false;
      if (r.ok) { viralDone.add(v.name); $('vrStatus').textContent = `✓ "${r.name}" staat in Mijn geluiden.`; }
      else $('vrStatus').textContent = '✗ ' + r.error;
      renderViral();
    };
    list.appendChild(row);
  });
}
$('btnViral').onclick = () => { $('viralModal').classList.remove('hidden'); $('vrStatus').textContent = ''; renderViral(); };
$('vrSearch').oninput = renderViral;
$('vrClose').onclick = () => $('viralModal').classList.add('hidden');

$('btnSfxFolder').onclick = () => window.api.sfxOpenFolder();
bindField('iSStart', (v) => { const x = selSfx(); if (x && v !== '') x.start = clamp(+v, 0, Math.max(0, total() - 0.05)); });
bindField('iSVol', (v) => { const x = selSfx(); if (x) x.volume = +v; });
$('iSSetStart').onclick = () => { const x = selSfx(); if (!x) return; snapshot(); x.start = clamp(t, 0, Math.max(0, total() - 0.05)); render(); };
$('iSPreview').onclick = () => { const x = selSfx(); if (x) previewSound('placed', x.url, x.volume); };

// ---------- Knoppen & velden ----------
$('btnAddClips').onclick = async () => {
  const items = await addVideos(await window.api.pickVideos(), !project.clips.length);
  if (items.length && project.clips.length) showTab('media');
};
$('btnAddText').onclick = addText;
$('btnMusic').onclick = async () => setMusic(await window.api.pickMusic());
$('btnMusicRemove').onclick = () => { snapshot(); project.music = null; music.pause(); render(); };
$('btnPlay').onclick = () => (playing ? pause() : play());
$('btnStart').onclick = () => { seek(0); $('tlScroll').scrollLeft = 0; };
$('btnEnd').onclick = () => { pause(); seek(total()); };
$('btnBack').onclick = () => seek(t - 1);
$('btnFwd').onclick = () => seek(t + 1);
$('btnFull').onclick = () => { if (document.fullscreenElement) document.exitFullscreen(); else $('stage').requestFullscreen().catch(() => {}); };
document.addEventListener('fullscreenchange', () => setTimeout(layoutStage, 50));
$('btnFit').onclick = () => { fitZoom(); render(); $('tlScroll').scrollLeft = 0; };
$('inspClose').onclick = () => { selected = null; render(); };
$('btnSplit').onclick = split;
$('btnDelete').onclick = deleteSelected;
$('btnUndo').onclick = undo;
$('btnRedo').onclick = redo;
$('zoom').oninput = (e) => { pps = +e.target.value; render(); };
$('format').onchange = (e) => { snapshot(); project.format = e.target.value; render(); };
$('clipVolume').addEventListener('pointerdown', snapshot);
$('clipVolume').oninput = (e) => { project.clipVolume = +e.target.value; video.volume = clamp(project.clipVolume, 0, 1); };
$('musicVolume').addEventListener('pointerdown', snapshot);
$('musicVolume').oninput = (e) => { if (project.music) { project.music.volume = +e.target.value; syncMusic(false); } };

function bindField(id, apply) {
  const el = $(id);
  el.addEventListener('focus', snapshot);
  el.addEventListener('input', () => { apply(el.value); render(); });
  el.addEventListener('change', () => { el.blur(); render(); });
}
const selClip = () => project.clips[selectedClipIndex()];
const selText = () => project.texts.find((x) => x.id === selected?.id);
bindField('iIn', (v) => { const c = selClip(); if (c && v !== '') { c.in = clamp(+v, 0, c.out - MIN_LEN); cur = -1; } });
bindField('iOut', (v) => { const c = selClip(); if (c && v !== '') { c.out = clamp(+v, c.in + MIN_LEN, c.duration); cur = -1; } });
bindField('iText', (v) => { const x = selText(); if (x) x.text = v; });
bindField('iTStart', (v) => { const x = selText(); if (x && v !== '') x.start = clamp(+v, 0, x.end - MIN_LEN); });
bindField('iTEnd', (v) => { const x = selText(); if (x && v !== '') x.end = Math.max(+v, x.start + MIN_LEN); });
['iTPos', 'iTSize', 'iTColor'].forEach((id) => {
  $(id).addEventListener('focus', snapshot);
  $(id).addEventListener('input', (e) => {
    const x = selText();
    if (!x) return;
    x[{ iTPos: 'position', iTSize: 'size', iTColor: 'color' }[id]] = e.target.value;
    render();
  });
});
$('iSetIn').onclick = () => {
  const ci = selectedClipIndex();
  const loc = locate(t);
  if (!loc || loc.i !== ci) return toast('Zet de afspeelkop eerst op deze clip.');
  snapshot();
  const c = project.clips[ci];
  c.in = clamp(c.in + loc.offset, 0, c.out - MIN_LEN);
  cur = -1;
  render();
  seek(starts()[ci]);
};
$('iSetOut').onclick = () => {
  const ci = selectedClipIndex();
  const loc = locate(t);
  if (!loc || loc.i !== ci) return toast('Zet de afspeelkop eerst op deze clip.');
  snapshot();
  const c = project.clips[ci];
  c.out = clamp(c.in + loc.offset, c.in + MIN_LEN, c.duration);
  cur = -1;
  render();
  seek(t);
};

// Opslaan / openen
async function save() {
  const f = await window.api.saveProject(project, projectFile);
  if (f) { projectFile = f; toast('Project opgeslagen.'); }
}
$('btnSave').onclick = save;
$('btnOpen').onclick = async () => {
  const r = await window.api.openProject();
  if (!r) return;
  snapshot();
  project = r.project;
  project.sfx = (project.sfx || []).map(relinkSfx);
  ensureMedia();
  projectFile = r.file;
  selected = null;
  cur = -1;
  fitZoom();
  render();
  seek(0);
};

// Exporteren
$('btnExport').onclick = async () => {
  if (!project.clips.length) return toast('Voeg eerst clips toe.');
  pause();
  const m = $('exportModal');
  m.classList.remove('hidden');
  $('exTitle').textContent = 'Bezig met exporteren…';
  $('exBar').style.width = '0%';
  $('exMsg').textContent = 'Kies waar je de video wilt opslaan…';
  ['exErr', 'exShow', 'exClose'].forEach((id) => $(id).classList.add('hidden'));
  $('exCancel').classList.remove('hidden');
  const r = await window.api.exportVideo(project);
  $('exCancel').classList.add('hidden');
  $('exClose').classList.remove('hidden');
  if (r.canceled) return m.classList.add('hidden');
  if (r.ok) {
    $('exTitle').textContent = 'Klaar! 🎉';
    $('exBar').style.width = '100%';
    $('exMsg').textContent = r.file;
    $('exShow').classList.remove('hidden');
    $('exShow').onclick = () => window.api.showFile(r.file);
  } else {
    $('exTitle').textContent = 'Er ging iets mis';
    $('exMsg').textContent = r.error.split('\n')[0];
    $('exErr').textContent = r.error;
    $('exErr').classList.remove('hidden');
  }
};
window.api.onExportProgress((p) => {
  $('exBar').style.width = Math.round(p * 100) + '%';
  $('exMsg').textContent = Math.round(p * 100) + '%';
});
$('exCancel').onclick = () => window.api.cancelExport();
$('exClose').onclick = () => $('exportModal').classList.add('hidden');

// Sneltoetsen
window.addEventListener('keydown', (e) => {
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && document.activeElement.type !== 'range';
  if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); return save(); }
  if (typing) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); return undo(); }
  if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); return redo(); }
  if (e.code === 'Space') { e.preventDefault(); playing ? pause() : play(); }
  else if (e.key === 's' || e.key === 'S') split();
  else if (e.key === 'Delete' || e.key === 'Backspace') deleteSelected();
  else if (e.key === 'Home') seek(0);
  else if (e.key === 'End') { pause(); seek(total()); }
  else if (e.key === 'ArrowLeft') { pause(); seek(t - (e.shiftKey ? 1 : 1 / 30)); }
  else if (e.key === 'ArrowRight') { pause(); seek(t + (e.shiftKey ? 1 : 1 / 30)); }
});

// Bestanden slepen vanuit Verkenner
let dragDepth = 0;
const isFileDrag = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (isFileDrag(e)) { dragDepth++; document.body.classList.add('dropping'); } });
window.addEventListener('dragleave', (e) => { if (isFileDrag(e) && --dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dropping'); } });
window.addEventListener('dragover', (e) => { if (isFileDrag(e)) e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  if (!isFileDrag(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dropping');
  const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f));
  const vids = paths.filter((p) => VIDEO_EXT.test(p));
  const aud = paths.find((p) => AUDIO_EXT.test(p));
  const onTl = !!e.target.closest?.('.timeline');
  if (vids.length) await addVideos(vids, onTl || !project.clips.length, onTl ? boundaryIndex(Math.max(0, timeFromEvent(e))) : null);
  if (aud) await setMusic(aud);
  if (!vids.length && !aud) toast('Dit bestandstype wordt niet ondersteund.');
});

window.addEventListener('resize', layoutStage);
video.addEventListener('error', () => {
  if (video.src) toast('Deze video kan niet in de preview worden getoond (exporteren werkt mogelijk wel).');
});

render();
requestAnimationFrame(tick);
loadSfxLibrary();

// ---------- Updates ----------
async function checkUpdate(manual) {
  const r = await window.api.updateCheck();
  if (r.available) {
    $('updText').textContent = `Er is een nieuwe versie van Esmovie: ${r.version} (jij hebt ${r.current}).`;
    $('updateBar').classList.remove('hidden', 'busy');
  } else if (manual) {
    toast(r.error || `Je hebt de nieuwste versie (${r.current || await window.api.appVersion()}).`);
  }
}
$('btnUpdate').onclick = () => checkUpdate(true);
$('updLater').onclick = () => $('updateBar').classList.add('hidden');
$('updNow').onclick = async () => {
  pause();
  if (undoStack.length && !(await window.api.confirm('Esmovie sluit en start opnieuw na het bijwerken. Heb je je project opgeslagen? Doorgaan?'))) return;
  $('updateBar').classList.add('busy');
  $('updText').textContent = 'Update downloaden…';
  const r = await window.api.updateInstall();
  if (!r.ok) {
    $('updateBar').classList.remove('busy');
    $('updText').textContent = 'Bijwerken mislukt: ' + r.error;
  } else $('updText').textContent = 'Installeren… Esmovie start zo opnieuw.';
};
window.api.onUpdateProgress((p) => { $('updBar').style.width = Math.round(p * 100) + '%'; });
setTimeout(() => checkUpdate(false), 4000);
