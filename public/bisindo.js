// Logika pengenal BISINDO tanpa ketergantungan pada browser, supaya bisa diuji.
// Perhitungan fitur diadaptasi dari BisindoCam (https://github.com/Lal1602/BisindoCam),
// Copyright (c) 2026 Bilal Sanayu Majid, lisensi MIT. Harus persis sama dengan saat
// model dilatih; test/bisindo.test.js membandingkannya dengan contoh dari repo itu.
//
// Bingkai: { timestamp, hands: [{ side: 'Right'|'Left', landmarks: 21 titik }], pose: 33 titik | null }
// Koordinat memakai gambar kamera asli (tidak dicerminkan). Perhatian: side adalah nama slot
// di data latih, dan slot 'Right' berisi tangan KIRI peraga (tampak di sisi kanan gambar).

const SLOTS = ['Right', 'Left'];
const HAND = 64, FRAME = HAND * 2 + 3, WORD_FRAME = FRAME + 7, SEQ_LEN = 32;
const NOSE = 0, L_SHOULDER = 11, R_SHOULDER = 12;

const handOf = (frame, side) => frame.hands.find((h) => h.side === side)?.landmarks;

/** 131 angka per bingkai: bentuk tiap tangan dan posisi antar-tangan. */
export function frameFeatures(frame, aspect) {
  const out = new Float32Array(FRAME);
  const seen = SLOTS.map((side, slot) => {
    const hand = handOf(frame, side);
    if (!hand) return null;
    const w = hand[0], m = hand[9], base = slot * HAND;
    const size = Math.hypot((m.x - w.x) * aspect, m.y - w.y, (m.z - w.z) * aspect) || 1e-6;
    hand.forEach((p, i) => {
      out[base + i * 3] = ((p.x - w.x) * aspect) / size;
      out[base + i * 3 + 1] = (p.y - w.y) / size;
      out[base + i * 3 + 2] = ((p.z - w.z) * aspect) / size;
    });
    out[base + 63] = 1;
    return { x: w.x * aspect, y: w.y, size };
  });
  const [r, l] = seen;
  if (r && l) {
    const mean = (r.size + l.size) / 2;
    out[HAND * 2] = (r.x - l.x) / mean;
    out[HAND * 2 + 1] = (r.y - l.y) / mean;
    out[HAND * 2 + 2] = Math.log(r.size / l.size);
  }
  return out;
}

/** 138 angka: fitur tangan ditambah posisi tangan terhadap bahu dan hidung. */
export function wordFrameFeatures(frame, aspect) {
  const out = new Float32Array(WORD_FRAME);
  out.set(frameFeatures(frame, aspect));
  const pose = frame.pose;
  if (!pose) return out;
  const ls = pose[L_SHOULDER], rs = pose[R_SHOULDER];
  const cx = (ls.x + rs.x) * aspect / 2, cy = (ls.y + rs.y) / 2;
  const width = Math.hypot((ls.x - rs.x) * aspect, ls.y - rs.y) || 1e-6;
  SLOTS.forEach((side, slot) => {
    const wrist = handOf(frame, side)?.[0];
    if (!wrist) return;
    out[FRAME + slot * 2] = (wrist.x * aspect - cx) / width;
    out[FRAME + slot * 2 + 1] = (wrist.y - cy) / width;
  });
  out[FRAME + 4] = (pose[NOSE].x * aspect - cx) / width;
  out[FRAME + 5] = (pose[NOSE].y - cy) / width;
  out[FRAME + 6] = 1;
  return out;
}

function resampleIndices(n, length) {
  return Array.from({ length }, (_, i) => {
    const v = n <= 1 ? 0 : (i * (n - 1)) / (length - 1), f = Math.floor(v);
    if (Math.abs(v - f - 0.5) > 1e-9) return Math.round(v);
    return f % 2 === 0 ? f : f + 1; // pembulatan setengah ke genap, seperti numpy
  });
}

/** Satu isyarat utuh menjadi 32 × 138 angka, atau null bila tangan tidak pernah terlihat. */
export function clipFeatures(frames, aspect) {
  const first = frames.findIndex((f) => f.hands.length);
  if (first < 0) return null;
  let last = frames.length - 1;
  while (!frames[last].hands.length) last--;
  const kept = frames.slice(first, last + 1).map((f) => wordFrameFeatures(f, aspect));
  const out = new Float32Array(SEQ_LEN * WORD_FRAME);
  resampleIndices(kept.length, SEQ_LEN).forEach((src, i) => out.set(kept[src], i * WORD_FRAME));
  return out;
}

/** Tebakan teratas: [{ label, p }], paling yakin lebih dulu. */
export function top(probs, labels, n = 3) {
  return Array.from(probs, (p, i) => ({ label: labels[i], p })).sort((a, b) => b.p - a.p).slice(0, n);
}

/**
 * Memotong aliran kamera menjadi isyarat kata: mulai saat tangan muncul, selesai saat
 * tangan turun. Bila tangan terus terlihat, dipotong di maxMs lalu menunggu tangan turun
 * supaya tangan yang diam tidak berbunyi terus.
 */
export class SignSegmenter {
  constructor({ gapMs = 400, maxMs = 3500, minMs = 350 } = {}) {
    Object.assign(this, { gapMs, maxMs, minMs, frames: [], lastHand: -Infinity, waiting: false });
  }
  /** @returns {{ state: 'idle'|'signing'|'waiting', clip: object[]|null, cut?: boolean }} */
  push(frame) {
    const now = frame.timestamp, hasHand = frame.hands.length > 0;
    if (hasHand) this.lastHand = now;
    const gone = now - this.lastHand > this.gapMs;
    if (this.waiting) {
      if (gone) this.waiting = false;
      return { state: this.waiting ? 'waiting' : 'idle', clip: null };
    }
    if (hasHand || this.frames.length) this.frames.push(frame);
    if (!this.frames.length) return { state: 'idle', clip: null };
    const start = this.frames[0].timestamp, tooLong = now - start > this.maxMs;
    if (!gone && !tooLong) return { state: 'signing', clip: null };
    const clip = this.lastHand - start >= this.minMs ? this.frames : null;
    this.frames = [];
    this.waiting = !gone;
    return { state: this.waiting ? 'waiting' : 'idle', clip, cut: tooLong && !gone };
  }
}

/**
 * Model kata selalu menebak "halo" bila posisi bahu kosong, jadi bingkai tanpa bahu
 * diisi dari bingkai terdekat. Hasilnya null bila bahu tidak pernah terlihat.
 */
export function fillPose(frames) {
  let last = frames.find((f) => f.pose)?.pose;
  if (!last) return null;
  return frames.map((f) => { last = f.pose ?? last; return f.pose ? f : { ...f, pose: last }; });
}
