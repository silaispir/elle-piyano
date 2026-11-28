import { Piano } from './audio.js';
import { decodeAudio, transcribeBuffer } from './transcribe.js';
import { BUILTIN_SONGS, parseNotes, noteName, loadCustomSongs, saveCustomSongs } from './songs.js';
import {
  RIGHT_POSES, LEFT_MODS, POSE_BY_ID, MOD_BY_ID,
  classifyRight, classifyLeft, midiFor, gestureFor, assignHands, BASE_MIDI,
} from './gestures.js';

const MP_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
const STABLE_FRAMES = 4; // a pose must be held this many frames before it plays
const SARILIRIM = '__sarilirim';

const $ = (id) => document.getElementById(id);
const video = $('video');
const cam = $('cam');
const overlay = $('overlay');
const camCtx = cam.getContext('2d');
const ovCtx = overlay.getContext('2d');
const wave = $('wave');
const waveCtx = wave.getContext('2d');
const piano = new Piano();

let handLandmarker = null;
let cameraOn = false;
let lastVideoTime = -1;
let hands = { right: null, left: null };
let rightPose = null;
let leftMod = 'none';

// ---------- Legend + keys ----------
$('rightLegend').innerHTML = RIGHT_POSES.map(
  (p) => `<li><span class="ic">${p.icon}</span><b>${noteName(BASE_MIDI + p.semis).replace(/\d$/, '')}${p.id === 'do2' ? "'" : ''}</b>${p.text}</li>`,
).join('');
$('leftLegend').innerHTML = LEFT_MODS.filter((m) => m.id !== 'none')
  .map((m) => `<li><span class="ic">${m.icon}</span>${m.text.replace(/^Sol el /, '')}</li>`)
  .join('');

const keysEl = $('keys');
keysEl.innerHTML = RIGHT_POSES.map(
  (p) => `<div class="key" data-pose="${p.id}">
      <span class="badge"></span>
      <span class="k-name">${p.id === 'do2' ? "Do'" : noteName(BASE_MIDI + p.semis).replace(/\d$/, '')}</span>
      <span class="k-ic">${p.icon}</span>
      <span class="k-txt">${p.text}</span>
    </div>`,
).join('');
const keyEls = Object.fromEntries([...keysEl.children].map((el) => [el.dataset.pose, el]));

// ---------- Songs ----------
let customSongs = loadCustomSongs();
let song = null;
let steps = [];
let stepIdx = 0;

function allSongs() {
  return [...BUILTIN_SONGS, ...customSongs];
}

function fillSongSelect(selectId) {
  const sel = $('songSelect');
  const hasSarilirim = customSongs.some((s) => /sar[ıi]l[ıi]r[ıi]m/i.test(s.name));
  sel.innerHTML = `
    <option value="">— Şarkı seç —</option>
    ${!hasSarilirim ? `<option value="${SARILIRIM}">Sarılırım Birine — notaları ekle ✎</option>` : ''}
    ${customSongs.length ? `<optgroup label="Senin şarkıların">${customSongs.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</optgroup>` : ''}
    <optgroup label="Hazır şarkılar">${BUILTIN_SONGS.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join('')}</optgroup>`;
  sel.value = selectId || '';
}

function esc(s) {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

function selectSong(id) {
  stopListening();
  song = allSongs().find((s) => s.id === id) || null;
  $('addBtn').textContent = song?.custom ? '✎ Düzenle' : '+ Şarkı ekle';
  if (!song) {
    steps = [];
    stepIdx = 0;
    renderAll();
    return;
  }
  const { notes } = parseNotes(song.notes);
  steps = notes.map((n, i) => ({
    ...n,
    g: gestureFor(n.midi),
    repeat: i > 0 && notes[i - 1].midi === n.midi,
  }));
  stepIdx = 0;
  skipUnsupported();
  renderAll();
}

function skipUnsupported() {
  while (stepIdx < steps.length && !steps[stepIdx].g) stepIdx++;
}

// ---------- Step descriptions ----------
function gestureHTML(step) {
  if (!step.g) return `<i>bu nota aralık dışında, atlanıyor</i>`;
  const p = POSE_BY_ID[step.g.pose];
  const m = MOD_BY_ID[step.g.mod];
  const left = m.id !== 'none' ? `${m.icon} ${m.text} + ` : '';
  const icon = /^\d$/.test(p.icon) ? '' : `${p.icon} `; // "3 parmak" already says the number
  return `${left}Sağ el ${icon}${p.text}`;
}

function shortGesture(step) {
  if (!step.g) return '—';
  const p = POSE_BY_ID[step.g.pose];
  const m = MOD_BY_ID[step.g.mod];
  return `${m.id !== 'none' ? `Sol ${m.icon} + ` : ''}Sağ ${p.icon}`;
}

function renderSteps() {
  $('songTitle').textContent = song ? song.name : 'Şarkı seç';
  const list = $('stepList');
  list.innerHTML = steps
    .map(
      (s, i) => `<li class="${i < stepIdx ? 'done' : i === stepIdx ? 'current' : ''}">
        <span class="n">${i + 1}</span>
        <span class="g">${s.repeat ? '✊→ ' : ''}${shortGesture(s)}</span>
        <span class="nt">${noteName(s.midi)}</span>
      </li>`,
    )
    .join('');
  list.children[stepIdx]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function renderGuide() {
  const now = $('nowText');
  const next = $('nextBox');
  for (const el of Object.values(keyEls)) {
    el.classList.remove('target');
    el.querySelector('.badge').textContent = '';
  }
  if (!song) {
    now.innerHTML = 'Aşağıdan bir şarkı seç';
    next.innerHTML = '';
  } else if (!steps.length) {
    now.innerHTML = 'Bu şarkının notaları yok — <b>✎ Düzenle</b> ile ekle';
    next.innerHTML = '';
  } else if (stepIdx >= steps.length) {
    now.innerHTML = '🎉 <b>Bravo, şarkı bitti!</b> Tekrar için ↺ Baştan';
    next.innerHTML = '';
  } else {
    const s = steps[stepIdx];
    now.innerHTML = `${s.repeat ? '<span class="rest">✊ Önce eli kapat, sonra </span>' : ''}${gestureHTML(s)} → <b>${noteName(s.midi)}</b>`;
    next.innerHTML = steps
      .slice(stepIdx + 1, stepIdx + 6)
      .map((n) => `<span class="chip">${n.repeat ? '✊→ ' : ''}${shortGesture(n)} · ${noteName(n.midi)}</span>`)
      .join('');
    if (s.g) {
      const el = keyEls[s.g.pose];
      el.classList.add('target');
      el.querySelector('.badge').textContent = MOD_BY_ID[s.g.mod].icon;
    }
  }
  const total = steps.length;
  $('progressFill').style.width = total ? `${(Math.min(stepIdx, total) / total) * 100}%` : '0';
  $('progressText').textContent = `${Math.min(stepIdx, total)} / ${total}`;
}

function renderAll() {
  renderSteps();
  renderGuide();
}

// ---------- Playing a note ----------
let flashTimer = 0;
function playNote(midi, poseId) {
  piano.play(midi);
  const big = $('bigNote');
  big.textContent = noteName(midi);
  big.classList.remove('ok', 'bad');
  big.classList.add('hit');
  setTimeout(() => big.classList.remove('hit'), 120);

  const key = keyEls[poseId];
  if (key) {
    key.classList.add('active');
    setTimeout(() => key.classList.remove('active'), 220);
  }

  if (listening || !song || stepIdx >= steps.length) return;
  const target = steps[stepIdx];
  clearTimeout(flashTimer);
  if (midi === target.midi) {
    big.classList.add('ok');
    $('subNote').textContent = 'Doğru! ✓';
    stepIdx++;
    skipUnsupported();
    renderAll();
    if (stepIdx >= steps.length) setTimeout(() => (big.textContent = '🎉'), 400);
  } else {
    big.classList.add('bad');
    $('subNote').textContent = `Bu ${noteName(midi)} — beklenen ${noteName(target.midi)}`;
  }
  flashTimer = setTimeout(() => big.classList.remove('ok', 'bad'), 700);
}

// ---------- Gesture → note trigger ----------
let candKey = null;
let candFrames = 0;
let lastKey = 'rest';

function handlePose(poseId, modId) {
  if (poseId === null) {
    candFrames = 0; // unclear pose, wait
    return;
  }
  const key = poseId === 'rest' ? 'rest' : `${poseId}|${modId}`;
  if (key === candKey) candFrames++;
  else {
    candKey = key;
    candFrames = 1;
  }
  if (candFrames !== STABLE_FRAMES) return;
  if (key === 'rest') {
    lastKey = 'rest';
  } else if (key !== lastKey) {
    lastKey = key;
    playNote(midiFor(poseId, modId), poseId);
  }
}

function describeLive() {
  if (!cameraOn) return;
  const r = rightPose && rightPose !== 'rest' ? `${POSE_BY_ID[rightPose].icon} ${noteName(midiFor(rightPose, leftMod))}` : rightPose === 'rest' ? '✊' : '…';
  const l = leftMod !== 'none' ? MOD_BY_ID[leftMod].icon : '—';
  if (!$('bigNote').classList.contains('ok') && !$('bigNote').classList.contains('bad')) {
    $('subNote').textContent = `Sağ el: ${hands.right ? r : 'görünmüyor'} · Sol el: ${l}`;
  }
}

// ---------- Camera + hand tracking ----------
async function loadHandLandmarker() {
  const { FilesetResolver, HandLandmarker } = await import(`${MP_URL}/vision_bundle.mjs`);
  const fileset = await FilesetResolver.forVisionTasks(`${MP_URL}/wasm`);
  const opts = (delegate) => ({
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: 'VIDEO',
    numHands: 2,
    minHandDetectionConfidence: 0.5,
    minHandPresenceConfidence: 0.5,
    minTrackingConfidence: 0.5,
  });
  try {
    return await HandLandmarker.createFromOptions(fileset, opts('GPU'));
  } catch {
    return await HandLandmarker.createFromOptions(fileset, opts('CPU'));
  }
}

async function startCamera() {
  const btn = $('startBtn');
  btn.disabled = true;
  $('status').textContent = 'Kamera açılıyor…';
  try {
    piano.ensure(); // unlock audio on this click
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
    $('status').textContent = 'El takip modeli yükleniyor…';
    handLandmarker = await loadHandLandmarker();
    cameraOn = true;
    $('intro').classList.add('hidden');
  } catch (err) {
    console.error(err);
    $('status').textContent = `Kamera açılamadı: ${err.message || err.name} — klavye ile deneyebilirsin.`;
    btn.disabled = false;
  }
}

function fitCanvas(c) {
  const r = c.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio, 2);
  const w = Math.round(r.width * dpr);
  const h = Math.round(r.height * dpr);
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
}

const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [17, 18], [18, 19], [19, 20], [0, 17],
];

function drawCamera() {
  fitCanvas(cam);
  fitCanvas(overlay);
  const W = cam.width;
  const H = cam.height;
  ovCtx.clearRect(0, 0, W, H);
  if (!cameraOn || !video.videoWidth) {
    const g = camCtx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#0b1416');
    g.addColorStop(1, '#030506');
    camCtx.fillStyle = g;
    camCtx.fillRect(0, 0, W, H);
    return;
  }
  const s = Math.max(W / video.videoWidth, H / video.videoHeight);
  const dw = video.videoWidth * s;
  const dh = video.videoHeight * s;
  const ox = (W - dw) / 2;
  const oy = (H - dh) / 2;
  camCtx.save();
  camCtx.translate(W, 0);
  camCtx.scale(-1, 1);
  camCtx.drawImage(video, ox, oy, dw, dh);
  camCtx.restore();

  const P = (p) => [ox + (1 - p.x) * dw, oy + p.y * dh];
  const r = Math.max(3, W / 320);
  for (const [which, lm] of [['right', hands.right], ['left', hands.left]]) {
    if (!lm) continue;
    const color = which === 'right' ? '#3ff2c9' : '#ffd166';
    ovCtx.strokeStyle = 'rgba(255,255,255,0.45)';
    ovCtx.lineWidth = Math.max(1, r * 0.4);
    ovCtx.beginPath();
    for (const [a, b] of BONES) {
      const [x0, y0] = P(lm[a]);
      const [x1, y1] = P(lm[b]);
      ovCtx.moveTo(x0, y0);
      ovCtx.lineTo(x1, y1);
    }
    ovCtx.stroke();
    ovCtx.fillStyle = '#fff';
    for (const p of lm) {
      const [x, y] = P(p);
      ovCtx.beginPath();
      ovCtx.arc(x, y, r, 0, Math.PI * 2);
      ovCtx.fill();
    }
    // label above the wrist
    const [wx, wy] = P(lm[0]);
    const label =
      which === 'right'
        ? rightPose && rightPose !== 'rest' ? `SAĞ · ${POSE_BY_ID[rightPose].icon} ${noteName(midiFor(rightPose, leftMod))}` : 'SAĞ · ✊'
        : `SOL · ${leftMod !== 'none' ? MOD_BY_ID[leftMod].text.replace(/^Sol el /, '') : 'normal'}`;
    ovCtx.font = `700 ${Math.round(r * 4.5)}px system-ui, sans-serif`;
    ovCtx.textAlign = 'center';
    ovCtx.fillStyle = color;
    ovCtx.shadowColor = 'rgba(0,0,0,0.8)';
    ovCtx.shadowBlur = 6;
    ovCtx.fillText(label, wx, wy + r * 8);
    ovCtx.shadowBlur = 0;
  }
}

function drawWave() {
  fitCanvas(wave);
  const W = wave.width;
  const H = wave.height;
  waveCtx.clearRect(0, 0, W, H);
  waveCtx.strokeStyle = 'rgba(63, 242, 201, 0.85)';
  waveCtx.lineWidth = 2;
  waveCtx.beginPath();
  if (piano.analyser) {
    const data = new Float32Array(piano.analyser.fftSize);
    piano.analyser.getFloatTimeDomainData(data);
    for (let i = 0; i < W; i++) {
      const v = data[Math.floor((i / W) * data.length)];
      const y = H / 2 - v * H * 1.6;
      i ? waveCtx.lineTo(i, y) : waveCtx.moveTo(i, y);
    }
  } else {
    waveCtx.moveTo(0, H / 2);
    waveCtx.lineTo(W, H / 2);
  }
  waveCtx.stroke();
}

function loop(now) {
  if (cameraOn && handLandmarker && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    const res = handLandmarker.detectForVideo(video, now);
    hands = assignHands(res.landmarks || [], res.handedness || res.handednesses, $('swapHands').checked);
    leftMod = hands.left ? classifyLeft(hands.left) : 'none';
    rightPose = hands.right ? classifyRight(hands.right) : 'rest';
    handlePose(rightPose, leftMod);
    describeLive();
  }
  drawCamera();
  drawWave();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- Keyboard fallback ----------
const KEY_POSE = { a: 'do', s: 're', d: 'mi', f: 'fa', g: 'sol', h: 'la', j: 'si', k: 'do2' };
const held = new Set();
window.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, dialog')) return;
  const k = e.key.toLowerCase();
  if (k === 'z' || k === 'x') {
    held.add(k);
    return;
  }
  const pose = KEY_POSE[k];
  if (!pose || e.repeat) return;
  const oct = held.has('x') ? 1 : held.has('z') ? -1 : 0;
  const midi = BASE_MIDI + POSE_BY_ID[pose].semis + oct * 12 + (e.shiftKey ? 1 : 0);
  playNote(midi, pose);
});
window.addEventListener('keyup', (e) => held.delete(e.key.toLowerCase()));

// ---------- Listen (autoplay the melody) ----------
let listening = false;
let listenTimers = [];
function stopListening() {
  listenTimers.forEach(clearTimeout);
  listenTimers = [];
  listening = false;
  $('listenBtn').textContent = '▶ Dinle';
}
function listen() {
  if (listening) return stopListening();
  if (!steps.length) return;
  listening = true;
  $('listenBtn').textContent = '■ Durdur';
  const beat = 60 / (song.tempo || 100);
  let t = 0;
  steps.forEach((s) => {
    listenTimers.push(setTimeout(() => playNote(s.midi, s.g?.pose), t * 1000));
    t += s.dur * beat;
  });
  listenTimers.push(setTimeout(stopListening, t * 1000 + 300));
}

// ---------- Song editor ----------
const editor = $('editor');
let extractedTempo = null;

// Melody extraction from an audio file or the microphone
let micRecorder = null;
async function runTranscription(arrayBuffer) {
  const info = $('extractInfo');
  try {
    info.textContent = 'Ses çözülüyor…';
    const buffer = await decodeAudio(arrayBuffer);
    const start = Math.max(0, +$('rangeStart').value || 0);
    const end = Math.max(start + 1, +$('rangeEnd').value || start + 45);
    const res = await transcribeBuffer(buffer, {
      start,
      end,
      onProgress: (p) => (info.textContent = `Melodi analiz ediliyor… %${Math.round(p * 100)}`),
    });
    if (!res.count) {
      info.textContent = 'Bu aralıkta net bir melodi bulunamadı. Başka bir bölüm dene.';
      return;
    }
    $('songNotes').value = res.text;
    extractedTempo = res.tempo;
    updateParseInfo();
    info.textContent = `✓ ${res.count} nota bulundu (≈${res.tempo} vuruş/dk). ▶ Dinle ile kontrol et, yanlışları aşağıda düzelt.`;
  } catch (err) {
    console.error(err);
    info.textContent = 'Ses dosyası okunamadı. mp3, m4a, wav gibi bir dosya dene.';
  }
}
$('audioFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (!$('songName').value.trim()) $('songName').value = file.name.replace(/\.[^.]+$/, '');
  $('extractInfo').textContent = 'Dosya okunuyor…';
  await runTranscription(await file.arrayBuffer());
});
$('micBtn').addEventListener('click', async () => {
  const info = $('extractInfo');
  if (micRecorder) {
    micRecorder.stop();
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    const chunks = [];
    micRecorder = new MediaRecorder(stream);
    micRecorder.ondataavailable = (ev) => chunks.push(ev.data);
    const timer = setTimeout(() => micRecorder?.stop(), 60000);
    micRecorder.onstop = async () => {
      clearTimeout(timer);
      stream.getTracks().forEach((t) => t.stop());
      micRecorder = null;
      $('micBtn').textContent = '🎤 Mikrofonla dinle';
      $('rangeStart').value = 0;
      $('rangeEnd').value = 60;
      await runTranscription(await new Blob(chunks).arrayBuffer());
    };
    micRecorder.start();
    $('micBtn').textContent = '■ Bitir ve analiz et';
    info.textContent = '🎤 Dinliyorum… şarkıyı hoparlörden çal (en fazla 60 sn).';
  } catch (err) {
    info.textContent = 'Mikrofon açılamadı: ' + (err.message || err.name);
  }
});
function openEditor(prefillName) {
  const editing = song?.custom ? song : null;
  $('songName').value = editing ? editing.name : prefillName || '';
  $('songNotes').value = editing ? editing.notes : '';
  $('extractInfo').textContent = '';
  extractedTempo = editing ? editing.tempo : null;
  $('deleteSong').hidden = !editing;
  editor.dataset.editId = editing ? editing.id : '';
  updateParseInfo();
  editor.showModal();
}
function updateParseInfo() {
  const { notes, errors } = parseNotes($('songNotes').value);
  const outOfRange = notes.filter((n) => !gestureFor(n.midi)).length;
  $('parseInfo').textContent =
    `${notes.length} nota okundu` +
    (errors.length ? ` · anlaşılmayan: ${errors.slice(0, 5).join(', ')}` : '') +
    (outOfRange ? ` · ${outOfRange} nota aralık dışında (Do3–Do6 arası desteklenir)` : '');
}
$('songNotes').addEventListener('input', updateParseInfo);
editor.addEventListener('close', () => {
  const action = editor.returnValue;
  const editId = editor.dataset.editId;
  if (action === 'save') {
    const name = $('songName').value.trim() || 'Şarkım';
    const notes = $('songNotes').value.trim();
    if (editId) {
      Object.assign(customSongs.find((s) => s.id === editId), { name, notes, tempo: extractedTempo || 100 });
    } else {
      customSongs.push({ id: `c_${Date.now()}`, name, notes, tempo: extractedTempo || 100, custom: true });
    }
    saveCustomSongs(customSongs);
    const id = editId || customSongs[customSongs.length - 1].id;
    fillSongSelect(id);
    selectSong(id);
  } else if (action === 'delete' && editId) {
    customSongs = customSongs.filter((s) => s.id !== editId);
    saveCustomSongs(customSongs);
    fillSongSelect('');
    selectSong('');
  } else {
    $('songSelect').value = song ? song.id : '';
  }
});

// ---------- Wiring ----------
$('songSelect').addEventListener('change', (e) => {
  e.target.blur(); // keep keyboard shortcuts working
  if (e.target.value === SARILIRIM) {
    song = null;
    openEditor('Sarılırım Birine');
    return;
  }
  selectSong(e.target.value);
});
$('restartBtn').addEventListener('click', () => {
  stopListening();
  stepIdx = 0;
  skipUnsupported();
  lastKey = 'rest';
  renderAll();
});
$('listenBtn').addEventListener('click', () => {
  piano.ensure();
  listen();
});
$('addBtn').addEventListener('click', () => openEditor(''));
$('startBtn').addEventListener('click', startCamera);
$('keyboardBtn').addEventListener('click', () => {
  piano.ensure();
  $('intro').classList.add('hidden');
  $('subNote').textContent = 'Klavye: A S D F G H J K';
});

fillSongSelect('');
renderAll();
