import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { blend, isRaised, Network, StaticHold, staticFeatures } from '../public/static.js';
import { frameFeatures, clipFeatures, fillPose, SignSegmenter, top } from '../public/bisindo.js';

const url = (p) => new URL('../' + p, import.meta.url);
const json = (p) => JSON.parse(readFileSync(url(p), 'utf8'));
const close = (a, b) => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-4, `indeks ${i}: ${a[i]} vs ${b[i]}`);
};
ort.env.wasm.numThreads = 1;
async function model(name) {
  const meta = json(`public/models/${name}.json`);
  const s = await ort.InferenceSession.create(readFileSync(url(`public/models/${name}.onnx`)));
  const out = s.outputNames.find((n) => n.includes('prob')) ?? s.outputNames.at(-1);
  return { labels: meta.labels, run: async (x) =>
    (await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', x, [1, ...(meta.shape ?? [meta.inputSize])]) }, [out]))[out].data };
}
const toFrame = (hands, slots, timestamp = 0) => ({ timestamp, pose: null,
  hands: hands.flatMap((h, i) => (h ? [{ side: slots[i], landmarks: h.map(([x, y, z]) => ({ x, y, z })) }] : [])) });

test('fitur huruf sama dengan repo asal', () => {
  for (const c of json('test/fixtures/features.json').cases) close(frameFeatures(c.frame, c.aspect), c.features);
});
test('fitur kata sama dengan repo asal', () => {
  for (const c of json('test/fixtures/word_features.json').cases) close(clipFeatures(c.frames, c.aspect), c.features);
});

// Contoh ini berasal dari data latih, jadi hanya membuktikan pemasangan model benar,
// bukan akurasi untuk orang baru. Contoh kata tidak menyimpan posisi bahu, jadi dipakai perkiraan.
function guessPose(aspect) {
  const w = aspect < 1 ? 0.2 : 0.35, p = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  p[0] = { x: 0.5, y: 0.5 - 0.6 * w, z: 0 };
  p[11] = { x: 0.5 + w / 2 / aspect, y: 0.5, z: 0 };
  p[12] = { x: 0.5 - w / 2 / aspect, y: 0.5, z: 0 };
  return p;
}
test('model mengenali contoh huruf', async (t) => {
  const m = await model('letters'), { signs, slots } = json('test/fixtures/letters_bisindocam.json');
  assert.deepEqual(Object.keys(signs).sort(), [...m.labels].sort());
  const wrong = [];
  for (const [id, s] of Object.entries(signs)) {
    const [g] = top(await m.run(frameFeatures(toFrame(s.hands, slots), s.aspect)), m.labels);
    if (g.label !== id) wrong.push(`${id}->${g.label}`);
  }
  t.diagnostic(`benar ${26 - wrong.length}/26; salah: ${wrong.join(', ') || '-'}`);
  assert.ok(wrong.length <= 3);
});
test('model mengenali contoh kata lewat pemotong isyarat', async (t) => {
  const m = await model('words'), { signs, slots } = json('public/signs/words.json');
  assert.deepEqual(Object.keys(signs).sort(), [...m.labels].sort());
  const wrong = [];
  let top3 = 0;
  for (const [id, s] of Object.entries(signs)) {
    const seg = new SignSegmenter({ maxMs: 1e9 });
    let clip = null, time = 0;
    const feed = (f) => { clip ??= seg.push(f).clip; };
    for (const f of s.frames) feed({ ...toFrame(f, slots, time += 1000 / s.fps), pose: guessPose(s.aspect) });
    for (let i = 0; i < 6; i++) feed(toFrame([], slots, time += 100));
    assert.ok(clip, id);
    const g = top(await m.run(clipFeatures(fillPose(clip), s.aspect)), m.labels);
    if (g[0].label !== id) wrong.push(`${id}->${g[0].label}`);
    if (g.some((x) => x.label === id)) top3++;
  }
  t.diagnostic(`benar ${63 - wrong.length}/63, tiga teratas ${top3}/63; salah: ${wrong.join(', ') || '-'}`);
  assert.ok(wrong.length <= 3);
});

test('model mengenali contoh huruf dan angka, juga untuk peraga kidal', () => {
  const nets = json('public/models/static.json');
  for (const [name, file, count] of [['numbers', 'public/signs/numbers.json', 10], ['letters', 'test/fixtures/letters_ref.json', 26]]) {
    const net = new Network(nets[name]), { signs, slots } = json(file);
    assert.deepEqual(Object.keys(signs).sort(), [...net.labels].sort());
    assert.equal(net.labels.length, count);
    for (const [id, s] of Object.entries(signs)) {
      const f = toFrame(s.frames[0], slots);
      const mirrored = { ...f, hands: f.hands.map((h) => ({ ...h, landmarks: h.landmarks.map((q) => ({ ...q, x: 1 - q.x })) })) };
      for (const x of [f, mirrored]) {
        const probs = net.predict(staticFeatures(x, s.aspect));
        assert.ok(Math.abs(probs.reduce((a, b) => a + b) - 1) < 1e-4);
        assert.equal(top(probs, net.labels)[0].label, id);
      }
    }
  }
});
test('gabungan mencocokkan label walau urutannya berbeda', () => {
  assert.deepEqual([...blend([1, 0], ['A', 'B'], [0.5, 0.5], ['B', 'A'])], [0.75, 0.25]);
});

test('potongan tanpa bahu ditolak, bahu yang hilang sesaat diisi', () => {
  const f = (pose) => ({ timestamp: 0, hands: [], pose });
  assert.equal(fillPose([f(null), f(null)]), null);
  assert.deepEqual(fillPose([f(null), f('a'), f(null), f('b')]).map((x) => x.pose), ['a', 'a', 'a', 'b']);
});

const frame = (t, on) => ({ timestamp: t, pose: null, hands: on ? [{ side: 'Right', landmarks: [] }] : [] });
test('tangan sekilas tidak dianggap isyarat', () => {
  const s = new SignSegmenter();
  for (let t = 0; t <= 1500; t += 50) assert.equal(s.push(frame(t, t < 200)).clip, null);
});
test('tangan yang terus terlihat hanya menghasilkan satu potongan', () => {
  const s = new SignSegmenter();
  let n = 0;
  for (let t = 0; t <= 12000; t += 50) if (s.push(frame(t, true)).clip) n++;
  assert.equal(n, 1);
  for (let t = 12050; t <= 13000; t += 50) s.push(frame(t, false));
  for (let t = 13050; t <= 15000; t += 50) if (s.push(frame(t, t < 14000)).clip) n++;
  assert.equal(n, 2);
});

const at = (t, x = 0.5) => ({ timestamp: t, hands: [{ side: 'Left', landmarks: Array.from({ length: 21 }, (_, i) => ({ x, y: 0.5 - i * 0.01, z: 0 })) }] });
test('huruf atau angka berbunyi sekali setelah ditahan diam, dan bisa diulang', () => {
  const h = new StaticHold(), got = [];
  const run = (label, a, b, x = () => 0.5) => { for (let t = a; t < b; t += 80) { const { fire } = h.update(label && { label, p: 0.9 }, at(t, x(t)), 1); if (fire) got.push(fire); } };
  run('A', 0, 600); assert.deepEqual(got, []);
  run('A', 600, 4000); assert.deepEqual(got, ['A']);
  run(null, 4000, 4500); run('A', 4500, 6200); assert.deepEqual(got, ['A', 'A']);
  run('5', 6200, 8200); assert.deepEqual(got, ['A', 'A', '5']);
  run(null, 8200, 8700); run('B', 8700, 12000, (t) => 0.5 + 0.3 * Math.sin(t / 200)); assert.equal(got.length, 3, 'tangan bergerak tidak dibaca');
});
test('tangan istirahat diabaikan, tangan terangkat atau mengarah ke atas dibaca', () => {
  const pose = guessPose(1); // bahu di y 0,5 dengan lebar 0,35
  const hand = (wristY, up) => ({ pose, hands: [{ landmarks: Array.from({ length: 21 }, (_, i) => ({ x: 0.5, y: wristY + (up ? -1 : 1) * i * 0.01, z: 0 })) }] });
  assert.equal(isRaised(hand(0.95, false), 1), false);
  assert.equal(isRaised(hand(0.95, true), 1), true);
  assert.equal(isRaised(hand(0.6, false), 1), true);
  assert.equal(isRaised({ pose, hands: [] }, 1), false);
});
test('setiap huruf punya peraga tangan dengan jumlah tangan yang benar', () => {
  const { signs } = json('public/signs/letters.json');
  assert.equal(Object.keys(signs).sort().join(''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ');
  for (const [id, s] of Object.entries(signs)) {
    assert.equal(s.frames[0].filter(Boolean).length, 'CEIJLORUVZ'.includes(id) ? 1 : 2, id);
  }
});
