// Nada dibuat dengan Web Audio; kalimat dibacakan dengan suara browser atau Windows.
let ctx, analyser;
const SCALE = [262, 294, 330, 392, 440, 523, 587, 659, 784, 880, 1047, 1175];

export async function initAudio() {
  if (!ctx) {
    ctx = new AudioContext();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    analyser.connect(ctx.destination);
  }
  if (ctx.state !== 'running') await ctx.resume();
}

export function chime(index, volume = 0.8) {
  if (!ctx) return;
  [1, 1.5].forEach((ratio, i) => {
    const t = ctx.currentTime + i * 0.11;
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.value = SCALE[index % SCALE.length] * ratio;
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume * 0.5), t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    osc.connect(gain).connect(analyser);
    osc.start(t); osc.stop(t + 0.35);
  });
}

/** Puncak sinyal yang dikirim ke speaker selama ms (0..1). */
export async function measureOutput(ms = 400) {
  const buf = new Float32Array(analyser.fftSize);
  const end = performance.now() + ms;
  let peak = 0;
  while (performance.now() < end) {
    analyser.getFloatTimeDomainData(buf);
    for (const v of buf) peak = Math.max(peak, Math.abs(v));
    await new Promise((r) => setTimeout(r, 15));
  }
  return peak;
}

export function pickVoice() {
  const voices = speechSynthesis.getVoices();
  return voices.find((v) => /^(id|in)([-_]|$)/i.test(v.lang))
    || voices.find((v) => /^ms([-_]|$)/i.test(v.lang))
    || voices.find((v) => v.default) || voices[0] || null;
}

// Browser memuat daftar suara secara bertahap; panggilan pertama bisa kosong.
speechSynthesis.getVoices();
function voicesReady() {
  if (speechSynthesis.getVoices().length) return Promise.resolve();
  return new Promise((resolve) => {
    speechSynthesis.addEventListener('voiceschanged', resolve, { once: true });
    setTimeout(resolve, 3000);
  });
}

export async function speak(text, volume = 0.8) {
  await voicesReady();
  const voice = pickVoice();
  if (!voice || !text) return false;
  if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel();
  return new Promise((resolve) => {
    const u = new SpeechSynthesisUtterance(text);
    u.voice = voice; u.lang = voice.lang; u.volume = volume;
    u.onend = () => resolve(true);
    u.onerror = () => resolve(false);
    setTimeout(() => resolve(false), 8000);
    speak.current = u; // cegah objek dibuang sebelum selesai bicara
    speechSynthesis.speak(u);
  });
}
