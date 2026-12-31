// Mengumpulkan semua berkas yang dibutuhkan ke folder dist/, siap diunggah ke hosting statis.
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';

const mp = 'node_modules/@mediapipe/tasks-vision/', ort = 'node_modules/onnxruntime-web/dist/';
await rm('dist', { recursive: true, force: true });
await cp('public', 'dist', { recursive: true });
await mkdir('dist/mp/wasm', { recursive: true });
await mkdir('dist/ort');
for (const f of ['vision_bundle.mjs', 'LICENSE', 'NOTICE']) await cp(mp + f, 'dist/mp/' + f);
for (const v of ['vision_wasm_internal', 'vision_wasm_module_internal']) {
  for (const ext of ['.js', '.wasm']) await cp(`${mp}wasm/${v}${ext}`, `dist/mp/wasm/${v}${ext}`);
}
for (const f of ['ort.wasm.bundle.min.mjs', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) await cp(ort + f, 'dist/ort/' + f);

// Lisensi data dan model mewajibkan sumbernya disebut di situs publik.
await cp('ATRIBUSI.md', 'dist/atribusi.txt');
const html = await readFile('dist/index.html', 'utf8');
const footer = `<footer style="padding:0 24px 24px;font-size:14px">Gambar kamera diproses di perangkat Anda dan tidak dikirim.
  Hanya untuk nonkomersial. <a href="/atribusi.txt">Sumber dan lisensi</a></footer>\n`;
if (!html.includes('</main>')) throw new Error('</main> tidak ditemukan di index.html');
await writeFile('dist/index.html', html.replace('</main>', '</main>\n' + footer));

// Dibaca Cloudflare Pages: pustaka dan model disimpan browser selama sehari.
const cache = ['/mp/*', '/ort/*', '/models/*'].map((p) => `${p}\n  Cache-Control: public, max-age=86400\n`).join('');
await writeFile('dist/_headers', `/*\n  Permissions-Policy: camera=(self)\n  X-Content-Type-Options: nosniff\n${cache}/atribusi.txt\n  Content-Type: text/plain; charset=utf-8\n`);
console.log('Folder dist siap diunggah.');
