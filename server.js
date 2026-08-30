'use strict';
/* ============================================================
   MENSAJE — server (Express + Socket.IO)
   Registrasi (username, nama, negara) -> nomor acak 8 digit
   Chat 1 lawan 1 real-time, panggilan suara & video (WebRTC
   signaling), kirim gambar/file/pesan suara, presence, ticks.
   ============================================================ */
const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const UP_DIR = path.join(ROOT, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UP_DIR, { recursive: true });

/* ---------------- tiny JSON store ---------------- */
const DB_FILE = path.join(DATA_DIR, 'db.json');
let db = { users: [], messages: [], contacts: {} };
try {
  if (fs.existsSync(DB_FILE)) db = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
} catch (e) { console.error('Gagal memuat db.json:', e.message); }

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(DB_FILE, JSON.stringify(db)); }
    catch (e) { console.error('Gagal menyimpan db:', e.message); }
  }, 150);
}

const uid = () => crypto.randomBytes(10).toString('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');
/* sandi dinormalisasi: tanpa spasi/zero-width, huruf besar/kecil sama saja */
const normPw = (p) => String(p)
  .replace(/[\u200B-\u200D\uFEFF]/g, '')  // karakter tak kasat mata (zero-width)
  .replace(/\s+/g, '')                    // semua spasi (termasuk dari copy-paste)
  .toLowerCase();
const hashPassword = (p) => crypto.createHash('sha256').update('mensaje::' + normPw(p)).digest('hex');

const AVATAR_COLORS = ['#00a884', '#128c7e', '#075e54', '#25d366', '#34b7f1',
  '#8e44ad', '#e67e22', '#d35400', '#c0392b', '#2c3e50', '#16a085', '#f39c12'];
function colorFor(str) {
  let h = 0; for (const c of String(str)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
}

function genNumber() {
  let n;
  do { n = String(10000000 + Math.floor(Math.random() * 90000000)); }
  while (db.users.some(u => u.number === n));
  return n;
}

/* ---------------- bot resmi Mensaje ---------------- */
const BOT_ID = 'mensaje-bot';
if (!db.users.some(u => u.id === BOT_ID)) {
  db.users.push({
    id: BOT_ID, name: 'Mensaje Assistant', username: 'mensaje',
    number: '00000001', country: 'WW', color: '#00a884',
    createdAt: Date.now(), lastSeen: null, isBot: true, verified: true
  });
  save();
}
const BOT = () => db.users.find(u => u.id === BOT_ID);

/* ---------------- AKUN ADMIN UTAMA ----------------
   Nomor: 12345678 · Username: admin · Sandi: kelvin57   */
const DEMO_ID = 'demo-user';
const demo = db.users.find(u => u.number === '12345678');
if (!demo) {
  db.users.push({
    id: DEMO_ID, name: 'Admin Mensaje', username: 'admin',
    number: '12345678', country: 'ID', color: '#b8860b',
    createdAt: Date.now(), lastSeen: null, token: newToken(),
    isAdmin: true, verified: true, special: true,
    passwordHash: hashPassword('kelvin57')
  });
  save();
} else {
  // pastikan akun admin selalu lengkap
  Object.assign(demo, {
    name: demo.name || 'Admin Mensaje', username: 'admin',
    isAdmin: true, verified: true, special: true,
    passwordHash: hashPassword('kelvin57')
  });
  save();
}

/* ---------------- presence ---------------- */
const online = new Map(); // userId -> Set(socketId)
const activeCalls = new Map(); // userId -> callId

function byId(id) { return db.users.find(u => u.id === id); }
function pubUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, username: u.username, number: u.number,
    country: u.country, color: u.color, isBot: !!u.isBot,
    verified: !!u.verified, special: !!u.special, isAdmin: !!u.isAdmin,
    online: u.isBot ? true : online.has(u.id),
    lastSeen: u.isBot ? null : (u.lastSeen || null)
  };
}

/* ---------------- express app ---------------- */
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store'); // selalu muat versi terbaru
  next();
});
app.use(express.static(path.join(ROOT, 'public')));
app.use('/uploads', express.static(UP_DIR));

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  const u = t && db.users.find(x => x.token === t);
  if (!u) return res.status(401).json({ error: 'Tidak terautentikasi' });
  req.user = u; next();
}

/* --- register --- */
app.post('/api/register', (req, res) => {
  const name = String((req.body && req.body.name) || '').trim();
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  const country = String((req.body && req.body.country) || '').trim();
const password = String((req.body && req.body.password) || '').trim();
  if (name.length < 2 || name.length > 50)
    return res.status(400).json({ error: 'Nama harus 2-50 karakter' });
  if (!/^[a-z0-9_]{3,20}$/.test(username))
    return res.status(400).json({ error: 'Username 3-20 karakter: huruf kecil, angka, underscore' });
  if (!country) return res.status(400).json({ error: 'Pilih negara kamu' });
  if (password && (normPw(password).length < 4 || password.length > 32))
    return res.status(400).json({ error: 'Sandi harus 4–32 karakter' });
  if (db.users.some(u => u.username === username))
    return res.status(409).json({ error: 'Username sudah dipakai, coba yang lain' });

  const user = {
    id: uid(), name, username, country,
    number: genNumber(), token: newToken(),
    color: colorFor(username), createdAt: Date.now(), lastSeen: null,
    isAdmin: false,
    passwordHash: password ? hashPassword(password) : null
  };
  db.users.push(user);
  db.contacts[user.id] = [BOT_ID];
  save();

  const hi = `Halo ${user.name.split(' ')[0]}! 👋 Selamat datang di *Mensaje*.\n\n` +
    `Nomor Mensaje kamu: *${fmtNum(user.number)}*\n\n` +
    `Bagikan nomor ini ke temanmu supaya bisa saling chat, telepon, dan video call. ` +
    `Tambahkan teman lewat ikon ✎ di atas daftar chat, lalu masukkan nomor 8 digit mereka. Selamat mencoba! 🎉`;
  const msg = { id: uid(), from: BOT_ID, to: user.id, type: 'text', content: hi, meta: null, ts: Date.now(), status: 'sent' };
  db.messages.push(msg); save();

  res.json({ user: pubUser(user), token: user.token });
});

/* --- login --- */
app.post('/api/login', (req, res) => {
  const number = String((req.body && req.body.number) || '').replace(/\D/g, '');
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  const password = String((req.body && req.body.password) || '').trim();
  const u = db.users.find(x => x.number === number);
  if (!u || u.username !== username) {
    console.log('[login] GAGAL: nomor/username tidak cocok ->', number, username);
    return res.status(401).json({ error: 'Nomor atau username salah' });
  }
  if (u.passwordHash && hashPassword(password) !== u.passwordHash) {
    console.log('[login] SANDI SALAH untuk', u.number, '- browser mengirim:', JSON.stringify(password), '(panjang:', password.length + ')');
    return res.status(401).json({ error: 'Sandi salah' });
  }
  console.log('[login] berhasil:', u.number, u.username);
  res.json({ user: pubUser(u), token: u.token });
});

app.get('/api/me', auth, (req, res) => res.json({ user: pubUser(req.user) }));

/* ---------------- FITUR ADMIN ---------------- */
function adminOnly(req, res, next) {
  if (!req.user.isAdmin) return res.status(403).json({ error: 'Khusus admin 👑' });
  next();
}
function broadcastUserUpdate(u, notice, actorId) {
  const pub = pubUser(u);
  if (notice && actorId !== u.id) io.to(u.id).emit('me:updated', { user: pub, notice });
  io.emit('user:updated', { user: pub });
}

/* daftar semua pengguna + statistik */
app.get('/api/admin/users', auth, adminOnly, (req, res) => {
  res.json({
    stats: {
      users: db.users.filter(u => !u.isBot).length,
      messages: db.messages.length,
      online: online.size
    },
    users: db.users.map(pubUser)
  });
});

/* pasang/cabut centang biru (verified) */
app.post('/api/admin/verify', auth, adminOnly, (req, res) => {
  const u = byId(String(req.body.userId || ''));
  if (!u) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  u.verified = !!req.body.verified;
  save();
  broadcastUserUpdate(u, u.verified ? 'Selamat! Akun kamu kini terverifikasi ✅' : 'Centang biru kamu dicabut oleh admin', req.user.id);
  res.json({ user: pubUser(u) });
});

/* pasang/cabut tampilan khusus (emas/VIP) */
app.post('/api/admin/special', auth, adminOnly, (req, res) => {
  const u = byId(String(req.body.userId || ''));
  if (!u) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  u.special = !!req.body.special;
  save();
  broadcastUserUpdate(u, u.special ? 'Kamu mendapat tampilan khusus dari admin ✨' : 'Tampilan khusus kamu dinonaktifkan admin', req.user.id);
  res.json({ user: pubUser(u) });
});

/* ubah nomor siapa pun sesuka hati (nomor cantik) */
app.post('/api/admin/set-number', auth, adminOnly, (req, res) => {
  const u = byId(String(req.body.userId || ''));
  if (!u) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  if (u.isBot) return res.status(400).json({ error: 'Nomor akun sistem tidak bisa diubah' });
  if (u.id === DEMO_ID) return res.status(400).json({ error: 'Nomor admin utama (12345678) tidak bisa diubah' });
  const num = String(req.body.number || '').replace(/\D/g, '');
  if (!/^\d{4,15}$/.test(num))
    return res.status(400).json({ error: 'Nomor harus 4–15 digit angka' });
  if (db.users.some(x => x.number === num && x.id !== u.id))
    return res.status(409).json({ error: 'Nomor itu sudah dipakai pengguna lain' });
  u.number = num;
  save();
  broadcastUserUpdate(u, 'Nomor kamu diganti admin menjadi ' + fmtNum(num) + ' ✏️', req.user.id);
  res.json({ user: pubUser(u) });
});

/* jadikan / cabut admin */
app.post('/api/admin/toggle-admin', auth, adminOnly, (req, res) => {
  const u = byId(String(req.body.userId || ''));
  if (!u) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  if (u.isBot) return res.status(400).json({ error: 'Akun sistem tidak bisa diubah' });
  if (u.id === DEMO_ID) return res.status(400).json({ error: 'Admin utama tidak bisa dicabut' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'Tidak bisa mengubah status admin diri sendiri' });
  u.isAdmin = !!req.body.isAdmin;
  save();
  broadcastUserUpdate(u, u.isAdmin ? 'Kamu sekarang admin Mensaje 👑' : 'Akses admin kamu dicabut', req.user.id);
  res.json({ user: pubUser(u) });
});

/* hapus pengguna */
app.post('/api/admin/delete', auth, adminOnly, (req, res) => {
  const u = byId(String(req.body.userId || ''));
  if (!u) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  if (u.isBot) return res.status(400).json({ error: 'Akun sistem tidak bisa dihapus' });
  if (u.id === DEMO_ID) return res.status(400).json({ error: 'Akun admin utama tidak bisa dihapus' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'Tidak bisa menghapus akunmu sendiri' });
  db.users = db.users.filter(x => x.id !== u.id);
  delete db.contacts[u.id];
  for (const k in db.contacts) db.contacts[k] = (db.contacts[k] || []).filter(i => i !== u.id);
  db.messages = db.messages.filter(m => m.from !== u.id && m.to !== u.id);
  save();
  io.to(u.id).emit('account:deleted', {});
  io.emit('user:deleted', { userId: u.id });
  res.json({ ok: true });
});

/* broadcast pengumuman ke semua pengguna (via Mensaje Assistant) */
app.post('/api/admin/broadcast', auth, adminOnly, (req, res) => {
  const text = String(req.body.text || '').trim();
  if (!text || text.length > 1000) return res.status(400).json({ error: 'Pengumuman harus 1–1000 karakter' });
  const content = '📢 *Pengumuman Admin*\n\n' + text;
  let sent = 0;
  for (const t of db.users) {
    if (t.isBot) continue;
    const msg = {
      id: uid(), from: BOT_ID, to: t.id, type: 'text', content, meta: null,
      ts: Date.now(), status: online.has(t.id) ? 'delivered' : 'sent'
    };
    db.messages.push(msg);
    io.to(t.id).emit('message:new', { msg, from: pubUser(BOT()) });
    sent++;
  }
  save();
  res.json({ sent });
});

/* --- cari user berdasarkan nomor --- */
app.get('/api/users/by-number/:number', auth, (req, res) => {
  const n = String(req.params.number).replace(/\D/g, '');
  const u = db.users.find(x => x.number === n);
  if (!u) return res.status(404).json({ error: 'Nomor tidak ditemukan' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'Itu nomor kamu sendiri 😄' });
  res.json({ user: pubUser(u) });
});

/* --- kontak --- */
app.get('/api/contacts', auth, (req, res) => {
  const list = (db.contacts[req.user.id] || []).map(byId).filter(Boolean).map(pubUser);
  res.json({ contacts: list });
});

app.post('/api/contacts/add', auth, (req, res) => {
  const u = byId(String((req.body && req.body.userId) || ''));
  if (!u) return res.status(404).json({ error: 'Pengguna tidak ditemukan' });
  if (u.id === req.user.id) return res.status(400).json({ error: 'Tidak bisa menambahkan diri sendiri' });
  db.contacts[req.user.id] = db.contacts[req.user.id] || [];
  if (!db.contacts[req.user.id].includes(u.id)) db.contacts[req.user.id].push(u.id);
  save();
  res.json({ user: pubUser(u) });
});

/* --- daftar chat --- */
app.get('/api/chats', auth, (req, res) => {
  const meId = req.user.id;
  const peers = new Set(db.contacts[meId] || []);
  for (const m of db.messages) {
    if (m.from === meId) peers.add(m.to);
    else if (m.to === meId) peers.add(m.from);
  }
  peers.delete(meId);
  const chats = [...peers].map(pid => {
    const p = byId(pid); if (!p) return null;
    const conv = db.messages.filter(m =>
      (m.from === meId && m.to === pid) || (m.from === pid && m.to === meId));
    const last = conv.length ? conv[conv.length - 1] : null;
    const unread = conv.filter(m => m.to === meId && m.status !== 'read').length;
    return { peer: pubUser(p), lastMessage: last, unread };
  }).filter(Boolean);
  chats.sort((a, b) => ((b.lastMessage && b.lastMessage.ts) || 0) - ((a.lastMessage && a.lastMessage.ts) || 0));
  res.json({ chats });
});

/* --- riwayat pesan --- */
app.get('/api/messages/:peerId', auth, (req, res) => {
  const meId = req.user.id, pid = String(req.params.peerId);
  const conv = db.messages.filter(m =>
    (m.from === meId && m.to === pid) || (m.from === pid && m.to === meId));
  res.json({ messages: conv.slice(-400) });
});

/* --- upload file (gambar / dokumen / voice note) --- */
const storage = multer.diskStorage({
  destination: UP_DIR,
  filename: (req, file, cb) => {
    const ext = (path.extname(file.originalname || '') || '').toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
    cb(null, Date.now() + '_' + crypto.randomBytes(6).toString('hex') + ext);
  }
});
const upload = multer({ storage, limits: { fileSize: 25 * 1024 * 1024 } });
app.post('/api/upload', auth, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Tidak ada file' });
  const name = Buffer.from(req.file.originalname || 'file', 'latin1').toString('utf8');
  res.json({ url: '/uploads/' + req.file.filename, name, size: req.file.size, mime: req.file.mimetype });
});

/* ---------------- socket.io ---------------- */
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 2e6 });

io.use((socket, next) => {
  const t = socket.handshake.auth && socket.handshake.auth.token;
  const u = t && db.users.find(x => x.token === t);
  if (!u || u.isBot) return next(new Error('unauthorized'));
  socket.user = u; next();
});

function botSend(toId, text) {
  const msg = { id: uid(), from: BOT_ID, to: toId, type: 'text', content: text, meta: null, ts: Date.now(), status: 'delivered' };
  db.messages.push(msg); save();
  io.to(toId).emit('message:new', { msg, from: pubUser(BOT()) });
}

function botText(user, raw) {
  const t = raw.toLowerCase();
  const first = user.name.split(' ')[0];
  if (/\b(halo|hai|hi|hello|hei|pagi|siang|sore|malam)\b/.test(t))
    return `Halo ${first}! 👋 Senang bertemu kamu di Mensaje. Ada yang bisa saya bantu?`;
  if (/nomor|number/.test(t))
    return `Nomor Mensaje kamu adalah *${fmtNum(user.number)}*. Bagikan ke temanmu supaya mereka bisa menambahkan kamu! 📇`;
  if (/telepon|telfon|panggil|call|video/.test(t))
    return `Untuk menelepon, buka chat temanmu lalu tekan ikon 📞 (suara) atau 📹 (video). Pastikan izinkan akses mikrofon & kamera ya!`;
  if (/negara|country/.test(t))
    return `Mensaje dipakai di banyak negara! 🌍 Negara kamu tercatat saat registrasi dan bisa dilihat di profil.`;
  if (/cara|gimana|bagaimana|tambah|teman|kontak/.test(t))
    return `Tekan ikon ✎ di atas daftar chat, masukkan nomor 8 digit temanmu, lalu mulai ngobrol. Gampang kan? 😄`;
  if (/terima kasih|makasih|thanks/.test(t)) return `Sama-sama, ${first}! 🙌 Senang bisa membantu.`;
  const replies = [
    `Menarik, ${first}! Ceritakan lebih lanjut dong 😊`,
    `Oh gitu ya! Ada lagi yang mau kamu tanyakan tentang Mensaje?`,
    `Sip! 👍 Kalau mau coba video call, undang temanmu daftar juga ya.`,
    `Hehe, aku cuma bot sederhana 🤖 tapi aku selalu online buat nemenin kamu.`,
    `Catat! 📝 Ada hal lain yang bisa kubantu?`
  ];
  return replies[Math.floor(Math.random() * replies.length)];
}

function botReply(uidTo, user, msg) {
  if (msg.type !== 'text') {
    setTimeout(() => botSend(uidTo, 'Keren! 📎 Tapi aku paling jago balas pesan teks 😄'), 1400);
    return;
  }
  io.to(uidTo).emit('typing', { fromId: BOT_ID, typing: true });
  setTimeout(() => {
    io.to(uidTo).emit('typing', { fromId: BOT_ID, typing: false });
    botSend(uidTo, botText(user, msg.content));
  }, 1100 + Math.random() * 1400);
}

function insertCallLog(fromId, toId, info) {
  const msg = {
    id: uid(), from: fromId, to: toId, type: 'call', content: '',
    meta: info, ts: Date.now(),
    status: online.has(toId) ? 'delivered' : 'sent'
  };
  db.messages.push(msg); save();
  io.to(toId).emit('message:new', { msg, from: pubUser(byId(fromId)) });
  io.to(fromId).emit('calllog:new', { msg, peerId: toId });
  return msg;
}

function clearCall(...ids) { for (const i of ids) activeCalls.delete(i); }

io.on('connection', (socket) => {
  const me = socket.user;
  const meId = me.id;
  if (!online.has(meId)) online.set(meId, new Set());
  online.get(meId).add(socket.id);
  socket.join(meId);
  socket.broadcast.emit('presence:update', { userId: meId, online: true, lastSeen: null });

  /* ----- pesan ----- */
  socket.on('message:send', (data, cb) => {
    const to = byId(String((data && data.toId) || ''));
    if (!to) return cb && cb({ error: 'Penerima tidak ditemukan' });
    const type = ['text', 'image', 'file', 'audio'].includes(data.type) ? data.type : 'text';
    const msg = {
      id: uid(), from: meId, to: to.id, type,
      content: String(data.content || '').slice(0, 500000),
      meta: data.meta || null, ts: Date.now(),
      status: online.has(to.id) ? 'delivered' : 'sent'
    };
    db.messages.push(msg); save();
    io.to(to.id).emit('message:new', { msg, from: pubUser(me) });
    cb && cb({ msg });
    if (msg.status === 'delivered')
      io.to(meId).emit('message:status', { peerId: to.id, ids: [msg.id], status: 'delivered' });
    if (to.isBot) botReply(meId, me, msg);
  });

  socket.on('typing', (data) => {
    if (!data || !data.toId) return;
    io.to(String(data.toId)).emit('typing', { fromId: meId, typing: !!data.typing });
  });

  socket.on('messages:read', (data) => {
    const peerId = String((data && data.peerId) || '');
    const ids = [];
    for (const m of db.messages) {
      if (m.from === peerId && m.to === meId && m.status !== 'read') {
        m.status = 'read'; ids.push(m.id);
      }
    }
    if (ids.length) {
      save();
      io.to(peerId).emit('message:status', { peerId: meId, ids, status: 'read' });
    }
  });

  socket.on('presence:get', (data, cb) => {
    const u = byId(String((data && data.userId) || ''));
    cb && cb(u ? { userId: u.id, online: pubUser(u).online, lastSeen: u.lastSeen || null } : null);
  });

  /* ----- panggilan (signaling WebRTC) ----- */
  socket.on('call:offer', (data) => {
    const { toId, callType, sdp, callId } = data || {};
    const to = byId(String(toId || ''));
    if (!to) return socket.emit('call:unavailable', { callId });
    if (to.isBot) {
      setTimeout(() => {
        socket.emit('call:rejected', { callId, reason: 'bot' });
        botSend(meId, 'Maaf, aku hanya asisten virtual dan tidak bisa menerima panggilan 😅. Coba panggil temanmu ya!');
      }, 2600);
      return;
    }
    if (!online.has(to.id)) return socket.emit('call:unavailable', { callId });
    if (activeCalls.has(to.id)) return socket.emit('call:busy', { callId });
    activeCalls.set(meId, callId); activeCalls.set(to.id, callId);
    io.to(to.id).emit('call:incoming', {
      fromId: meId, from: pubUser(me),
      callType: callType === 'video' ? 'video' : 'voice', sdp, callId
    });
  });

  socket.on('call:answer', (data) => {
    const { toId, callId, sdp } = data || {};
    io.to(String(toId)).emit('call:answered', { callId, sdp });
  });

  socket.on('call:ice', (data) => {
    const { toId, callId, candidate } = data || {};
    io.to(String(toId)).emit('call:ice', { callId, candidate });
  });

  socket.on('call:reject', (data) => {
    const { toId, callId } = data || {};
    clearCall(meId, String(toId));
    io.to(String(toId)).emit('call:rejected', { callId, reason: 'declined' });
  });

  socket.on('call:end', (data) => {
    const { toId, callId, log } = data || {};
    clearCall(meId, String(toId));
    io.to(String(toId)).emit('call:ended', { callId });
    if (log) insertCallLog(meId, String(toId), {
      callType: log.callType === 'video' ? 'video' : 'voice',
      duration: Math.max(0, Math.floor(log.duration || 0)),
      outcome: ['missed', 'declined', 'ended', 'failed'].includes(log.outcome) ? log.outcome : 'ended'
    });
  });

  socket.on('disconnect', () => {
    const set = online.get(meId);
    if (set) { set.delete(socket.id); if (!set.size) online.delete(meId); }
    if (!online.has(meId)) {
      const u = byId(meId);
      if (u) { u.lastSeen = Date.now(); save(); }
      socket.broadcast.emit('presence:update', { userId: meId, online: false, lastSeen: Date.now() });
    }
  });
});

function fmtNum(n) { return String(n).replace(/(\d{4})(?=\d)/g, '$1 '); }

server.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Mensaje berjalan di http://0.0.0.0:${PORT}`);
});
