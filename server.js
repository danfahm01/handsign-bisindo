// Server statis kecil, hanya bisa diakses dari laptop ini (127.0.0.1).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 5178;
// `node server.js dist` menyajikan hasil build saja, persis seperti di hosting.
const mounts = process.argv[2] === 'dist' ? [['/', path.join(root, 'dist')]] : [
  ['/mp/', path.join(root, 'node_modules/@mediapipe/tasks-vision')],
  ['/ort/', path.join(root, 'node_modules/onnxruntime-web/dist')],
  ['/', path.join(root, 'public')],
];
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8',
};

const server = http.createServer(async (req, res) => {
  try {
    let url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (url === '/') url = '/index.html';
    const [prefix, dir] = mounts.find(([p]) => url.startsWith(p));
    const file = path.join(dir, url.slice(prefix.length));
    if (!file.startsWith(dir + path.sep)) throw new Error('di luar folder');
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': types[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  } catch {
    res.writeHead(404).end('Tidak ditemukan');
  }
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE'
    ? `Port ${port} sudah dipakai. Mungkin aplikasi sudah berjalan: buka http://localhost:${port}`
    : e.message);
  process.exit(1);
});
server.listen(port, '127.0.0.1', () => console.log(`Buka http://localhost:${port}  (Ctrl+C untuk berhenti)`));
