# Handsign Suara 🤟

Penerjemah isyarat **BISINDO** (Bahasa Isyarat Indonesia) menjadi teks, nada, dan ucapan, langsung dari kamera laptop.
Semua pengenalan berjalan di browser. Gambar kamera tidak dikirim ke server mana pun.

![Tampilan aplikasi Handsign Suara di mode Huruf](docs/tampilan.jpg)

## Daftar isi

- [Fitur](#fitur)
- [Menjalankan di laptop](#menjalankan-di-laptop)
- [Cara pakai](#cara-pakai)
- [Daftar isyarat](#daftar-isyarat)
- [Cara kerja](#cara-kerja)
- [Akurasi dan batasan](#akurasi-dan-batasan)
- [Struktur proyek](#struktur-proyek)
- [Deploy ke Cloudflare Pages](#deploy-ke-cloudflare-pages)
- [Mengatasi masalah](#mengatasi-masalah)
- [Lisensi dan atribusi](#lisensi-dan-atribusi)

## Fitur

- **99 isyarat dalam tiga mode**: 63 kata, huruf A–Z, dan angka 0–9.
- **Suara**: tiap isyarat yang terbaca membunyikan nada dan diucapkan. Volumenya bisa diatur.
- **Peraga tangan** untuk setiap isyarat. Kata ditampilkan sebagai animasi, huruf dan angka sebagai gambar.
- **Rangkaian teks**: hasil dari ketiga mode masuk ke satu baris dan bisa diucapkan sekaligus.
- **Ucapan bisa diubah**: ganti teks ucapan tiap isyarat langsung di daftar. Perubahannya tersimpan di browser.
- **Tes speaker** dan status kamera, tangan, serta bahu di halaman utama.

## Menjalankan di laptop

Yang dibutuhkan: [Node.js](https://nodejs.org) (diuji dengan versi 24), kamera, dan Microsoft Edge atau Google Chrome.

```bash
git clone https://github.com/danfahm01/handsign-bisindo.git
cd handsign-bisindo
npm install
npm start
```

Buka <http://localhost:5178>, klik **Mulai kamera**, lalu izinkan kamera.

Di Windows, cukup klik dua kali `jalankan.bat`. Berkas itu memasang pustaka bila belum ada, lalu membuka aplikasinya.

| Perintah | Kegunaan |
|---|---|
| `npm start` | Menjalankan aplikasi di port 5178 |
| `npm test` | Menjalankan uji otomatis |
| `npm run build` | Membuat folder `dist/` yang siap diunggah |
| `npm run preview` | Mencoba isi `dist/` di laptop |

## Cara pakai

| Mode | Caranya |
|---|---|
| **Kata** | Pastikan bahu terlihat. Lakukan satu gerakan, lalu turunkan tangan dari kamera. |
| **Huruf A–Z** | Tahan bentuk tangan sampai garis penuh. |
| **Angka 0–9** | Tahan bentuk tangan sampai garis penuh. Bilangan dieja per angka, misalnya 25 = 2 lalu 5. |

- **Contoh** menampilkan peraga tangan seperti cermin: hijau tangan kanan, kuning tangan kiri.
- **Dengar** memutar ucapan isyarat itu.
- **Ucapkan semua** membacakan seluruh rangkaian, dan **Hapus** mengosongkannya.

Agar mudah terbaca, gunakan ruangan yang terang dan usahakan seluruh tangan masuk ke gambar.

## Daftar isyarat

### Huruf

![Peraga tangan huruf A sampai Z](docs/alfabet.png)

### Angka

![Peraga tangan angka 0 sampai 9](docs/angka.png)

<details>
<summary><b>Kata (63)</b></summary>

air, apa, apa kabar, bagaimana, baik, belajar, berangkat, berapa, berdiri, bingung, cari, datang, dengar, di mana, dia, duduk, halo, hari, hijau, hitam, ingat, kalian, kami, kamu, kapan, keluarga, kemana, kita, kuning, lagi, maaf, makan, malam, mandi, marah, melihat, membaca, mengapa, menulis, merah, mereka, minum, motor, pagi, pendek, ramah, rumah, sabar, saya, sedih, selamat malam, selamat pagi, selamat siang, selamat sore, senang, siang, siapa, sore, teman, terima kasih, tidur, tinggi, tuli

</details>

## Cara kerja

```mermaid
flowchart LR
  A[Kamera] --> B[MediaPipe<br>titik tangan dan bahu]
  B --> C{Mode}
  C -->|Kata| D[Potong satu gerakan<br>32 frame]
  D --> E[Model BiGRU<br>ONNX Runtime Web]
  C -->|Huruf| F[Gabungan dua model]
  C -->|Angka| G[Model MLP]
  E --> H[Teks, nada, ucapan]
  F --> H
  G --> H
```

1. **MediaPipe** melacak 21 titik di tiap tangan, ditambah posisi bahu.
2. **Kata** dikenali dari gerakan. Aplikasi merekam sejak tangan muncul sampai turun, lalu model membaca seluruh gerakannya.
3. **Huruf dan angka** dikenali dari bentuk tangan. Hasilnya dibunyikan setelah bentuk dan posisi tangan diam sekitar 0,7 detik.
4. Nada dibuat dengan **Web Audio**, dan ucapan memakai **Speech Synthesis** bawaan browser.

Aplikasi ditulis dengan JavaScript biasa, tanpa framework.

## Akurasi dan batasan

Hasil uji pada foto yang tidak dipakai untuk melatih model:

| Mode | Hasil uji di proyek ini | Keterangan dari pembuat model |
|---|---|---|
| Kata | Belum diuji pada peraga baru | Rata-rata 83% pada peraga baru (66–93%) |
| Huruf | 94 dari 111 foto benar | 55–86%, tergantung sumber data (salah satu dari dua model) |
| Angka | 20 dari 21 foto benar, hanya untuk 1, 2, 4, dan 5 | 98% pada tiga orang baru |

- Huruf **C, J, dan R** paling sering salah.
- Angka 0, 3, dan 6–9 belum diuji ulang dengan foto lain.
- BISINDO berbeda antardaerah, jadi isyarat di tempat Anda bisa berbeda dari contoh di sini.
- Aplikasi mengenali satu isyarat setiap kali, bukan kalimat BISINDO utuh.
- Aplikasi belum diuji di ponsel.

> [!WARNING]
> Jangan andalkan aplikasi ini untuk urusan medis, hukum, atau darurat. Gunakan juru bahasa isyarat.

## Struktur proyek

```text
├── public/             Aplikasi web
│   ├── app.js          Tampilan, mode, dan alur utama
│   ├── tracker.js      Pelacak tangan dan bahu, pemuat model
│   ├── bisindo.js      Pengolahan gerakan untuk kata
│   ├── static.js       Pengenal huruf dan angka
│   ├── sound.js        Nada dan ucapan
│   ├── models/         Model pengenal
│   └── signs/          Data peraga tangan
├── test/               Uji otomatis
├── docs/               Gambar untuk README
├── server.js           Server lokal
├── build.js            Pembuat folder dist/
├── jalankan.bat        Pembuka cepat untuk Windows
└── ATRIBUSI.md         Sumber data, model, dan lisensi
```

## Deploy ke Cloudflare Pages

1. Jalankan `npm install`, lalu `npm run build`.
2. Di dashboard Cloudflare, buat proyek Pages dengan **unggah langsung**.
3. Unggah folder `dist`, lalu klik **Deploy site**.

Setelah mengubah aplikasi, ulangi build dan unggah lagi ke proyek yang sama. Di hosting mana pun, situs harus memakai
HTTPS agar browser mengizinkan kamera. Aplikasi juga harus berada di alamat utama, bukan di subfolder.

## Mengatasi masalah

| Masalah | Yang bisa dicoba |
|---|---|
| Kamera tidak menyala | Izinkan kamera lewat ikon di bilah alamat, dan tutup Zoom atau Teams. |
| "Bahu tidak terlihat" di mode Kata | Mundur sampai kedua bahu masuk ke gambar. |
| Huruf atau angka tidak terbaca | Tahan tangan lebih diam sampai garis penuh, dan tambah cahaya. |
| Ucapan terdengar beraksen Inggris | Perangkat tidak punya suara bahasa Indonesia. Coba Microsoft Edge atau pasang suara Indonesia. |
| "Port 5178 sudah dipakai" | Aplikasi mungkin sudah berjalan. Buka <http://localhost:5178>. |

## Lisensi dan atribusi

**Hanya untuk penggunaan nonkomersial.** Sebagian data latih kata berlisensi CC BY-NC 4.0. Model angka dan sebagian model
huruf berlisensi CC BY-SA 4.0.

Proyek ini memakai karya dari:

- [BisindoCam](https://github.com/Lal1602/BisindoCam): model kata dan huruf, contoh gerak, dan perhitungan fitur
- [belajar-isyarat](https://github.com/SamDePaull/belajar-isyarat): model angka dan model huruf kedua
- [WL-BISINDO](https://github.com/AceKinnn/WL-BISINDO): data latih kata
- [BISINDO Hand-Sign Detection Dataset](https://github.com/rhiosutoyo/Indonesian-Sign-Language-BISINDO-Hand-Sign-Detection-Dataset): sumber bentuk tangan peraga huruf
- [MediaPipe](https://github.com/google-ai-edge/mediapipe) dan [ONNX Runtime](https://github.com/microsoft/onnxruntime)

Daftar lengkap sumber dan teks lisensinya ada di [ATRIBUSI.md](ATRIBUSI.md).
