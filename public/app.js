import { clipFeatures, fillPose, frameFeatures, SignSegmenter, top } from './bisindo.js';
import { blend, isRaised, Network, StaticHold, staticFeatures } from './static.js';
import { createTracker, loadModel } from './tracker.js';
import { initAudio, chime, measureOutput, speak, pickVoice } from './sound.js';

const COMMIT = 0.5; // keyakinan minimal agar kata dibunyikan
const $ = (id) => document.getElementById(id);
const video = $('video'), canvas = $('canvas'), g2d = canvas.getContext('2d');
const BONES = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],
  [13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
// Kunci adalah nama slot model: 'Left' berisi tangan kanan peraga (hijau), 'Right' tangan kiri (kuning).
const COLORS = { Left: '#7ff0c0', Right: '#ffc46b' };
const HINTS = {
  Kata: 'Bahu harus terlihat. Lakukan satu isyarat, lalu turunkan tangan.',
  Huruf: 'Tahan bentuk huruf sampai garis penuh.',
  Angka: 'Tahan bentuk angka sampai garis penuh. Angka 1–9 cukup satu tangan.',
};
const FIRST = { Kata: 'halo', Huruf: 'A', Angka: '1' };
const DIGITS = ['Nol', 'Satu', 'Dua', 'Tiga', 'Empat', 'Lima', 'Enam', 'Tujuh', 'Delapan', 'Sembilan'];
const HOW = [
  'Dua tangan, seperti pada gambar.',
  'Telunjuk lurus, jari lain dilipat.',
  'Telunjuk dan jari tengah lurus, jari lain dilipat.',
  'Jempol, telunjuk, dan jari tengah terbuka. Manis dan kelingking dilipat. Tanpa jempol, telunjuk-tengah-manis terbaca 6.',
  'Empat jari lurus, jempol dilipat ke telapak.',
  'Kelima jari terbuka.',
  'Jempol menyentuh kelingking, tiga jari lain lurus.',
  'Jempol menyentuh jari manis, tiga jari lain lurus.',
  'Jempol menyentuh jari tengah, tiga jari lain lurus.',
  'Jempol menyentuh telunjuk, tiga jari lain lurus.',
];
const HOW_LETTER = {
  R: ' Jempol dan telunjuk disilangkan, tiga jari lain dilipat.',
  Z: ' Lengan bawah tegak di samping badan, telapak ditekuk ke luar.',
};
const capital = (s) => s[0].toUpperCase() + s.slice(1);
const store = {
  get() { try { return JSON.parse(localStorage.getItem('bisindo-texts')) || {}; } catch { return {}; } },
  set(v) { localStorage.setItem('bisindo-texts', JSON.stringify(v)); },
};

const texts = store.get();
const done = new Set(), rows = {}, models = {};
const signs = {}; // id -> { kind: 'Kata'|'Huruf'|'Angka', slots, aspect, fps, frames }
let mode = 'Kata', transcript = [], track, stream, running = false;
let segmenter, holder, demo = null;

const status = (t) => { $('status').textContent = t; };
const textOf = (id) => texts[id] ?? DIGITS[id] ?? capital(id);
const inMode = () => Object.keys(rows).filter((id) => signs[id].kind === mode);
function check(id, text, state) { const el = $('ck-' + id); el.textContent = text; el.className = state || ''; }
function score() {
  const ids = inMode();
  $('score').textContent = `(${ids.filter((id) => done.has(id)).length} dari ${ids.length} sudah dicoba)`;
}
function highlight(id) { for (const k in rows) rows[k].classList.toggle('active', k === id); }

/** Huruf berurutan dirangkai menjadi satu kata, angka berurutan menjadi satu bilangan. */
function groups() {
  const out = [];
  for (const id of transcript) {
    const last = out.at(-1), { kind } = signs[id];
    if (last && kind !== 'Kata' && last.kind === kind) last.ids.push(id);
    else out.push({ kind, ids: [id] });
  }
  return out;
}
function showTranscript() {
  $('transcript').textContent = groups().map(({ kind, ids }) => (kind === 'Kata' ? textOf(ids[0]) : ids.join(''))).join(' ');
}

// ---------- Daftar isyarat dan peraga ----------
async function loadSigns() {
  const get = (f) => fetch(`/signs/${f}.json`).then((r) => r.json());
  const [words, letters, numbers] = await Promise.all([get('words'), get('letters'), get('numbers')]);
  for (const [kind, file] of [['Kata', words], ['Huruf', letters], ['Angka', numbers]]) {
    for (const [id, s] of Object.entries(file.signs)) signs[id] = { ...s, kind, slots: file.slots };
  }
  const ids = Object.keys(signs).sort((a, b) => a.localeCompare(b, 'id', { numeric: true }));
  $('signs').replaceChildren(...ids.map((id) => {
    const li = document.createElement('li');
    li.innerHTML = '<div><input maxlength="80"><small></small></div><button>Contoh</button><button>Dengar</button>';
    const input = li.querySelector('input'), [example, listen] = li.querySelectorAll('button');
    li.querySelector('small').textContent = `${signs[id].kind}: ${id}`;
    input.value = textOf(id);
    input.setAttribute('aria-label', 'Ucapan untuk ' + id);
    input.oninput = () => { texts[id] = input.value; store.set(texts); };
    example.onclick = () => showDemo(id);
    listen.onclick = async () => { await initAudio(); play(id); };
    rows[id] = li;
    return li;
  }));
  setMode(mode);
}
function setMode(next) {
  mode = next;
  document.querySelectorAll('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode));
  $('hint').textContent = HINTS[mode];
  $('ck-pose').hidden = mode !== 'Kata';
  segmenter = new SignSegmenter();
  holder = new StaticHold();
  $('spoken').textContent = 'Belum ada isyarat';
  $('guess').textContent = ''; $('progress').style.width = 0;
  $('search').value = '';
  filterList(); highlight(null); score();
  showDemo(FIRST[mode]);
}
function filterList() {
  const q = $('search').value.trim().toLowerCase();
  for (const id in rows) {
    rows[id].hidden = signs[id].kind !== mode || !(id.toLowerCase().includes(q) || textOf(id).toLowerCase().includes(q));
  }
}
$('search').oninput = filterList;

function showDemo(id) {
  const s = signs[id];
  const { frames } = s;
  // Dibingkai pada paruh tengah: di awal dan akhir, tangan sedang naik atau turun.
  const n = frames.length, middle = frames.slice(Math.floor(n / 4), Math.ceil(n * 3 / 4)).flat().filter(Boolean);
  const pts = (middle.length ? middle : frames.flat().filter(Boolean)).flat().concat(s.arm ?? []);
  const xs = pts.map((p) => p[0] * s.aspect), ys = pts.map((p) => p[1]);
  const box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  demo = { frames, arm: s.arm, slots: s.slots, aspect: s.aspect, fps: s.fps, box, start: performance.now(), drawn: -1 };
  $('demoName').textContent = (s.kind === 'Angka' ? `${id}: ${HOW[id]}` : s.kind === 'Huruf' ? `Huruf ${id}.${HOW_LETTER[id] ?? ''}` : `${capital(id)}.`)
    + ' Peraga seperti cermin; hijau tangan kanan, kuning tangan kiri.';
}
function drawDemo(now) {
  requestAnimationFrame(drawDemo);
  if (!demo) return;
  const rest = Math.round(demo.fps * 0.6);
  const i = Math.min(demo.frames.length - 1, Math.floor((now - demo.start) / 1000 * demo.fps) % (demo.frames.length + rest));
  if (i === demo.drawn || i < 0) return;
  demo.drawn = i;
  const c = $('demo'), g = c.getContext('2d'), [x0, x1, y0, y1] = demo.box;
  const fit = (pad) => Math.min((c.width - pad * 2) / (x1 - x0), (c.height - pad * 2) / (y1 - y0));
  // Garis jari makin tebal bila tangan makin besar, jadi tepinya ikut dilebarkan agar tidak terpotong.
  const palms = demo.frames[i].filter(Boolean).map((h) => Math.hypot((h[9][0] - h[0][0]) * demo.aspect, h[9][1] - h[0][1]));
  const k = demo.frames.length > 1 ? fit(22) : fit(Math.max(22, 6 + (demo.arm ? 0.35 : 0.18) * fit(22) * Math.max(...palms)));
  g.clearRect(0, 0, c.width, c.height);
  demo.frames[i].forEach((hand, slot) => {
    if (!hand) return;
    const place = ([x, y]) => [c.width / 2 - (x * demo.aspect - (x0 + x1) / 2) * k, c.height / 2 + (y - (y0 + y1) / 2) * k];
    const p = hand.map(place), palm = Math.hypot(p[9][0] - p[0][0], p[9][1] - p[0][1]);
    if (demo.arm) { // Bahu dan siku, untuk isyarat yang dibentuk oleh lengan.
      g.strokeStyle = COLORS[demo.slots[slot]]; g.lineWidth = palm * 0.6; g.lineCap = g.lineJoin = 'round';
      g.beginPath(); [...demo.arm.map(place), p[0]].forEach((q, n) => (n ? g.lineTo(...q) : g.moveTo(...q))); g.stroke();
    }
    drawSolidHand(g, p, hand, palm, COLORS[demo.slots[slot]]);
  });
}
/** Tangan berisi: bagian yang lebih dekat ke kamera digambar terakhir, supaya jari yang menutupi terlihat. */
function drawSolidHand(g, p, raw, palm, color) {
  g.lineCap = g.lineJoin = 'round';
  const w = palm * 0.27, depth = (ids) => ids.reduce((s, i) => s + raw[i][2], 0) / ids.length;
  const parts = [{ ids: [0, 1, 5, 9, 13, 17], fill: true }];
  for (const b of [1, 5, 9, 13, 17]) for (let i = b; i < b + 3; i++) parts.push({ ids: [i, i + 1] });
  parts.sort((a, b) => depth(b.ids) - depth(a.ids));
  for (const { ids, fill } of parts) {
    for (const [style, extra] of [['#17231d', w * 0.3], [color, 0]]) {
      g.strokeStyle = g.fillStyle = style; g.lineWidth = w + extra;
      g.beginPath();
      ids.forEach((i, n) => (n ? g.lineTo(...p[i]) : g.moveTo(...p[i])));
      if (fill) { g.closePath(); g.fill(); }
      g.stroke();
    }
  }
}
function drawHand(g, p, color, width) {
  g.strokeStyle = color; g.fillStyle = '#fff'; g.lineWidth = width; g.lineCap = 'round';
  g.beginPath();
  for (const [a, b] of BONES) { g.moveTo(...p[a]); g.lineTo(...p[b]); }
  g.stroke();
  for (const q of p) { g.beginPath(); g.arc(...q, width * 0.9, 0, 7); g.fill(); }
}

// ---------- Suara ----------
function play(id) {
  const volume = Number($('volume').value);
  $('spoken').textContent = textOf(id);
  if ($('useChime').checked) chime(Object.keys(rows).indexOf(id), volume);
  if ($('useVoice').checked) setTimeout(() => speak(textOf(id), volume), $('useChime').checked ? 300 : 0);
}
function commit(id) {
  done.add(id); rows[id].classList.add('done'); score(); highlight(id);
  transcript.push(id); showTranscript();
  play(id);
}

// ---------- Pengenalan ----------
const percent = (g) => `${g.label} ${Math.round(g.p * 100)}%`;

async function classifyClip(frames, aspect) {
  const filled = fillPose(frames), x = filled && clipFeatures(filled, aspect);
  return x && top(await models.words.predict(x), models.words.labels);
}
async function onWordFrame(frame, aspect) {
  const { state, clip, cut } = segmenter.push(frame);
  $('progress').style.width = state === 'signing' ? '100%' : 0;
  if (clip) {
    const g = await classifyClip(clip, aspect);
    if (!running || mode !== 'Kata') return;
    // Potongan yang kepanjangan sering bukan satu kata utuh, jadi harus lebih yakin.
    if (!g) $('guess').textContent = 'Bahu tidak terlihat. Mundur sedikit lalu ulangi.';
    else if (g[0].p >= (cut ? 0.8 : COMMIT)) { $('guess').textContent = percent(g[0]); commit(g[0].label); }
    else { $('spoken').textContent = 'Kurang yakin'; $('guess').textContent = 'Mungkin ' + g.map(percent).join(', '); }
  } else if (state === 'waiting') {
    $('guess').textContent = 'Turunkan tangan untuk isyarat berikutnya.';
  } else if (state === 'signing') {
    $('guess').textContent = 'Membaca isyarat…';
  }
}
async function guessStatic(frame, aspect) {
  const x = staticFeatures(frame, aspect);
  if (mode === 'Angka') return top(models.numbers.predict(x), models.numbers.labels, 1)[0];
  const { labels } = models.letters, second = await models.letters2.predict(frameFeatures(frame, aspect));
  return top(blend(models.letters.predict(x), labels, second, models.letters2.labels), labels, 1)[0];
}
async function onStaticFrame(frame, aspect) {
  const asked = mode;
  const guess = isRaised(frame, aspect) ? await guessStatic(frame, aspect) : null;
  if (!running || mode !== asked) return;
  const held = holder.update(guess, frame, aspect);
  $('progress').style.width = held.progress * 100 + '%';
  if (held.label) $('guess').textContent = percent(held);
  if (held.fire) commit(held.fire);
}

function drawCamera(frame) {
  const w = canvas.width, h = canvas.height;
  g2d.clearRect(0, 0, w, h);
  for (const { side, landmarks } of frame.hands) drawHand(g2d, landmarks.map((q) => [q.x * w, q.y * h]), COLORS[side], w / 200);
  if (frame.hands.length) check('hand', `Tangan: ${frame.hands.length} terdeteksi`, 'ok');
  else check('hand', 'Tangan: tidak terlihat');
  if (frame.pose) check('pose', 'Bahu: terlihat', 'ok');
  else check('pose', 'Bahu: tidak terlihat, mundur sedikit', 'bad');
}

async function loop() {
  let lastTime = -1;
  while (running) {
    try {
      if (video.readyState >= 2 && video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        const frame = track(video, performance.now());
        drawCamera(frame);
        await (mode === 'Kata' ? onWordFrame : onStaticFrame)(frame, canvas.width / canvas.height);
      }
    } catch (e) {
      console.error(e);
      stop(); status('Pelacak berhenti: ' + e.message + '. Muat ulang halaman.');
      return;
    }
    await new Promise((r) => setTimeout(r, 8));
  }
}

const CAMERA_ERRORS = {
  NotAllowedError: 'Izin kamera ditolak. Izinkan lewat ikon kamera di bilah alamat, dan cek Settings > Privacy & security > Camera di Windows.',
  NotFoundError: 'Kamera tidak ditemukan.',
  NotReadableError: 'Kamera sedang dipakai aplikasi lain, misalnya Zoom atau Teams. Tutup dulu, lalu coba lagi.',
};

async function start() {
  $('start').disabled = true;
  try {
    await initAudio();
    status('Meminta izin kamera…');
    stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { width: { ideal: 960 }, height: { ideal: 720 }, facingMode: 'user' } });
    video.srcObject = stream;
    await video.play();
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    check('camera', `Kamera: aktif, ${video.videoWidth}×${video.videoHeight}`, 'ok');
    status('Memuat model BISINDO…');
    await signsReady;
    models.words ??= await loadModel('words');
    models.letters2 ??= await loadModel('letters');
    if (!models.numbers) {
      const nets = await fetch('/models/static.json').then((r) => r.json());
      models.letters = new Network(nets.letters); models.numbers = new Network(nets.numbers);
    }
    track ??= await createTracker();
    segmenter = new SignSegmenter();
    holder = new StaticHold();
    running = true;
    $('start').hidden = true; $('stop').disabled = false;
    status('Siap.');
    loop();
  } catch (e) {
    console.error(e);
    stop(); status(CAMERA_ERRORS[e.name] || 'Gagal memulai: ' + e.message);
    if (CAMERA_ERRORS[e.name]) check('camera', 'Kamera: gagal', 'bad');
  }
}

function stop() {
  running = false;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null; video.srcObject = null;
  g2d.clearRect(0, 0, canvas.width, canvas.height);
  $('start').hidden = false; $('start').disabled = false; $('stop').disabled = true;
  $('progress').style.width = 0; $('guess').textContent = '';
  status('Kamera mati.');
}

$('start').onclick = start;
$('stop').onclick = stop;
$('clear').onclick = () => { transcript = []; showTranscript(); };
document.querySelectorAll('[data-mode]').forEach((b) => { b.onclick = () => setMode(b.dataset.mode); });
$('say').onclick = () => speak(groups().map(({ kind, ids }) =>
  (kind === 'Huruf' ? ids.join('').toLowerCase() : ids.map(textOf).join(' '))).join(' '), Number($('volume').value));
$('testSound').onclick = async () => {
  $('testSound').disabled = true;
  await initAudio();
  const volume = Number($('volume').value);
  chime(5, volume);
  const peak = await measureOutput();
  const spoke = await speak('Tes speaker berhasil', volume);
  const voice = pickVoice();
  if (peak < 0.01) check('speaker', 'Speaker: tidak ada sinyal. Naikkan volume di halaman ini.', 'bad');
  else check('speaker', `Speaker: sinyal terkirim. ${spoke ? 'Suara: ' + voice.name : 'Ucapan gagal, hanya nada yang berbunyi'}`, 'ok');
  $('testSound').disabled = false;
};

const signsReady = loadSigns();
requestAnimationFrame(drawDemo);
