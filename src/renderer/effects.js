// Esmovie - clip-effecten in de editor: het paneel in Eigenschappen en de preview.
// Gebruikt de gedeelde lijst uit ../fxdefs.js (window.FxDefs) en de globale
// editor-variabelen uit app.js (project, video, playing, t, cur, ...).
const FxUI = (() => {
  const D = window.FxDefs;
  const audioCache = new Map(); // 'pad|effect' -> { url } | { pending } | { error }
  let built = false;

  const spd = (c) => D.speedOf(c);
  const fxOf = (c) => (c.fx = { speed: 1, video: 'none', audio: 'none', ...(c.fx || {}) });
  const isOn = (c) => !!c && (spd(c) !== 1 || D.videoFx(c).id !== 'none' || D.audioFx(c).id !== 'none');

  // ---------- Paneel ----------
  function chip(group, item, label) {
    const b = document.createElement('button');
    b.className = 'fxchip';
    b.dataset.group = group;
    b.dataset.id = item.id;
    b.innerHTML = `<span class="ic">${item.icon}</span><span class="nm"></span>`;
    b.querySelector('.nm').textContent = label || item.name;
    b.title = item.name;
    b.onclick = () => choose(group, item.id);
    return b;
  }
  function build() {
    if (built || !document.getElementById('fxSpeed')) return;
    built = true;
    D.SPEEDS.forEach((s) => document.getElementById('fxSpeed').appendChild(chip('speed', s, s.id === 1 ? 'Normaal' : `${s.name} ${String(s.id).replace('.', ',')}×`)));
    D.VIDEO.forEach((v) => document.getElementById('fxVideo').appendChild(chip('video', v)));
    D.AUDIO.forEach((a) => document.getElementById('fxAudio').appendChild(chip('audio', a)));
    document.getElementById('fxAll').onclick = applyToAll;
    document.getElementById('fxReset').onclick = () => {
      const c = selClip();
      if (!c) return;
      snapshot();
      delete c.fx;
      changed();
    };
  }
  function choose(group, id) {
    const c = selClip();
    if (!c) return;
    snapshot();
    const fx = fxOf(c);
    if (group === 'speed') {
      // de afspeelkop op hetzelfde moment in de clip houden
      const i = project.clips.indexOf(c);
      const st = starts()[i];
      const inClip = t >= st && t < st + len(c);
      const srcPos = inClip ? c.in + (t - st) * spd(c) : null;
      fx.speed = Number(id);
      cur = -1;
      render();
      seek(srcPos != null ? starts()[i] + (srcPos - c.in) / spd(c) : Math.min(t, total()));
      toast(`Snelheid: ${D.SPEEDS.find((s) => s.id === fx.speed).name}`);
      return;
    }
    fx[group] = id;
    if (group === 'audio' && id !== 'none' && !c.hasAudio) toast('Deze clip heeft geen geluid.');
    changed();
  }
  function changed() {
    cur = -1;
    render();
    seek(t);
  }
  function applyToAll() {
    const c = selClip();
    if (!c) return;
    snapshot();
    project.clips.forEach((x) => { x.fx = c.fx ? { ...c.fx } : undefined; if (!x.fx) delete x.fx; });
    changed();
    toast('Effecten op alle clips gezet.');
  }
  function selClip() {
    return selected?.type === 'clip' ? project.clips.find((c) => c.id === selected.id) : null;
  }
  function renderPanel(c) {
    build();
    if (!c) return;
    const cur = { speed: String(spd(c)), video: D.videoFx(c).id, audio: D.audioFx(c).id };
    document.querySelectorAll('#inspFx .fxchip').forEach((b) => b.classList.toggle('on', cur[b.dataset.group] === b.dataset.id));
    document.getElementById('fxNoAudio').classList.toggle('hidden', !!c.hasAudio);
  }
  // Kleine icoontjes op het clip-blok in de tijdlijn
  function badges(c) {
    if (!isOn(c)) return '';
    const s = spd(c);
    const parts = [];
    if (s !== 1) parts.push(D.SPEEDS.find((x) => x.id === s)?.icon + ' ' + String(s).replace('.', ',') + '×');
    if (D.videoFx(c).id !== 'none') parts.push(D.videoFx(c).icon);
    if (D.audioFx(c).id !== 'none') parts.push(D.audioFx(c).icon);
    return `<div class="fxbadges">${parts.join(' ')}</div>`;
  }

  // ---------- Preview ----------
  // Wordt na applyLook() in app.js aangeroepen (elk beeldje, en bij zoeken/afspelen).
  // act = indexen van de clips die nu in beeld zijn, st = begintijden. De overgangen
  // zetten zelf transform/opacity op de spelers; wij voegen ons effect daaraan toe.
  const players = new Map(); // video-element -> Audio met het effect-geluid
  function look(act, st) {
    const H = document.getElementById('stage').clientHeight;
    let vignette = 0;
    for (const v of vids) {
      const c = v.clipId ? project.clips.find((x) => x.id === v.clipId) : null;
      const i = c ? project.clips.indexOf(c) : -1;
      const on = i >= 0 && act.includes(i);
      // snelheid geldt ook voor een clip die alvast klaarstaat
      const s = c ? spd(c) : 1;
      if (v.playbackRate !== s) { v.defaultPlaybackRate = s; v.playbackRate = s; }
      const css = on ? D.videoFx(c).css(t - st[i], H) : {};
      v.style.filter = css.filter || '';
      if (css.transform) v.style.transform = ((v.style.transform || '') + ' ' + css.transform).trim();
      if (on && css.vignette && v.style.visibility !== 'hidden') vignette = Math.max(vignette, css.vignette * (v.style.opacity === '' ? 1 : +v.style.opacity));
      syncAudio(v, on ? c : null);
    }
    const vig = document.getElementById('fxVignette');
    if (vig) vig.style.opacity = vignette;
  }
  function syncAudio(v, c) {
    let p = players.get(v);
    const a = c && c.hasAudio ? D.audioFx(c) : null;
    if (!a || a.id === 'none') {
      if (p && !p.paused) p.pause();
      v.muted = false;
      return;
    }
    const key = c.path + '|' + a.id;
    let e = audioCache.get(key);
    if (!e) {
      e = { pending: true };
      audioCache.set(key, e);
      toast(`${a.icon} ${a.name} wordt voorbereid…`);
      window.api.fxAudio(c.path, a.id).then((r) => {
        audioCache.set(key, r.ok ? { url: r.url } : { error: r.error });
        if (!r.ok) toast(r.error.split('\n')[0]);
        else if (playing) syncVideos(true);
      });
    }
    if (e.error) { v.muted = false; if (p && !p.paused) p.pause(); return; }
    v.muted = true; // het effect-geluid vervangt het gewone geluid
    if (!e.url) { if (p && !p.paused) p.pause(); return; }
    if (!p) { p = new Audio(); p.preload = 'auto'; players.set(v, p); }
    let force = false;
    if (p.dataset.key !== key) { p.dataset.key = key; p.src = e.url; force = true; }
    p.preservesPitch = true;
    if (p.playbackRate !== spd(c)) p.playbackRate = spd(c);
    p.volume = clamp(v.volume, 0, 1);
    const want = v.currentTime; // het effect-geluid loopt gelijk met het bronbestand
    const run = playing && !v.paused;
    if (force || (!run && Math.abs(p.currentTime - want) > 0.03) || Math.abs(p.currentTime - want) > 0.15 * Math.max(1, spd(c))) p.currentTime = want;
    if (run && p.paused) p.play().catch(() => {});
    if (!run && !p.paused) p.pause();
  }
  function pauseAll() {
    for (const p of players.values()) p.pause();
  }

  return { renderPanel, badges, look, pauseAll, isOn };
})();
