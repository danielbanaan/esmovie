// Esmovie - de bibliotheek links: tabbladen, mediabrowser, titels en achtergronden.
// Draait na app.js en gebruikt de functies daaruit (project, render, placeMedia, ...).

// ---------- Tabbladen ----------
function showTab(name) {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  document.querySelectorAll('.browser .pane').forEach((p) => p.classList.toggle('hidden', p.id !== 'pane-' + name));
  localStorage.setItem('esmovie.tab', name);
}
document.querySelectorAll('#tabs button').forEach((b) => (b.onclick = () => showTab(b.dataset.tab)));
showTab(localStorage.getItem('esmovie.tab') || 'media');

// ---------- Mediabrowser ----------
let mediaSel = null;
let mediaKey = '';
function renderBrowser() {
  ensureMedia();
  const q = $('mediaSearch').value.trim().toLowerCase();
  const items = project.media.filter((m) => !q || m.name.toLowerCase().includes(q));
  $('mediaEmpty').classList.toggle('hidden', project.media.length > 0);
  $('btnAllToTl').disabled = !project.media.some((m) => m.kind !== 'bg' && !project.clips.some((c) => c.path === m.path));
  const grid = $('mediaGrid');
  // Alleen opnieuw opbouwen als er iets veranderd is (anders flikkert het skimmen).
  const key = JSON.stringify([q, mediaSel, items.map((m) => m.id), project.clips.map((c) => [c.path, c.in, c.out]), [...thumbCache.keys()].filter((k) => thumbCache.get(k) !== 'busy')]);
  if (key === mediaKey) return;
  mediaKey = key;
  grid.innerHTML = '';
  for (const m of items) grid.appendChild(mediaTile(m));
}
function mediaTile(m) {
  const d = document.createElement('div');
  d.className = 'mitem' + (mediaSel === m.id ? ' sel' : '');
  d.draggable = true;
  d.title = `${m.name}\n${fmt(m.duration)}\nKlik + of sleep naar de tijdlijn · dubbelklik = achteraan toevoegen`;
  const th = getThumbs(m);
  const poster = thumbAt(th, m.duration * 0.25);
  d.innerHTML =
    (poster ? `<img src="${poster}" />` : '<div class="loading">⏳</div>') +
    (m.kind === 'bg' ? '<span class="badge">Achtergrond</span>' : '') +
    `<div class="meta"><span class="nm"></span><span class="d">${fmt(m.duration)}</span></div>` +
    '<div class="used"></div><div class="skim"></div>' +
    '<div class="acts"><button class="rm" title="Uit bibliotheek verwijderen">✕</button><button class="add" title="Toevoegen na de clip onder de afspeelkop">+</button></div>';
  d.querySelector('.nm').textContent = m.name;
  // oranje streepjes: welke stukken al in de tijdlijn staan
  const used = d.querySelector('.used');
  for (const c of project.clips.filter((c) => c.path === m.path)) {
    const i = document.createElement('i');
    i.style.left = (c.in / m.duration) * 100 + '%';
    i.style.width = ((c.out - c.in) / m.duration) * 100 + '%';
    used.appendChild(i);
  }
  // skimmen: met de muis over de miniatuur bladeren
  const img = d.querySelector('img');
  const skim = d.querySelector('.skim');
  d.addEventListener('mousemove', (e) => {
    const r = d.getBoundingClientRect();
    const f = clamp((e.clientX - r.left) / r.width, 0, 1);
    skim.style.left = f * 100 + '%';
    const u = thumbAt(th, f * m.duration);
    if (img && u && img.getAttribute('src') !== u) img.src = u;
  });
  d.addEventListener('mouseleave', () => { if (img && poster) img.src = poster; });
  d.addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    mediaSel = m.id;
    renderBrowser();
  });
  d.addEventListener('dblclick', () => placeMedia([m], null, true, m.kind === 'bg' ? 4 : null));
  d.querySelector('.add').onclick = () => placeMedia([m], indexAfterPlayhead(), true, m.kind === 'bg' ? 4 : null);
  d.querySelector('.rm').onclick = async () => {
    const inUse = project.clips.some((c) => c.path === m.path);
    if (inUse && !(await window.api.confirm(`"${m.name}" staat in de tijdlijn. Ook daar weghalen?`))) return;
    snapshot();
    project.media = project.media.filter((x) => x.id !== m.id);
    project.clips = project.clips.filter((c) => c.path !== m.path);
    cur = -1;
    if (selected?.type === 'clip' && !project.clips.some((c) => c.id === selected.id)) selected = null;
    render();
    seek(Math.min(t, total()));
  };
  d.addEventListener('dragstart', (e) => {
    if (e.target.closest('button')) return e.preventDefault();
    e.dataTransfer.setData('application/x-esmovie-media', m.id);
    e.dataTransfer.effectAllowed = 'copy';
    document.body.classList.add('dropping-tl');
  });
  d.addEventListener('dragend', () => document.body.classList.remove('dropping-tl'));
  return d;
}
$('mediaSearch').oninput = renderBrowser;
$('thumbSize').oninput = (e) => {
  $('mediaGrid').style.setProperty('--thumb', e.target.value + 'px');
  localStorage.setItem('esmovie.thumb', e.target.value);
};
$('thumbSize').value = localStorage.getItem('esmovie.thumb') || 150;
$('thumbSize').oninput({ target: $('thumbSize') });
$('btnAllToTl').onclick = () => {
  const todo = project.media.filter((m) => m.kind !== 'bg' && !project.clips.some((c) => c.path === m.path));
  if (todo.length) placeMedia(todo);
};

// ---------- Titels ----------
const TITLE_STYLES = [
  { name: 'Onderschrift', text: 'Jouw tekst', position: 'bottom', size: 'medium', color: '#ffffff' },
  { name: 'Grote titel', text: 'MIJN VLOG', position: 'center', size: 'large', color: '#ffffff' },
  { name: 'Kop bovenaan', text: 'Dag 1', position: 'top', size: 'medium', color: '#ffd23f' },
  { name: 'Klein onderaan', text: 'locatie · datum', position: 'bottom', size: 'small', color: '#ffffff' },
  { name: 'Knalroze', text: 'OMG!', position: 'center', size: 'large', color: '#ff4fa3' },
  { name: 'Geel midden', text: 'WACHT…', position: 'center', size: 'medium', color: '#ffd23f' },
  { name: 'Cyaan kop', text: 'Hoofdstuk 2', position: 'top', size: 'large', color: '#3fe0ff' },
  { name: 'Groen onderaan', text: 'Abonneer!', position: 'bottom', size: 'large', color: '#5cff8a' },
  { name: 'Rood alarm', text: 'FAIL', position: 'center', size: 'large', color: '#ff3b3b' },
  { name: 'Einde', text: 'Bedankt voor het kijken', position: 'center', size: 'medium', color: '#ffffff' },
];
const TITLE_PX = { small: 13, medium: 19, large: 27 };
function addTitle(st, at) {
  if (!project.clips.length) return toast('Voeg eerst een clip toe aan de tijdlijn.');
  snapshot();
  const start = clamp(at, 0, Math.max(0, total() - 1));
  const tx = { id: uid(), text: st.text, start, end: Math.min(total(), start + 3), position: st.position, size: st.size, color: st.color };
  project.texts.push(tx);
  selected = { type: 'text', id: tx.id };
  render();
  $('iText').focus();
  $('iText').select();
}
function renderTitles() {
  const g = $('titleGrid');
  g.innerHTML = '';
  for (const st of TITLE_STYLES) {
    const c = document.createElement('div');
    c.className = 'card';
    c.draggable = true;
    const align = st.position === 'top' ? 'flex-start' : st.position === 'center' ? 'center' : 'flex-end';
    c.innerHTML = `<div class="face titleface" style="align-items:${align};padding:8px 0"><span class="tt"></span></div><div class="lbl"><span></span><span>+</span></div>`;
    const tt = c.querySelector('.tt');
    tt.textContent = st.text;
    tt.style.color = st.color;
    tt.style.fontSize = TITLE_PX[st.size] + 'px';
    c.querySelector('.lbl span').textContent = st.name;
    c.onclick = () => addTitle(st, t);
    c.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData('application/x-esmovie-title', String(TITLE_STYLES.indexOf(st)));
      e.dataTransfer.effectAllowed = 'copy';
    });
    g.appendChild(c);
  }
}
renderTitles();
$('tlInner').addEventListener('dragover', (e) => {
  if ([...e.dataTransfer.types].includes('application/x-esmovie-title')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
});
$('tlInner').addEventListener('drop', (e) => {
  const k = e.dataTransfer.getData('application/x-esmovie-title');
  if (k === '') return;
  e.preventDefault();
  addTitle(TITLE_STYLES[+k], Math.max(0, timeFromEvent(e)));
});

// ---------- Achtergronden ----------
const BACKGROUNDS = [
  { name: 'Zwart', kind: 'color', colors: ['#000000'] },
  { name: 'Wit', kind: 'color', colors: ['#f4f4f4'] },
  { name: 'Koraal', kind: 'color', colors: ['#ff5a5f'] },
  { name: 'Nachtblauw', kind: 'color', colors: ['#14213d'] },
  { name: 'Zonsondergang', kind: 'gradient', type: 'linear', colors: ['#ff7e5f', '#feb47b'] },
  { name: 'Oceaan', kind: 'gradient', type: 'linear', colors: ['#0f2027', '#2c7da0'] },
  { name: 'Snoep', kind: 'gradient', type: 'linear', colors: ['#ff4fa3', '#7b5cff'] },
  { name: 'Bos', kind: 'gradient', type: 'radial', colors: ['#2f9466', '#0c2a1c'] },
  { name: 'Spotlight', kind: 'gradient', type: 'radial', colors: ['#3a3c48', '#0b0b0f'] },
  { name: 'Lava (bewegend)', kind: 'gradient', type: 'linear', moving: true, colors: ['#ff3b3b', '#ffb347', '#7a0c2e'] },
  { name: 'Aurora (bewegend)', kind: 'gradient', type: 'linear', moving: true, colors: ['#00c9a7', '#845ec2', '#0b1d3a'] },
  { name: 'Disco (bewegend)', kind: 'gradient', type: 'radial', moving: true, colors: ['#ff4fa3', '#3fe0ff', '#ffd23f', '#7b5cff'] },
];
function bgCss(b) {
  if (b.kind === 'color') return b.colors[0];
  if (b.type === 'radial') return `radial-gradient(circle, ${b.colors.join(', ')})`;
  return `linear-gradient(135deg, ${b.colors.join(', ')})`;
}
async function addBackground(spec, card) {
  card?.classList.add('busy');
  toast('Achtergrond maken…');
  const r = await window.api.makeBackground(spec, project.format);
  card?.classList.remove('busy');
  if (!r.ok) return toast('Achtergrond maken mislukt: ' + r.error);
  ensureMedia();
  snapshot();
  let m = project.media.find((x) => x.path === r.path);
  if (!m) {
    m = { id: uid(), path: r.path, url: r.url, name: spec.name || 'Achtergrond', duration: r.duration, hasAudio: false, kind: 'bg' };
    project.media.push(m);
  }
  placeMedia([m], indexAfterPlayhead(), false, 4);
  toast(`"${m.name}" toegevoegd. Tip: zet er een titel op.`);
}
function renderBackgrounds() {
  const g = $('bgGrid');
  g.innerHTML = '';
  for (const b of BACKGROUNDS) {
    const c = document.createElement('div');
    c.className = 'card';
    c.innerHTML = '<div class="face"></div><div class="lbl"><span></span><span>+</span></div>';
    c.querySelector('.face').style.background = bgCss(b);
    if (b.moving) c.querySelector('.face').classList.add('moving');
    c.querySelector('.lbl span').textContent = b.name;
    c.onclick = () => addBackground(b, c);
    g.appendChild(c);
  }
}
renderBackgrounds();
$('bgCustomAdd').onclick = () => {
  const k = $('bgKind').value;
  const colors = [$('bgColor1').value, $('bgColor2').value];
  const spec = k === 'color'
    ? { name: 'Eigen kleur', kind: 'color', colors: [colors[0]] }
    : { name: k === 'moving' ? 'Eigen verloop (bewegend)' : 'Eigen verloop', kind: 'gradient', type: k === 'radial' ? 'radial' : 'linear', moving: k === 'moving', colors };
  addBackground(spec, $('bgCustomAdd').closest('.bgcustom'));
};

// ---------- Video's slepen naar de mediabrowser ----------
$('pane-media').addEventListener('drop', async (e) => {
  if (![...(e.dataTransfer?.types || [])].includes('Files')) return;
  e.preventDefault();
  e.stopPropagation();
  dragDepth = 0;
  document.body.classList.remove('dropping');
  const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter((p) => VIDEO_EXT.test(p));
  if (!paths.length) return toast("Sleep hier video's naartoe (muziek hoort bij Audio).");
  await addVideos(paths, !project.clips.length);
});

// ---------- Tijdlijn hoger/lager slepen ----------
(() => {
  const h = document.createElement('div');
  h.className = 'tlresize';
  h.title = 'Sleep om de tijdlijn groter of kleiner te maken';
  document.querySelector('.timeline').appendChild(h);
  const set = (px) => {
    px = clamp(px, 170, window.innerHeight - 300);
    document.body.style.setProperty('--tl-h', px + 'px');
    localStorage.setItem('esmovie.tlh', px);
    layoutStage();
  };
  if (localStorage.getItem('esmovie.tlh')) set(+localStorage.getItem('esmovie.tlh'));
  h.addEventListener('mousedown', (e) => {
    e.preventDefault();
    const move = (ev) => set(window.innerHeight - ev.clientY);
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  });
})();

renderBrowser();
