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

- **Panel Admin** tersembunyi di ikon mahkota (sidebar), berisi statistik (pengguna/online/pesan) dan daftar semua pengguna
- ✅ **Centang biru** — pasang/cabut lencana verified pada nomor siapa pun
- ✏️ **Ubah nomor sesuka hati** — admin bisa mengganti nomornya sendiri atau nomor orang lain jadi "nomor cantik" (4–15 digit, harus unik); perubahan langsung terkirim real-time ke pengguna tersebut
- ✨ **Tampilan khusus** — nama gradasi emas berkilau + cincin avatar emas untuk pengguna VIP
- **Akun uji coba (sudah admin, verified & spesial):** masuk dengan nomor `12345678` dan username `uji_coba`
- Cara lain jadi admin: daftar dengan username persis **`admin`**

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
