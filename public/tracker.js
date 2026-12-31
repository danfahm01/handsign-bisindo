// Pelacak tangan dan bahu (MediaPipe) serta model BISINDO (ONNX). Semua berkas dari laptop ini.
import { FilesetResolver, HandLandmarker, PoseLandmarker } from '/mp/vision_bundle.mjs';
import * as ort from '/ort/ort.wasm.bundle.min.mjs';

ort.env.wasm.wasmPaths = '/ort/';
ort.env.wasm.numThreads = 1;

export async function createTracker() {
  const files = await FilesetResolver.forVisionTasks('/mp/wasm');
  const make = async (Task, model, options) => {
    const create = (delegate) => Task.createFromOptions(files, {
      baseOptions: { modelAssetPath: '/models/' + model, delegate }, runningMode: 'VIDEO', ...options });
    // Di grafis bawaan laptop, CPU sedikit lebih cepat daripada GPU untuk model sekecil ini.
    try { return await create('CPU'); } catch { return create('GPU'); }
  };
  const hand = await make(HandLandmarker, 'hand_landmarker.task', { numHands: 2 });
  const pose = await make(PoseLandmarker, 'pose_landmarker_lite.task', { numPoses: 1 });
  const inside = (q) => q.x > -0.1 && q.x < 1.1 && q.y < 1.05;
  let count = 0, body = null;
  return (video, timestamp) => {
    const h = hand.detectForVideo(video, timestamp);
    // Bahu nyaris diam, jadi cukup dicari tiap empat bingkai (atau terus bila belum ketemu).
    if (count++ % 4 === 0 || !body) {
      const p = pose.detectForVideo(video, timestamp).landmarks[0];
      body = p && inside(p[11]) && inside(p[12]) ? p : null;
    }
    return {
      timestamp,
      pose: body,
      // MediaPipe memberi label anatomis; model dilatih dengan slot terbalik (lihat bisindo.js).
      hands: h.landmarks.map((landmarks, i) => ({
        landmarks, side: h.handedness[i][0].categoryName === 'Left' ? 'Right' : 'Left' })),
    };
  };
}

export async function loadModel(name) {
  const [meta, session] = await Promise.all([
    fetch(`/models/${name}.json`).then((r) => r.json()),
    ort.InferenceSession.create(`/models/${name}.onnx`, { executionProviders: ['wasm'] }),
  ]);
  const input = session.inputNames[0];
  const output = session.outputNames.find((n) => n.includes('prob')) ?? session.outputNames.at(-1);
  const shape = [1, ...(meta.shape ?? [meta.inputSize])];
  return {
    labels: meta.labels,
    predict: async (x) => (await session.run({ [input]: new ort.Tensor('float32', x, shape) }, [output]))[output].data,
  };
}
