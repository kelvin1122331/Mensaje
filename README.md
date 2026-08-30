# Mensaje 💬

Aplikasi chat web mirip WhatsApp: registrasi dapat nomor acak **8 digit**, kirim pesan real-time, **telepon suara**, **video call**, kirim foto/dokumen/pesan suara, status online, tanda centang terkirim/dibaca — semuanya dari browser.

## Fitur

- 📝 **Registrasi** dengan nama, username & negara → langsung mendapat **nomor Mensaje acak 8 digit**
- 🔑 **Masuk** kembali dengan nomor + username
- 💬 **Chat 1 lawan 1** real-time (Socket.IO): indikator "mengetik…", status pesan ✓ ✓✓ (biru = dibaca), pemisah tanggal, badge pesan belum dibaca
- 🟢 **Presence**: online / terakhir dilihat
- 📞 **Panggilan suara** & 📹 **video call** antar pengguna (WebRTC + signaling Socket.IO), lengkap dengan nada dering, tolak/terima, mute, matikan kamera, dan **riwayat panggilan** di chat
- 📷 Kirim **gambar** (dengan lightbox), 📎 **dokumen**, 🎤 **pesan suara** (rekam langsung dari mikrofon)
- 😀 Emoji picker bawaan
- 🤖 **Mensaje Assistant** — kontak resmi otomatis yang membalas pesanmu, berguna untuk mencoba sendirian
- 🌍 100 pilihan negara dengan bendera saat registrasi

## 👑 Fitur Admin

Fitur admin terletak di **menu ⋯ → ⚙️ Pengaturan → Fitur Admin** (hanya tampil untuk akun admin).

**Akun admin utama (sudah verified ✅ + tampilan emas ✨):**
- Nomor: `12345678`
- Username: `admin`
- Sandi: `kelvin57`

**Fitur yang tersedia di panel admin:**
- 📊 Statistik live (pengguna / online / pesan)
- ✅ **Centang biru** — pasang/cabut lencana verified siapa pun
- ✨ **Tampilan khusus** — nama gradasi emas + cincin avatar emas
- ✏️ **Ubah nomor sesuka hati** — nomor cantik 4–15 digit (harus unik)
- 👑 **Jadikan / cabut admin** lain
- 🗑️ **Hapus pengguna** (korban langsung dikeluarkan real-time)
- 📢 **Broadcast pengumuman** ke semua pengguna (lewat Mensaje Assistant)
- Semua perubahan terkirim real-time ke pengguna terkait

Sandi juga bersifat **opsional saat registrasi** — akun bersandi wajib memasukkan sandi saat masuk.

## Menjalankan

```bash
npm install
npm start
```

Buka `http://localhost:3000`. Daftar di satu browser/jendela, lalu daftar akun kedua di jendela lain (mode incognito) untuk mencoba chat & panggilan antar pengguna. Izinkan akses mikrofon/kamera saat menelepon.

## Struktur

```
server.js            Backend Express + Socket.IO (auth, pesan, signaling WebRTC, upload)
public/index.html    Halaman tunggal (auth + aplikasi)
public/css/style.css Gaya ala WhatsApp Web
public/js/app.js     Logika klien (chat, WebRTC, perekam suara, dsb.)
public/js/countries.js  Daftar negara
data/                Penyimpanan JSON (otomatis dibuat, di-ignore git)
uploads/             Berkas terunggah (di-ignore git)
```

Data pengguna & pesan disimpan di `data/db.json` (file dibuat otomatis saat server berjalan). WebRTC memakai STUN publik Google; untuk panggilan lintas jaringan yang ketat (NAT simetris) diperlukan server TURN sendiri.
