// Pengenal isyarat diam (huruf dan angka). Fitur dan jaringan diadaptasi dari belajar-isyarat
// (https://github.com/SamDePaull/belajar-isyarat), kode berlisensi MIT.
// Tidak bergantung pada label kiri/kanan: tangan diurutkan dari sisi kiri gambar.
const KEYS = [0, 4, 8, 12, 16, 20];
const mean = (H, k) => H.reduce((s, p) => s + p[k], 0) / H.length;

function spread(H) {
  const c = [0, 1, 2].map((k) => mean(H, k));
  return Math.sqrt(H.reduce((s, p) => s + (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2, 0) / H.length) + 1e-6;
}

/** 145 angka dari satu bingkai kamera (format bingkai: lihat bisindo.js). */
export function staticFeatures(frame, aspect) {
  const hands = frame.hands.map((h) => h.landmarks.map((q) => [q.x * aspect, q.y, q.z * aspect]))
    .sort((a, b) => a[0][0] - b[0][0]).slice(0, 2);
  const F = new Float32Array(145), s = hands.map(spread);
  hands.forEach((H, i) => {
    for (let p = 1; p < 21; p++) for (let k = 0; k < 3; k++) F[i * 60 + (p - 1) * 3 + k] = (H[p][k] - H[0][k]) / s[i];
  });
  if (hands.length === 2) {
    const [A, B] = hands, c = [0, 1].map((k) => (mean(A, k) + mean(B, k)) / 2), size = (s[0] + s[1]) / 2;
    hands.forEach((H, i) => KEYS.forEach((p, j) => {
      for (let k = 0; k < 2; k++) F[120 + i * 12 + j * 2 + k] = (H[p][k] - c[k]) / size;
    }));
    F[144] = 1;
  }
  return F;
}

const decode = (text) => new Float32Array(Uint8Array.from(atob(text), (c) => c.charCodeAt(0)).buffer);

export class Network {
  constructor({ kelas, lapis }) {
    this.labels = kelas;
    this.layers = lapis.map((l) => ({ n: l.n, w: decode(l.w), b: decode(l.b) }));
  }
  /** Peluang tiap label, dalam urutan this.labels. */
  predict(x) {
    this.layers.forEach(({ n, w, b }, i) => {
      const y = new Float32Array(b.length);
      for (let o = 0; o < y.length; o++) {
        let sum = b[o];
        for (let k = 0; k < n; k++) sum += w[o * n + k] * x[k];
        y[o] = i < this.layers.length - 1 ? Math.max(0, sum) : sum;
      }
      x = y;
    });
    const max = Math.max(...x), e = x.map((v) => Math.exp(v - max)), total = e.reduce((a, b) => a + b, 0);
    return e.map((v) => v / total);
  }
}

/** Rata-rata dua model huruf. Keduanya salah di huruf berbeda, jadi gabungannya jarang yakin saat salah. */
export function blend(a, aLabels, b, bLabels) {
  return Float32Array.from(a, (p, i) => (p + b[bLabels.indexOf(aLabels[i])]) / 2);
}

const TIPS = [0, 4, 8, 12, 16, 20];

/**
 * Huruf atau angka dilaporkan sekali setelah bentuknya tetap dan tangan diam selama holdMs.
 */
export class StaticHold {
  constructor({ threshold = 0.45, holdMs = 700, smoothing = 0.35, releaseMs = 300 } = {}) {
    Object.assign(this, { threshold, holdMs, smoothing, releaseMs, scores: new Map(), best: null, since: 0, last: null, seenAt: 0, anchor: null });
  }
  moved(frame, aspect) {
    return frame.hands.some(({ landmarks: h }) => {
      const palm = Math.hypot((h[9].x - h[0].x) * aspect, h[9].y - h[0].y, (h[9].z - h[0].z) * aspect) || 0.05;
      const shift = (a) => Math.max(...TIPS.map((i) => Math.hypot((h[i].x - a[i].x) * aspect, h[i].y - a[i].y)));
      return Math.min(...this.anchor.map(shift)) > palm * 0.6;
    });
  }
  /** @param guess tebakan teratas { label, p }, atau null bila tidak ada tangan yang terangkat */
  update(guess, frame, aspect) {
    const now = frame.timestamp;
    if (!guess) {
      this.scores.clear(); this.best = null; this.anchor = null;
      if (now - this.seenAt >= this.releaseMs) this.last = null;
      return { label: null, p: 0, progress: 0, fire: null };
    }
    this.seenAt = now;
    if (!this.anchor || this.moved(frame, aspect)) {
      this.anchor = frame.hands.map((h) => h.landmarks); this.since = now;
    }
    const first = !this.scores.size;
    for (const [k, v] of this.scores) this.scores.set(k, v * (1 - this.smoothing));
    this.scores.set(guess.label, (this.scores.get(guess.label) ?? 0) + guess.p * (first ? 1 : this.smoothing));
    const [label, p] = [...this.scores].reduce((a, b) => (b[1] > a[1] ? b : a));
    if (label !== this.best) { this.best = label; this.since = now; }
    if (p < this.threshold) this.since = now;
    const progress = Math.min(1, (now - this.since) / this.holdMs);
    const fire = progress === 1 && label !== this.last ? label : null;
    if (fire) this.last = fire;
    return { label, p, progress, fire };
  }
}

/**
 * Tangan yang istirahat di pangkuan atau meja tidak dibaca. Tangan yang mengarah ke atas selalu dibaca, karena
 * posisi bahu bisa ngawur bila tangan dekat kamera menutupi badan.
 */
export function isRaised(frame, aspect) {
  if (!frame.pose) return frame.hands.length > 0;
  const l = frame.pose[11], r = frame.pose[12], width = Math.hypot((l.x - r.x) * aspect, l.y - r.y);
  return frame.hands.some(({ landmarks: h }) => {
    const palm = Math.hypot((h[9].x - h[0].x) * aspect, h[9].y - h[0].y);
    return h[0].y < (l.y + r.y) / 2 + width * 0.9 || h[0].y - h[9].y > palm * 0.5;
  });
}
