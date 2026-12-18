// Esmovie - voice-over maken met ElevenLabs (tekst -> spraak -> op de tijdlijn)
// Gebruikt globals uit app.js: $, t, project, sfxLib, loadSfxLibrary, addSfx, previewSound, toast, playing, pause
(() => {
  const vo = { loaded: false, voices: [], models: [], busy: false };
  const LS = 'esmovie.voice.'; // laatst gebruikte keuzes
  const remember = (k, v) => localStorage.setItem(LS + k, v);
  const recall = (k, d) => localStorage.getItem(LS + k) ?? d;
  const status = (m) => { $('voStatus').textContent = m || ''; };

  async function open() {
    $('voiceModal').classList.remove('hidden');
    status('');
    if (playing) pause();
    const s = await window.api.voiceKeyStatus();
    showKeyForm(!s.hasKey);
    if (s.hasKey) {
      $('voKeyInfo').innerHTML = `ElevenLabs-sleutel: <b>${escapeHtml(s.masked)}</b> · <a href="#" id="voKeyChange">wijzigen</a> · <a href="#" id="voKeyRemove">verwijderen</a>`;
      $('voKeyChange').onclick = (e) => { e.preventDefault(); showKeyForm(true); $('voKey').focus(); };
      $('voKeyRemove').onclick = async (e) => {
        e.preventDefault();
        if (!(await window.api.confirm('ElevenLabs-sleutel van deze computer verwijderen?'))) return;
        await window.api.voiceKeyClear();
        vo.loaded = false;
        open();
      };
      if (!vo.loaded) await loadOptions();
      $('voText').focus();
    } else {
      $('voKey').focus();
    }
  }
  function close() {
    if (vo.busy) return;
    $('voiceModal').classList.add('hidden');
  }
  function showKeyForm(show) {
    $('voKeyBox').classList.toggle('hidden', !show);
    $('voMain').classList.toggle('hidden', show);
    $('voGo').classList.toggle('hidden', show);
  }

  async function loadOptions() {
    status('Stemmen ophalen bij ElevenLabs…');
    const r = await window.api.voiceOptions();
    if (!r.ok) return status(r.error);
    vo.voices = r.voices;
    vo.models = r.models;
    vo.loaded = true;
    const vs = $('voVoice');
    vs.innerHTML = '';
    let group = null;
    for (const v of vo.voices) {
      if (!group || group.label !== v.category) {
        group = document.createElement('optgroup');
        group.label = v.category;
        vs.appendChild(group);
      }
      const o = document.createElement('option');
      o.value = v.id;
      o.textContent = v.name;
      group.appendChild(o);
    }
    const lastVoice = recall('voice', '');
    if (vo.voices.some((v) => v.id === lastVoice)) vs.value = lastVoice;
    const ms = $('voModel');
    ms.innerHTML = '';
    for (const m of vo.models) {
      const o = document.createElement('option');
      o.value = m.id;
      o.textContent = m.name + (m.nl === false ? ' (geen Nederlands)' : '');
      ms.appendChild(o);
    }
    const lastModel = recall('model', 'eleven_multilingual_v2');
    ms.value = vo.models.some((m) => m.id === lastModel) ? lastModel : vo.models[0]?.id || '';
    $('voSpeed').value = recall('speed', '1');
    $('voStab').value = recall('stability', '0.5');
    showVoiceDesc();
    showSliders();
    const a = r.account;
    status(a && a.limit ? `Tegoed deze maand: ${(a.limit - a.used).toLocaleString('nl-NL')} van ${a.limit.toLocaleString('nl-NL')} tekens over.` : '');
    if (!vo.voices.length) status('Geen stemmen gevonden in je ElevenLabs-account.');
  }

  function showVoiceDesc() {
    const v = vo.voices.find((x) => x.id === $('voVoice').value);
    $('voVoiceDesc').textContent = v?.desc || '';
    $('voVoicePv').disabled = !v?.preview;
  }
  function showSliders() {
    $('voSpeedTxt').textContent = Number($('voSpeed').value).toFixed(2) + '×';
    const s = Number($('voStab').value);
    $('voStabTxt').textContent = s < 0.35 ? 'expressief' : s > 0.7 ? 'rustig' : 'normaal';
  }
  function showCount() {
    const n = $('voText').value.length;
    $('voCount').textContent = n ? `${n} tekens` : '';
  }

  async function saveKey() {
    const key = $('voKey').value.trim();
    if (!key) return status('Plak eerst je API-sleutel.');
    status('Sleutel controleren…');
    $('voKeySave').disabled = true;
    const r = await window.api.voiceKeySave(key);
    $('voKeySave').disabled = false;
    if (!r.ok) return status(r.error);
    $('voKey').value = '';
    vo.loaded = false;
    toast('ElevenLabs-sleutel opgeslagen.');
    open();
  }

  async function generate() {
    if (vo.busy) return;
    const text = $('voText').value.trim();
    if (!text) return status('Typ eerst de tekst die ingesproken moet worden.');
    const voice = vo.voices.find((v) => v.id === $('voVoice').value);
    if (!voice) return status('Kies een stem.');
    const place = $('voPlace').checked;
    const at = t; // afspeelkop op het moment van klikken
    vo.busy = true;
    $('voGo').disabled = true;
    status(`"${voice.name}" spreekt de tekst in…`);
    remember('voice', voice.id);
    remember('model', $('voModel').value);
    remember('speed', $('voSpeed').value);
    remember('stability', $('voStab').value);
    const r = await window.api.voiceGenerate({
      text,
      voiceId: voice.id,
      voiceName: voice.name,
      modelId: $('voModel').value,
      speed: Number($('voSpeed').value),
      stability: Number($('voStab').value),
    });
    vo.busy = false;
    $('voGo').disabled = false;
    if (!r.ok) return status(r.error);
    await loadSfxLibrary(r.library);
    const item = sfxLib.find((e) => e.libId === r.libId);
    if (!item) return status('De voice-over is gemaakt maar kon niet worden geladen.');
    if (place && project.clips.length) {
      addSfx(item, at); // speelt hem ook meteen af
      status(`Klaar! "${item.name}" (${item.duration.toFixed(1)}s) staat op ${fmt(at)} in het effecten-spoor.`);
      toast('Voice-over op de tijdlijn gezet.');
      $('voiceModal').classList.add('hidden');
    } else {
      previewSound(item.libId, item.url, 1);
      status(`Klaar! "${item.name}" staat bij Geluidseffecten → Voice-overs.` + (project.clips.length ? '' : ' Voeg een clip toe om hem op de tijdlijn te zetten.'));
    }
    $('sfxCat').value = 'Voice-overs';
    $('sfxSearch').value = '';
    renderSfxLibrary();
  }

  $('btnVoice').onclick = open;
  $('voClose').onclick = close;
  $('voGo').onclick = generate;
  $('voKeySave').onclick = saveKey;
  $('voKeyLink').onclick = () => window.api.openElevenLabsKeys();
  $('voFolder').onclick = () => window.api.voiceOpenFolder();
  $('voVoice').onchange = showVoiceDesc;
  $('voVoicePv').onclick = () => {
    const v = vo.voices.find((x) => x.id === $('voVoice').value);
    if (v?.preview) previewSound('voice-pv', v.preview, 1);
  };
  $('voSpeed').oninput = showSliders;
  $('voStab').oninput = showSliders;
  $('voText').oninput = showCount;
  $('voKey').addEventListener('keydown', (e) => { if (e.key === 'Enter') saveKey(); });
  $('voiceModal').addEventListener('keydown', (e) => {
    e.stopPropagation(); // geen editor-sneltoetsen (spatie, S, Delete) terwijl je typt
    if (e.key === 'Escape') close();
    if (e.key === 'Enter' && e.ctrlKey && !$('voMain').classList.contains('hidden')) generate();
  });
  // Sneltoets V opent het venster
  window.addEventListener('keydown', (e) => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName) && document.activeElement.type !== 'range';
    if (typing || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === 'v' || e.key === 'V') { e.preventDefault(); open(); }
  });
})();
