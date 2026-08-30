/* ============================================================
   MENSAJE — aplikasi web (chat realtime + panggilan WebRTC)
   ============================================================ */
'use strict';

/* ---------------- helper dasar ---------------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const pad = n => String(n).padStart(2, '0');
const fmtTime = ts => { const d = new Date(ts); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
const fmtNumber = n => String(n).replace(/(\d{4})(?=\d)/g, '$1 ');
const fmtDur = s => Math.floor(s / 60) + ':' + pad(s % 60);
const fmtSize = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtText = s => esc(s).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>');

function dayLabel(ts) {
  const d = new Date(ts), now = new Date();
  const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  if (same(d, now)) return 'HARI INI';
  if (same(d, yest)) return 'KEMARIN';
  return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
}
function listTime(ts) {
  const d = new Date(ts), now = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, now)) return fmtTime(ts);
  const diff = (now - d) / 86400000;
  if (diff < 7) return d.toLocaleDateString('id-ID', { weekday: 'short' });
  return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2);
}
function lastSeenText(ts) {
  if (!ts) return 'tidak online';
  const d = new Date(ts), now = new Date();
  if (d.toDateString() === now.toDateString()) return 'terakhir dilihat pukul ' + fmtTime(ts);
  const yest = new Date(now); yest.setDate(now.getDate() - 1);
  if (d.toDateString() === yest.toDateString()) return 'terakhir dilihat kemarin ' + fmtTime(ts);
  return 'terakhir dilihat ' + pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' ' + fmtTime(ts);
}

let toastTimer = null;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ---------------- suara (WebAudio) ---------------- */
let AC = null;
function audioCtx() {
  if (!AC) { try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { } }
  if (AC && AC.state === 'suspended') AC.resume().catch(() => { });
  return AC;
}
document.addEventListener('click', () => audioCtx(), { passive: true });

function tone(freq, dur = 0.2, type = 'sine', delay = 0, vol = 0.25) {
  const ac = audioCtx(); if (!ac) return;
  try {
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0.0001, ac.currentTime + delay);
    g.gain.linearRampToValueAtTime(vol, ac.currentTime + delay + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + delay + dur);
    o.connect(g).connect(ac.destination);
    o.start(ac.currentTime + delay); o.stop(ac.currentTime + delay + dur + 0.05);
  } catch (e) { }
}
function playSend() { tone(620, 0.09, 'sine', 0, 0.18); tone(880, 0.1, 'sine', 0.06, 0.15); }
function playReceive() { tone(880, 0.12, 'sine', 0, 0.22); tone(660, 0.16, 'sine', 0.1, 0.2); }

let ringInt = null, ringbackInt = null;
function startRing() {
  stopRing();
  const beep = () => { tone(659, 0.3, 'sine', 0, 0.3); tone(880, 0.3, 'sine', 0.35, 0.3); };
  beep(); ringInt = setInterval(beep, 1800);
}
function stopRing() { clearInterval(ringInt); ringInt = null; }
function startRingback() {
  stopRingback();
  const beep = () => tone(440, 0.6, 'sine', 0, 0.22);
  beep(); ringbackInt = setInterval(beep, 2500);
}
function stopRingback() { clearInterval(ringbackInt); ringbackInt = null; }

/* ---------------- state ---------------- */
const state = {
  token: localStorage.getItem('mensaje_token') || null,
  me: null,
  socket: null,
  chats: [],            // [{peer, lastMessage, unread}]
  users: {},            // id -> pubUser
  messages: {},         // peerId -> [msg]
  loadedMsgs: {},       // peerId -> true
  activePeer: null,
  typing: {},           // peerId -> true
  typingTimers: {},
};

/* ---------------- API helper ---------------- */
async function api(path, opts = {}) {
  opts.headers = Object.assign({}, opts.headers);
  if (state.token) opts.headers['Authorization'] = 'Bearer ' + state.token;
  if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(opts.body);
  }
  const r = await fetch(path, opts);
  let data = null;
  try { data = await r.json(); } catch (e) { }
  if (!r.ok) throw Object.assign(new Error((data && data.error) || 'Terjadi kesalahan'), { status: r.status });
  return data;
}

/* ---------------- avatar ---------------- */
function initials(name) {
  return String(name).trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase();
}
function setAvatar(el, user) {
  el.style.background = (user && user.color) || '#8696a0';
  el.textContent = initials((user && user.name) || '?');
  if (user && user.isBot) el.textContent = '🤖';
  el.classList.toggle('vip', !!(user && user.special));
}

/* ---------- badge: centang biru, admin, spesial ---------- */
const VERIFIED_SVG = '<svg class="badge-verified" viewBox="0 0 24 24" title="Terverifikasi"><path fill="#129bf0" d="M22.25 12c0-1.43-.88-2.67-2.19-3.34.46-1.39.2-2.9-.81-3.91s-2.52-1.27-3.91-.81c-.66-1.31-1.91-2.19-3.34-2.19s-2.67.88-3.33 2.19c-1.4-.46-2.91-.2-3.92.81s-1.26 2.52-.8 3.91c-1.31.67-2.2 1.91-2.2 3.34s.89 2.67 2.2 3.34c-.46 1.39-.21 2.9.8 3.91s2.52 1.26 3.91.81c.67 1.31 1.91 2.19 3.34 2.19s2.68-.88 3.34-2.19c1.39.45 2.9.2 3.91-.81s1.27-2.52.81-3.91c1.31-.67 2.19-1.91 2.19-3.34z"/><path fill="#fff" d="M10.54 16.2L6.8 12.46l1.41-1.42 2.26 2.26 4.8-5.23 1.47 1.36z"/></svg>';
function badgesHtml(u) {
  let h = '';
  if (u.verified) h += VERIFIED_SVG;
  if (u.isAdmin) h += '<span class="chip chip-admin" title="Admin Mensaje">👑 ADMIN</span>';
  else if (u.special) h += '<span class="chip chip-special" title="Pengguna spesial">✨ SPESIAL</span>';
  return h;
}
function nameHtml(u) {
  return '<span class="name-flex"><span class="nm' + (u.special ? ' special-name' : '') + '">' + esc(u.name) + '</span>' + badgesHtml(u) + '</span>';
}

/* terapkan pembaruan data user (dari admin / socket) ke semua tampilan */
function applyUserUpdate(u) {
  if (!u || !u.id) return;
  state.users[u.id] = u;
  if (state.me && u.id === state.me.id) {
    state.me = u;
    setAvatar($('#btn-profile'), u);
    if (!$('#profile-panel').classList.contains('hidden')) openProfilePanel();
    if (!$('#settings-panel').classList.contains('hidden')) fillSettingsMe();
  }
  for (const c of state.chats) if (c.peer.id === u.id) c.peer = u;
  if (state.activePeer === u.id) {
    setAvatar($('#chat-peer-avatar'), u);
    $('#chat-peer-name').innerHTML = nameHtml(u);
    updateHeaderStatus();
  }
  renderChatList();
}

/* ============================================================
   PENGATURAN ⚙️ (berisi FITUR ADMIN 👑)
   ============================================================ */
let adminUsersCache = [];
function fillSettingsMe() {
  setAvatar($('#settings-avatar'), state.me);
  $('#settings-name').innerHTML = nameHtml(state.me);
  $('#settings-number').textContent = '@' + state.me.username + ' • ' + fmtNumber(state.me.number) + ' • ' + countryText(state.me.country);
}
async function openSettingsPanel() {
  $('#settings-panel').classList.remove('hidden');
  $('#profile-panel').classList.add('hidden');
  $('#new-chat-panel').classList.add('hidden');
  fillSettingsMe();
  const adminSec = $('#admin-section');
  if (state.me.isAdmin) {
    adminSec.classList.remove('hidden');
    await loadAdminPanel();
  } else {
    adminSec.classList.add('hidden');
  }
}
async function loadAdminPanel() {
  try {
    const res = await api('/api/admin/users');
    adminUsersCache = res.users;
    $('#st-users').textContent = res.stats.users;
    $('#st-online').textContent = res.stats.online;
    $('#st-msgs').textContent = res.stats.messages;
    renderAdminList();
  } catch (e) { toast(e.message); }
}
async function sendBroadcast() {
  const ta = $('#broadcast-text');
  const text = ta.value.trim();
  if (!text) return toast('Tulis pengumumannya dulu 📢');
  const btn = $('#btn-broadcast');
  btn.disabled = true; btn.textContent = 'Mengirim…';
  try {
    const res = await api('/api/admin/broadcast', { method: 'POST', body: { text } });
    ta.value = '';
    toast('📢 Pengumuman terkirim ke ' + res.sent + ' pengguna!');
  } catch (e) { toast(e.message); }
  btn.disabled = false; btn.textContent = 'Kirim Pengumuman';
}
function renderAdminList() {
  const q = ($('#admin-search').value || '').toLowerCase();
  const box = $('#admin-user-list');
  box.innerHTML = '';
  const list = adminUsersCache.filter(u =>
    !q || u.name.toLowerCase().includes(q) || String(u.number).includes(q));
  if (!list.length) { box.innerHTML = '<div class="empty-list">Tidak ada pengguna.</div>'; return; }
  for (const u of list) {
    const superAdmin = u.number === '12345678';
    const isSelf = u.id === state.me.id;
    const item = document.createElement('div');
    item.className = 'adm-item';
    item.dataset.uid = u.id;
    let actions = '';
    if (!u.isBot) {
      actions =
        '<button class="adm-btn verify' + (u.verified ? ' on-verify' : '') + '" title="Centang biru (verified)">' + VERIFIED_SVG + '</button>' +
        '<button class="adm-btn glow' + (u.special ? ' on-glow' : '') + '" title="Tampilan khusus emas">' + (u.special ? '✨' : '☆') + '</button>' +
        (superAdmin ? '' : '<button class="adm-btn edit-num" title="Ubah nomor sesuka hati">✏️</button>') +
        (!isSelf && !superAdmin ? '<button class="adm-btn crown' + (u.isAdmin ? ' on-crown' : '') + '" title="Jadikan / cabut admin">👑</button>' : '') +
        (!isSelf && !superAdmin ? '<button class="adm-btn del" title="Hapus pengguna">🗑️</button>' : '');
    }
    item.innerHTML =
      '<div class="avatar' + (u.special ? ' vip' : '') + '" style="background:' + (u.color || '#8696a0') + '">' + (u.isBot ? '🤖' : esc(initials(u.name))) + '</div>' +
      '<div class="adm-info"><div class="adm-name">' + nameHtml(u) + '</div>' +
      '<div class="adm-meta"><span class="dot' + (u.online ? ' on' : '') + '"></span>' +
      esc(fmtNumber(u.number)) + ' • @' + esc(u.username) + ' • ' + esc(countryText(u.country)) +
      (superAdmin ? ' • <b>admin utama</b>' : isSelf ? ' • <b>kamu</b>' : '') + '</div></div>' +
      '<div class="adm-actions">' + actions + '</div>';
    if (!u.isBot) {
      $('.verify', item).onclick = () => adminPost('/api/admin/verify', { userId: u.id, verified: !u.verified },
        u.verified ? 'Centang biru dicabut' : 'Centang biru dipasang ✅');
      $('.glow', item).onclick = () => adminPost('/api/admin/special', { userId: u.id, special: !u.special },
        u.special ? 'Tampilan khusus dicabut' : 'Tampilan khusus dipasang ✨');
      const en = $('.edit-num', item); if (en) en.onclick = () => toggleNumberEditor(item, u);
      const cr = $('.crown', item); if (cr) cr.onclick = () => adminPost('/api/admin/toggle-admin', { userId: u.id, isAdmin: !u.isAdmin },
        u.isAdmin ? 'Akses admin dicabut' : 'Pengguna kini jadi admin 👑');
      const dl = $('.del', item); if (dl) dl.onclick = () => deleteUser(u);
    }
    box.appendChild(item);
  }
}
async function deleteUser(u) {
  if (!confirm('Hapus pengguna "' + u.name + '" (' + fmtNumber(u.number) + ')?\nSemua pesannya ikut terhapus.')) return;
  try {
    await api('/api/admin/delete', { method: 'POST', body: { userId: u.id } });
    adminUsersCache = adminUsersCache.filter(x => x.id !== u.id);
    renderAdminList();
    toast('Pengguna dihapus 🗑️');
  } catch (e) { toast(e.message); }
}
function toggleNumberEditor(item, u) {
  const next = item.nextElementSibling;
  if (next && next.classList.contains('adm-edit')) { next.remove(); return; }
  $$('.adm-edit').forEach(e => e.remove());
  const ed = document.createElement('div');
  ed.className = 'adm-edit';
  ed.innerHTML =
    '<input id="ed-' + u.id + '" inputmode="numeric" maxlength="15" value="' + esc(u.number) + '">' +
    '<button class="btn-primary small">Simpan</button><button class="btn-ghost">Batal</button>';
  $('.btn-ghost', ed).onclick = () => ed.remove();
  $('.btn-primary', ed).onclick = async () => {
    const num = $('#ed-' + CSS.escape(u.id), ed).value.replace(/\D/g, '');
    if (!/^\d{4,15}$/.test(num)) return toast('Nomor harus 4–15 digit angka');
    await adminPost('/api/admin/set-number', { userId: u.id, number: num }, 'Nomor ' + esc(u.name) + ' → ' + fmtNumber(num) + ' ✅');
    ed.remove();
  };
  item.after(ed);
  $('input', ed).focus();
}
async function adminPost(path, body, okMsg) {
  try {
    const res = await api(path, { method: 'POST', body });
    const i = adminUsersCache.findIndex(x => x.id === res.user.id);
    if (i >= 0) adminUsersCache[i] = res.user;
    applyUserUpdate(res.user);
    renderAdminList();
    if (okMsg) toast(okMsg);
  } catch (e) { toast(e.message); }
}

/* ============================================================
   AUTH
   ============================================================ */
function initAuth() {
  const sel = $('#reg-country');
  for (const [code, name, flag] of COUNTRIES) {
    const o = document.createElement('option');
    o.value = code; o.textContent = flag + '  ' + name;
    sel.appendChild(o);
  }
  sel.value = 'ID';

  $('#tab-register').onclick = () => switchTab(true);
  $('#tab-login').onclick = () => switchTab(false);

  /* tombol 👁️ lihat/sembunyikan sandi */
  $$('.pw-eye').forEach(btn => {
    btn.onclick = () => {
      const inp = document.getElementById(btn.dataset.for);
      if (!inp) return;
      inp.type = inp.type === 'password' ? 'text' : 'password';
      btn.style.opacity = inp.type === 'text' ? '1' : '.75';
    };
  });

  $('#form-register').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#form-register .btn-primary');
    btn.disabled = true; btn.textContent = 'Mendaftar…';
    try {
      const res = await api('/api/register', {
        method: 'POST',
        body: {
          name: $('#reg-name').value.trim(),
          username: $('#reg-username').value.trim(),
          country: $('#reg-country').value,
          password: $('#reg-password').value.trim()
        }
      });
      state.token = res.token; state.me = res.user;
      localStorage.setItem('mensaje_token', res.token);
      $('#auth-forms').classList.add('hidden');
      $('#reg-success').classList.remove('hidden');
      $('#success-number').textContent = fmtNumber(res.user.number);
      tone(660, .15); tone(880, .2, 'sine', .12); tone(1100, .3, 'sine', .24);
    } catch (err) { toast(err.message); }
    btn.disabled = false; btn.textContent = 'Daftar Sekarang';
  };

  $('#form-login').onsubmit = async (e) => {
    e.preventDefault();
    const btn = $('#form-login .btn-primary');
    btn.disabled = true; btn.textContent = 'Masuk…';
    try {
      const res = await api('/api/login', {
        method: 'POST',
        body: {
          number: $('#login-number').value.trim(),
          username: $('#login-username').value.trim(),
          password: $('#login-password').value.trim()
        }
      });
      state.token = res.token; state.me = res.user;
      localStorage.setItem('mensaje_token', res.token);
      bootstrap();
    } catch (err) { toast(err.message); }
    btn.disabled = false; btn.textContent = 'Masuk';
  };

  $('#btn-copy-number').onclick = () => copyText(state.me.number, 'Nomor tersalin! Bagikan ke temanmu 🎉');
  $('#btn-start-chat').onclick = () => bootstrap();
}

function switchTab(isReg) {
  $('#tab-register').classList.toggle('active', isReg);
  $('#tab-login').classList.toggle('active', !isReg);
  $('#form-register').classList.toggle('hidden', !isReg);
  $('#form-login').classList.toggle('hidden', isReg);
}

function copyText(t, okMsg) {
  const done = () => toast(okMsg || 'Disalin!');
  if (navigator.clipboard && navigator.clipboard.writeText)
    navigator.clipboard.writeText(t).then(done).catch(() => fallbackCopy(t, done));
  else fallbackCopy(t, done);
}
function fallbackCopy(t, done) {
  const ta = document.createElement('textarea');
  ta.value = t; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); } catch (e) { }
  ta.remove(); done();
}

function logout() {
  try { state.socket && state.socket.disconnect(); } catch (e) { }
  localStorage.removeItem('mensaje_token');
  location.reload();
}

/* ============================================================
   BOOTSTRAP APLIKASI
   ============================================================ */
async function bootstrap() {
  $('#auth-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  setAvatar($('#btn-profile'), state.me);
  connectSocket();
  await loadChats();
  initUI();
}

let uiInited = false;
function initUI() {
  if (uiInited) return; uiInited = true;

  /* sidebar */
  $('#btn-new-chat').onclick = openNewChatPanel;
  $('#btn-close-newchat').onclick = () => $('#new-chat-panel').classList.add('hidden');
  $('#btn-profile').onclick = openProfilePanel;
  $('#btn-close-profile').onclick = () => $('#profile-panel').classList.add('hidden');
  /* pengaturan (fitur admin ada di dalamnya) */
  $('#menu-settings').onclick = () => { $('#dropdown-menu').classList.add('hidden'); openSettingsPanel(); };
  $('#btn-close-settings').onclick = () => $('#settings-panel').classList.add('hidden');
  $('#btn-settings-profile').onclick = () => { $('#settings-panel').classList.add('hidden'); openProfilePanel(); };
  $('#btn-settings-logout').onclick = logout;
  $('#btn-broadcast').onclick = sendBroadcast;
  $('#admin-search').addEventListener('input', renderAdminList);
  $('#btn-copy-profile-number').onclick = () => copyText(state.me.number, 'Nomor tersalin!');
  $('#btn-logout').onclick = logout;
  $('#btn-menu').onclick = (e) => { e.stopPropagation(); $('#dropdown-menu').classList.toggle('hidden'); };
  document.addEventListener('click', () => $('#dropdown-menu').classList.add('hidden'));
  $('#menu-profile').onclick = openProfilePanel;
  $('#menu-logout').onclick = logout;

  $('#search-input').oninput = renderChatList;

  $('#btn-find-number').onclick = findNumber;
  $('#add-number-input').onkeydown = (e) => { if (e.key === 'Enter') findNumber(); };
  $('#add-number-input').oninput = (e) => { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 8); };

  /* compose */
  const inp = $('#msg-input');
  inp.addEventListener('input', () => {
    $('#btn-send').classList.toggle('hidden', !inp.value.trim());
    $('#btn-mic').classList.toggle('hidden', !!inp.value.trim());
    emitTyping();
  });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') sendCurrentText(); });
  $('#btn-send').onclick = sendCurrentText;
  $('#btn-attach').onclick = () => $('#file-input').click();
  $('#file-input').onchange = onFilePicked;
  $('#btn-emoji').onclick = (e) => { e.stopPropagation(); toggleEmojiPicker(); };
  $('#btn-mic').onclick = startRecording;
  $('#btn-cancel-record').onclick = () => stopRecording(false);
  $('#btn-send-record').onclick = () => stopRecording(true);

  /* panggilan */
  $('#btn-voice-call').onclick = () => startCall('voice');
  $('#btn-video-call').onclick = () => startCall('video');
  $('#btn-call-end').onclick = () => endCall('ended', true);
  $('#btn-call-mute').onclick = toggleMute;
  $('#btn-call-camera').onclick = toggleCamera;
  $('#btn-accept').onclick = acceptCall;
  $('#btn-decline').onclick = declineCall;

  $('#btn-back-mobile').onclick = () => {
    $('#chat-area').classList.remove('open');
    state.activePeer = null;
    $('#chat-window').classList.add('hidden');
    $('#chat-empty').classList.remove('hidden');
    renderChatList();
  };

  /* lightbox */
  $('#lightbox').onclick = () => $('#lightbox').classList.add('hidden');

  window.addEventListener('focus', () => { if (state.activePeer) markRead(state.activePeer); });
  buildEmojiPicker();
}

/* ============================================================
   SOCKET
   ============================================================ */
function connectSocket() {
  const socket = io({ auth: { token: state.token } });
  state.socket = socket;

  socket.on('connect', async () => {
    await loadChats();
    if (state.activePeer) await ensureMessages(state.activePeer, true);
  });

  socket.on('message:new', async ({ msg, from }) => {
    state.users[from.id] = from;
    const peerId = msg.from;
    (state.messages[peerId] = state.messages[peerId] || []);
    if (!state.messages[peerId].some(m => m.id === msg.id)) state.messages[peerId].push(msg);

    const isOpen = state.activePeer === peerId && !document.hidden;
    upsertChatAfterMessage(peerId, from, msg, isOpen ? 0 : null);
    if (state.activePeer === peerId) {
      appendMessageToView(msg);
      if (isOpen) markRead(peerId);
      else { bumpUnread(peerId); }
    }
    if (!isOpen) notifyUnread();
    playReceive();
  });

  socket.on('calllog:new', ({ msg, peerId }) => {
    (state.messages[peerId] = state.messages[peerId] || []);
    if (!state.messages[peerId].some(m => m.id === msg.id)) state.messages[peerId].push(msg);
    upsertChatAfterMessage(peerId, null, msg, 0);
    if (state.activePeer === peerId) appendMessageToView(msg);
  });

  socket.on('message:status', ({ peerId, ids, status }) => {
    const list = state.messages[peerId] || [];
    for (const m of list) if (ids.includes(m.id)) m.status = status;
    for (const id of ids) updateTickEl(peerId, id, status);
    renderChatList();
  });

  socket.on('typing', ({ fromId, typing }) => {
    state.typing[fromId] = typing;
    clearTimeout(state.typingTimers[fromId]);
    if (typing) {
      state.typingTimers[fromId] = setTimeout(() => {
        state.typing[fromId] = false;
        if (state.activePeer === fromId) { updateHeaderStatus(); updateTypingBubble(); }
        renderChatList();
      }, 4500);
    }
    if (state.activePeer === fromId) { updateHeaderStatus(); updateTypingBubble(); }
    renderChatList();
  });

  socket.on('presence:update', ({ userId, online, lastSeen }) => {
    const u = state.users[userId] || getChatPeer(userId);
    if (u) { u.online = online; u.lastSeen = lastSeen; }
    if (state.activePeer === userId) updateHeaderStatus();
    renderChatList();
  });

  /* pembaruan user oleh admin (real-time ke semua) */
  socket.on('user:updated', ({ user }) => {
    applyUserUpdate(user);
    const i = adminUsersCache.findIndex(x => x.id === user.id);
    if (i >= 0) { adminUsersCache[i] = user; if (!$('#settings-panel').classList.contains('hidden')) renderAdminList(); }
  });
  socket.on('me:updated', ({ user, notice }) => {
    applyUserUpdate(user);
    if (notice) toast('⚙️ ' + notice, 4200);
  });
  socket.on('user:deleted', ({ userId }) => {
    delete state.users[userId];
    delete state.messages[userId];
    state.chats = state.chats.filter(c => c.peer.id !== userId);
    adminUsersCache = adminUsersCache.filter(x => x.id !== userId);
    if (state.activePeer === userId) {
      state.activePeer = null;
      $('#chat-window').classList.add('hidden');
      $('#chat-empty').classList.remove('hidden');
      $('#chat-area').classList.remove('open');
    }
    if (!$('#settings-panel').classList.contains('hidden')) renderAdminList();
    renderChatList();
    notifyUnread();
  });
  socket.on('account:deleted', () => {
    toast('😢 Akunmu dihapus oleh admin', 3000);
    setTimeout(logout, 2500);
  });

  /* panggilan */
  socket.on('call:incoming', onIncomingCall);
  socket.on('call:answered', onCallAnswered);
  socket.on('call:ice', ({ callId, candidate }) => {
    const cs = callState;
    if (cs.pc && cs.id === callId && candidate)
      cs.pc.addIceCandidate(candidate).catch(() => { });
  });
  socket.on('call:rejected', ({ callId, reason }) => {
    if (callState.id !== callId) return;
    stopRingback();
    if (reason !== 'bot') toast(reason === 'declined' ? 'Panggilan ditolak' : 'Panggilan tidak dapat diterima');
    if (reason === 'declined') logCallEnd('declined');
    cleanupCall();
  });
  socket.on('call:unavailable', ({ callId }) => {
    if (callState.id !== callId) return;
    stopRingback();
    toast('Pengguna sedang tidak online 📵');
    logCallEnd('missed');
    cleanupCall();
  });
  socket.on('call:busy', ({ callId }) => {
    if (callState.id !== callId) return;
    stopRingback();
    toast('Pengguna sedang dalam panggilan lain');
    cleanupCall();
  });
  socket.on('call:ended', ({ callId }) => {
    if (callState.id !== callId) return;
    toast('Panggilan berakhir');
    cleanupCall();
  });
}

/* ============================================================
   DAFTAR CHAT
   ============================================================ */
async function loadChats() {
  try {
    const res = await api('/api/chats');
    state.chats = res.chats;
    for (const c of res.chats) state.users[c.peer.id] = c.peer;
    renderChatList();
    notifyUnread();
  } catch (e) { console.error(e); }
}

function getChat(peerId) { return state.chats.find(c => c.peer.id === peerId); }
function getChatPeer(peerId) { const c = getChat(peerId); return c ? c.peer : state.users[peerId]; }

function upsertChatAfterMessage(peerId, peerInfo, msg, newUnread) {
  let chat = getChat(peerId);
  if (!chat) {
    const peer = state.users[peerId] || peerInfo || { id: peerId, name: 'Tidak dikenal', number: '', color: '#8696a0' };
    chat = { peer, lastMessage: null, unread: 0 };
    state.users[peerId] = chat.peer = peer;
    state.chats.unshift(chat);
  }
  chat.lastMessage = msg;
  chat.unread = newUnread === null ? (chat.unread || 0) + 1 : newUnread;
  state.chats.sort((a, b) => ((b.lastMessage && b.lastMessage.ts) || 0) - ((a.lastMessage && a.lastMessage.ts) || 0));
  renderChatList();
}

function bumpUnread(peerId) {
  const c = getChat(peerId);
  if (c) { c.unread = (c.unread || 0) + 1; renderChatList(); notifyUnread(); }
}

function previewText(chat) {
  const m = chat.lastMessage;
  if (!m) return { html: '<span>Mulai percakapan 👋</span>' };
  let body = '';
  if (m.type === 'text') body = esc(m.content);
  else if (m.type === 'image') body = '📷 Foto';
  else if (m.type === 'audio') body = '🎤 Pesan suara' + (m.meta && m.meta.duration ? ' (' + fmtDur(m.meta.duration) + ')' : '');
  else if (m.type === 'file') body = '📎 ' + esc((m.meta && m.meta.name) || 'Dokumen');
  else if (m.type === 'call') body = (m.meta && m.meta.callType === 'video' ? '📹' : '📞') + ' ' + callLabel(m, m.from === state.me.id);
  const ticks = m.from === state.me.id ? tickSvg(m.status, true) : '';
  return { html: ticks + '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + body + '</span>' };
}

function renderChatList() {
  const q = ($('#search-input').value || '').toLowerCase();
  const box = $('#chat-list');
  box.innerHTML = '';
  const list = state.chats.filter(c =>
    !q || c.peer.name.toLowerCase().includes(q) || String(c.peer.number).includes(q));
  if (!list.length) {
    box.innerHTML = '<div class="empty-list">' +
      (q ? 'Tidak ada chat yang cocok 🔍' :
        'Belum ada chat.<br>Tekan ikon ✎ di kanan atas untuk menambahkan teman dengan nomor Mensaje mereka.') +
      '</div>';
    return;
  }
  for (const c of list) {
    const el = document.createElement('div');
    el.className = 'chat-item' + (state.activePeer === c.peer.id ? ' active' : '');
    const time = c.lastMessage ? listTime(c.lastMessage.ts) : '';
    el.innerHTML =
      '<div class="avatar' + (c.peer.special ? ' vip' : '') + '" style="background:' + (c.peer.color || '#8696a0') + '">' + (c.peer.isBot ? '🤖' : esc(initials(c.peer.name))) + '</div>' +
      '<div class="chat-item-body">' +
      '<div class="chat-item-top"><div class="chat-item-name">' + nameHtml(c.peer) + '</div>' +
      '<div class="chat-item-time' + (c.unread ? ' unread' : '') + '">' + time + '</div></div>' +
      '<div class="chat-item-bottom"><div class="chat-item-preview">' +
      (state.typing[c.peer.id] ? '<span class="typing-text">mengetik…</span>' : previewText(c).html) +
      '</div>' + (c.unread ? '<div class="badge-unread">' + (c.unread > 99 ? '99+' : c.unread) + '</div>' : '') +
      '</div></div>';
    el.onclick = () => openChat(c.peer.id);
    box.appendChild(el);
  }
}

function totalUnread() { return state.chats.reduce((a, c) => a + (c.unread || 0), 0); }
function notifyUnread() {
  const n = totalUnread();
  document.title = n ? '(' + (n > 99 ? '99+' : n) + ') Mensaje' : 'Mensaje';
}

/* ============================================================
   JENDELA CHAT
   ============================================================ */
async function openChat(peerId) {
  state.activePeer = peerId;
  const peer = getChatPeer(peerId) || state.users[peerId];
  if (!peer) return;
  $('#chat-empty').classList.add('hidden');
  $('#chat-window').classList.remove('hidden');
  $('#chat-area').classList.add('open');
  setAvatar($('#chat-peer-avatar'), peer);
  $('#chat-peer-name').innerHTML = nameHtml(peer);

  const chat = getChat(peerId);
  if (chat) chat.unread = 0;
  await ensureMessages(peerId);
  renderMessages(peerId);
  updateHeaderStatus();
  markRead(peerId);
  renderChatList();
  notifyUnread();
  $('#msg-input').focus();
  if (!peer.isBot && state.socket) {
    state.socket.emit('presence:get', { userId: peerId }, (p) => {
      if (p) { peer.online = p.online; peer.lastSeen = p.lastSeen; if (state.activePeer === peerId) updateHeaderStatus(); }
    });
  }
}

async function ensureMessages(peerId, force) {
  if (state.loadedMsgs[peerId] && !force) return;
  try {
    const res = await api('/api/messages/' + encodeURIComponent(peerId));
    state.messages[peerId] = res.messages;
    state.loadedMsgs[peerId] = true;
  } catch (e) { console.error(e); }
}

function markRead(peerId) {
  if (!state.socket) return;
  const need = (state.messages[peerId] || []).some(m => m.to === state.me.id && m.status !== 'read');
  if (need) state.socket.emit('messages:read', { peerId });
}

function updateHeaderStatus() {
  const peer = getChatPeer(state.activePeer);
  if (!peer) return;
  const el = $('#chat-peer-status');
  if (state.typing[peer.id]) { el.textContent = 'mengetik…'; el.classList.add('online'); return; }
  if (peer.isBot) { el.textContent = 'online • asisten resmi'; el.classList.add('online'); return; }
  if (peer.online) { el.textContent = 'online'; el.classList.add('online'); return; }
  el.textContent = lastSeenText(peer.lastSeen);
  el.classList.remove('online');
}

function renderMessages(peerId) {
  const box = $('#messages');
  box.innerHTML = '';
  const list = state.messages[peerId] || [];
  let lastDay = null;
  for (const m of list) {
    const dl = dayLabel(m.ts);
    if (dl !== lastDay) {
      lastDay = dl;
      const sep = document.createElement('div');
      sep.className = 'date-sep';
      sep.innerHTML = '<span>' + dl + '</span>';
      box.appendChild(sep);
    }
    box.appendChild(buildMsgEl(m));
  }
  updateTypingBubble();
  scrollBottom(false);
}

function appendMessageToView(msg) {
  const box = $('#messages');
  if (!box || $('#chat-window').classList.contains('hidden')) return;
  const rows = $$('.msg-row', box);
  const last = rows.length ? rows[rows.length - 1] : null;
  let needSep = true;
  if (last) {
    const seps = $$('.date-sep', box);
    const lastSep = seps.length ? seps[seps.length - 1].textContent.trim() : null;
    const prevMsg = (state.messages[state.activePeer] || []).filter(m => m.id !== msg.id);
    const prev = prevMsg.filter(m2 => m2.ts < msg.ts).slice(-1)[0];
    needSep = !prev || dayLabel(prev.ts) !== dayLabel(msg.ts);
  } else needSep = true;
  if (needSep) {
    const sep = document.createElement('div');
    sep.className = 'date-sep';
    sep.innerHTML = '<span>' + dayLabel(msg.ts) + '</span>';
    box.appendChild(sep);
  }
  updateTypingBubble(true);
  box.appendChild(buildMsgEl(msg));
  updateTypingBubble();
  scrollBottom(true);
}

function scrollBottom(smooth) {
  const box = $('#messages');
  box.scrollTo({ top: box.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
}

/* ---------- elemen pesan ---------- */
const TICK_SINGLE = '<svg viewBox="0 0 16 15"><path fill="#8696a0" d="M15.01 3.316l-.478-.372a.365.365 0 0 0-.51.063L8.666 9.879a.32.32 0 0 1-.484.033l-.358-.325a.319.319 0 0 0-.484.032l-.378.483a.418.418 0 0 0 .036.541l1.32 1.266c.143.14.361.125.484-.033l6.272-8.048a.366.366 0 0 0-.064-.512z"/></svg>';
const TICK_DOUBLE = '<svg viewBox="0 0 16 15"><path fill="#8696a0" d="M15.01 3.316l-.478-.372a.365.365 0 0 0-.51.063L8.666 9.879a.32.32 0 0 1-.484.033l-.358-.325a.319.319 0 0 0-.484.032l-.378.483a.418.418 0 0 0 .036.541l1.32 1.266c.143.14.361.125.484-.033l6.272-8.048a.366.366 0 0 0-.064-.512zm-4.1 0l-.478-.372a.365.365 0 0 0-.51.063L4.566 9.879a.32.32 0 0 1-.484.033L1.892 7.77a.366.366 0 0 0-.516.005l-.423.433a.364.364 0 0 0 .006.514l3.255 3.185c.143.14.361.125.484-.033l6.272-8.048a.365.365 0 0 0-.063-.51z"/></svg>';
const TICK_CLOCK = '<svg viewBox="0 0 16 16" width="13" height="13"><path fill="#8696a0" d="M8 1.5A6.5 6.5 0 1 0 8 14.5 6.5 6.5 0 0 0 8 1.5zm0 11.667A5.173 5.173 0 1 1 8 2.833a5.173 5.173 0 0 1 0 10.334zM8.65 4H7.35v4.333l3.25 1.95.65-1.083-2.6-1.567z"/></svg>';

function tickSvg(status, forPreview) {
  if (status === 'sending') return '<span class="ticks">' + TICK_CLOCK + '</span>';
  if (status === 'sent') return '<span class="ticks">' + TICK_SINGLE + '</span>';
  const svg = TICK_DOUBLE;
  return '<span class="ticks' + (status === 'read' ? ' read' : '') + '">' + svg + '</span>';
}

function updateTickEl(peerId, msgId, status) {
  if (state.activePeer !== peerId) return;
  const row = $('.msg-row[data-id="' + msgId + '"]');
  if (!row) return;
  const t = $('.ticks', row);
  if (t) t.outerHTML = tickSvg(status);
}

const audioPlayers = {};

function callLabel(m, mine) {
  const meta = m.meta || {};
  const typeTxt = meta.callType === 'video' ? 'video' : 'suara';
  if (meta.outcome === 'missed') return mine ? 'Panggilan ' + typeTxt + ' tak terjawab' : 'Panggilan tak terjawab';
  if (meta.outcome === 'declined') return 'Panggilan ditolak';
  if (meta.outcome === 'failed') return 'Panggilan gagal';
  return 'Panggilan ' + typeTxt;
}

function buildMsgEl(m) {
  const mine = m.from === state.me.id;
  const row = document.createElement('div');
  row.className = 'msg-row ' + (mine ? 'out' : 'in');
  row.dataset.id = m.id;
  const b = document.createElement('div');
  b.className = 'msg';

  if (m.type === 'image') {
    b.classList.add('has-media');
    const img = document.createElement('img');
    img.className = 'msg-img'; img.src = m.content; img.alt = (m.meta && m.meta.name) || 'foto';
    img.onclick = () => { $('#lightbox-img').src = m.content; $('#lightbox').classList.remove('hidden'); };
    img.onload = () => scrollBottom(false);
    b.appendChild(img);
  } else if (m.type === 'file') {
    b.classList.add('has-media');
    const meta = m.meta || {};
    const ext = ((meta.name || '').split('.').pop() || 'FILE').toUpperCase().slice(0, 5);
    b.innerHTML =
      '<a class="msg-file" href="' + esc(m.content) + '" download="' + esc(meta.name || 'file') + '">' +
      '<div class="msg-file-icon">' + esc(ext) + '</div>' +
      '<div><div class="msg-file-name">' + esc(meta.name || 'Dokumen') + '</div>' +
      '<div class="msg-file-size">' + fmtSize(meta.size || 0) + '</div></div></a>';
  } else if (m.type === 'audio') {
    b.classList.add('has-media');
    const dur = (m.meta && m.meta.duration) || 0;
    b.innerHTML =
      '<div class="msg-audio">' +
      '<button class="audio-play" type="button"><svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" class="play-shape" d="M8 5v14l11-7z"/></svg></button>' +
      '<div class="audio-track"><input class="audio-progress" type="range" min="0" max="100" value="0">' +
      '<div class="audio-time"><span class="cur">0:00</span><span>' + fmtDur(dur) + '</span></div></div></div>';
    const btn = $('.audio-play', b), range = $('.audio-progress', b), cur = $('.audio-time .cur', b), shape = $('.play-shape', b);
    btn.onclick = () => {
      let p = audioPlayers[m.id];
      if (!p) {
        p = audioPlayers[m.id] = { audio: new Audio(m.content), playing: false };
        p.audio.addEventListener('timeupdate', () => {
          const a = p.audio;
          range.value = a.duration ? (a.currentTime / a.duration) * 100 : 0;
          cur.textContent = fmtDur(Math.floor(a.currentTime));
        });
        p.audio.addEventListener('ended', () => { shape.setAttribute('d', 'M8 5v14l11-7z'); p.playing = false; range.value = 0; cur.textContent = '0:00'; });
        range.addEventListener('input', () => { if (p.audio.duration) p.audio.currentTime = (range.value / 100) * p.audio.duration; });
      }
      if (p.playing) { p.audio.pause(); shape.setAttribute('d', 'M8 5v14l11-7z'); p.playing = false; }
      else {
        for (const k in audioPlayers) if (audioPlayers[k].playing) { audioPlayers[k].audio.pause(); audioPlayers[k].playing = false; }
        $$('.play-shape').forEach(s => s.setAttribute('d', 'M8 5v14l11-7z'));
        p.audio.play().catch(() => toast('Tidak bisa memutar audio'));
        shape.setAttribute('d', 'M6 5h4v14H6zM14 5h4v14h-4z'); p.playing = true;
      }
    };
  } else if (m.type === 'call') {
    const meta = m.meta || {};
    const missed = meta.outcome === 'missed' || meta.outcome === 'declined' || meta.outcome === 'failed';
    b.classList.add('has-media');
    b.innerHTML =
      '<div class="msg-call' + (missed ? ' missed' : '') + '">' +
      '<div class="call-ico">' + (meta.callType === 'video'
        ? '<svg viewBox="0 0 24 24" width="19" height="19"><path fill="currentColor" d="M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 1-.45 1-1v-3.5l4 4v-11l-4 4z"/></svg>'
        : '<svg viewBox="0 0 24 24" width="18" height="18"><path fill="currentColor" d="M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 1.02l-2.2 2.2z"/></svg>') +
      '</div><div><div class="call-label">' + callLabel(m, mine) + '</div>' +
      '<div class="call-sub">' + (meta.outcome === 'ended' && meta.duration ? fmtDur(meta.duration) + ' • ' : '') + fmtTime(m.ts) + '</div></div></div>';
  } else {
    b.innerHTML = '<span>' + fmtText(m.content) + '</span>';
  }

  const meta = document.createElement('span');
  meta.className = 'msg-meta';
  meta.innerHTML = fmtTime(m.ts) + (mine ? tickSvg(m.status) : '');
  b.appendChild(meta);
  row.appendChild(b);
  return row;
}

/* ---------- indikator mengetik ---------- */
function updateTypingBubble(removeOnly) {
  const box = $('#messages');
  const old = $('.msg-row.typing-row', box);
  if (old) old.remove();
  if (removeOnly) return;
  if (!state.activePeer || !state.typing[state.activePeer]) return;
  const row = document.createElement('div');
  row.className = 'msg-row in typing-row';
  row.innerHTML = '<div class="msg"><span class="typing-bubble"><i></i><i></i><i></i></span></div>';
  box.appendChild(row);
  scrollBottom(true);
}

/* ---------- kirim pesan ---------- */
let typingSent = false;
let typingStopT = null;
function emitTyping() {
  if (!state.socket || !state.activePeer) return;
  if (!typingSent) { state.socket.emit('typing', { toId: state.activePeer, typing: true }); typingSent = true; }
  clearTimeout(typingStopT);
  typingStopT = setTimeout(() => {
    typingSent = false;
    state.socket.emit('typing', { toId: state.activePeer, typing: false });
  }, 2500);
}
function stopTypingNow() {
  if (typingSent && state.socket && state.activePeer)
    state.socket.emit('typing', { toId: state.activePeer, typing: false });
  typingSent = false; clearTimeout(typingStopT);
}

function sendCurrentText() {
  const inp = $('#msg-input');
  const text = inp.value.trim();
  if (!text || !state.activePeer) return;
  inp.value = '';
  $('#btn-send').classList.add('hidden');
  $('#btn-mic').classList.remove('hidden');
  stopTypingNow();
  sendMessage({ type: 'text', content: text });
  playSend();
}

function sendMessage({ type, content, meta }) {
  const peerId = state.activePeer;
  if (!peerId) return;
  const tmpId = 'tmp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const optimistic = { id: tmpId, from: state.me.id, to: peerId, type, content, meta, status: 'sending', ts: Date.now() };
  (state.messages[peerId] = state.messages[peerId] || []).push(optimistic);
  upsertChatAfterMessage(peerId, null, optimistic, 0);
  appendMessageToView(optimistic);
  state.socket.emit('message:send', { toId: peerId, type, content, meta }, (res) => {
    const list = state.messages[peerId] || [];
    const i = list.findIndex(m => m.id === tmpId);
    if (res && res.error) {
      if (i >= 0) list.splice(i, 1);
      const row = $('.msg-row[data-id="' + tmpId + '"]');
      if (row) row.remove();
      toast(res.error);
      return;
    }
    if (i >= 0) list[i] = res.msg;
    upsertChatAfterMessage(peerId, null, res.msg, 0);
    const row = $('.msg-row[data-id="' + tmpId + '"]');
    if (row) { row.dataset.id = res.msg.id; const t = $('.ticks', row); if (t) t.outerHTML = tickSvg(res.msg.status); }
  });
}

/* ---------- lampiran (gambar/dokumen) ---------- */
async function onFilePicked(e) {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  if (f.size > 25 * 1024 * 1024) return toast('File terlalu besar (maks 25 MB)');
  toast('Mengunggah ' + f.name + '…', 4000);
  try {
    const fd = new FormData();
    fd.append('file', f);
    const up = await api('/api/upload', { method: 'POST', body: fd });
    const isImg = /^image\//.test(f.type) && /\.(png|jpe?g|gif|webp|bmp)$/i.test(up.url);
    sendMessage({ type: isImg ? 'image' : 'file', content: up.url, meta: { name: up.name, size: up.size, mime: up.mime } });
    playSend();
  } catch (err) { toast('Gagal mengunggah: ' + err.message); }
}

/* ---------- pesan suara ---------- */
let recState = null;
async function startRecording() {
  if (recState) return;
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (e) { return toast('Mikrofon tidak diizinkan. Izinkan akses mikrofon dulu ya 🎤'); }
  const rec = new MediaRecorder(stream);
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  recState = { rec, stream, chunks, seconds: 0, cancelled: false };
  recState.int = setInterval(() => {
    recState.seconds++;
    $('#rec-timer').textContent = fmtDur(recState.seconds);
    if (recState.seconds >= 120) stopRecording(true);
  }, 1000);
  rec.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    const rs = recState; recState = null;
    $('#record-bar').classList.add('hidden');
    $('#msg-input').closest('.compose-bar').classList.remove('hidden');
    if (rs.cancelled) return;
    const blob = new Blob(rs.chunks, { type: rec.mimeType || 'audio/webm' });
    if (rs.seconds < 1) return toast('Pesan suara terlalu pendek');
    const ext = (rec.mimeType || '').includes('mp4') ? 'm4a' : (rec.mimeType || '').includes('ogg') ? 'ogg' : 'webm';
    try {
      const fd = new FormData();
      fd.append('file', new File([blob], 'pesan-suara.' + ext, { type: blob.type }));
      const up = await api('/api/upload', { method: 'POST', body: fd });
      sendMessage({ type: 'audio', content: up.url, meta: { name: up.name, size: up.size, mime: up.mime, duration: rs.seconds } });
      playSend();
    } catch (err) { toast('Gagal mengirim pesan suara'); }
  };
  rec.start();
  $('#msg-input').closest('.compose-bar').classList.add('hidden');
  $('#record-bar').classList.remove('hidden');
  $('#rec-timer').textContent = '0:00';
}
function stopRecording(send) {
  if (!recState) return;
  recState.cancelled = !send;
  clearInterval(recState.int);
  try { recState.rec.stop(); } catch (e) { }
}

/* ---------- emoji ---------- */
const EMOJIS = '😀 😁 😂 🤣 😃 😄 😅 😆 😉 😊 😋 😎 😍 🥰 😘 😗 😙 😚 🙂 🤗 🤔 🤨 😐 😑 😶 🙄 😏 😣 😥 😮 🤐 😯 😪 😫 🥱 😴 😌 😛 😜 😝 🤤 😒 😓 😔 😕 🙃 🤑 😲 🙁 😖 😞 😟 😤 😢 😭 😦 😧 😨 😩 🤯 😬 😰 😱 🥵 🥶 😳 🤪 😵 🥴 😠 😡 🤬 🤢 🤮 🥳 🥺 🤠 🤡 🤥 🤫 🤭 🧐 🤓 😈 👿 👍 👎 👏 🙌 🙏 💪 🤝 ✌️ 🤞 👌 🤙 👋 ✋ 🖐️ ❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 💯 🔥 ✨ 🎉 🎂 🎁 🌹 💐 ⚽ 🏀 🍕 🍔 ☕ 🎵 📷 📞 ✈️ 🚗 ⏰ ✅ ❌ ⚠️'.split(' ');
function buildEmojiPicker() {
  const p = $('#emoji-picker');
  p.innerHTML = '';
  for (const em of EMOJIS) {
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = em;
    b.onclick = (e) => {
      e.stopPropagation();
      const inp = $('#msg-input');
      const s = inp.selectionStart || inp.value.length;
      inp.value = inp.value.slice(0, s) + em + inp.value.slice(inp.selectionEnd || s);
      inp.dispatchEvent(new Event('input'));
      inp.focus();
      inp.selectionStart = inp.selectionEnd = s + em.length;
    };
    p.appendChild(b);
  }
  document.addEventListener('click', (e) => {
    if (!p.classList.contains('hidden') && !e.target.closest('.emoji-wrap')) p.classList.add('hidden');
  });
}
function toggleEmojiPicker() { $('#emoji-picker').classList.toggle('hidden'); audioCtx(); }

/* ============================================================
   PANEL SAMPING (chat baru & profil)
   ============================================================ */
async function openNewChatPanel() {
  $('#new-chat-panel').classList.remove('hidden');
  $('#profile-panel').classList.add('hidden');
  $('#find-result').innerHTML = '';
  $('#add-number-input').value = '';
  const box = $('#contact-list');
  box.innerHTML = '<div class="empty-list">Memuat…</div>';
  try {
    const res = await api('/api/contacts');
    box.innerHTML = '';
    if (!res.contacts.length) box.innerHTML = '<div class="empty-list">Belum ada kontak.<br>Cari dengan nomor 8 digit di atas.</div>';
    for (const u of res.contacts) box.appendChild(contactItem(u));
  } catch (e) { box.innerHTML = '<div class="empty-list">Gagal memuat kontak</div>'; }
}

function contactItem(u) {
  const el = document.createElement('div');
  el.className = 'contact-item';
  el.innerHTML = '<div class="avatar' + (u.special ? ' vip' : '') + '" style="background:' + (u.color || '#8696a0') + '">' + (u.isBot ? '🤖' : esc(initials(u.name))) + '</div>' +
    '<div><div style="font-size:15.5px">' + nameHtml(u) + '</div>' +
    '<div class="num">' + (u.isBot ? 'Asisten resmi Mensaje' : fmtNumber(u.number) + ' • ' + countryText(u.country)) + '</div></div>';
  el.onclick = () => { $('#new-chat-panel').classList.add('hidden'); openChatWith(u); };
  return el;
}

function countryText(code) {
  const c = COUNTRY_MAP[code];
  return c ? c.flag + ' ' + c.name : (code || '');
}

async function findNumber() {
  const n = $('#add-number-input').value.trim();
  const box = $('#find-result');
  if (!/^\d{4,15}$/.test(n)) { box.innerHTML = '<div class="find-error">Nomor harus 4–15 digit angka.</div>'; return; }
  box.innerHTML = '<div class="find-error" style="color:#667781">Mencari…</div>';
  try {
    const res = await api('/api/users/by-number/' + n);
    box.innerHTML = '';
    const card = document.createElement('div');
    card.className = 'find-card';
    card.innerHTML = '<div class="avatar' + (res.user.special ? ' vip' : '') + '" style="background:' + (res.user.color || '#8696a0') + '">' + esc(initials(res.user.name)) + '</div>' +
      '<div><div style="font-size:15.5px;font-weight:600">' + nameHtml(res.user) + '</div>' +
      '<div class="num">' + fmtNumber(res.user.number) + ' • ' + countryText(res.user.country) + '</div></div>';
    card.onclick = async () => {
      try { await api('/api/contacts/add', { method: 'POST', body: { userId: res.user.id } }); } catch (e) { }
      $('#new-chat-panel').classList.add('hidden');
      openChatWith(res.user);
    };
    box.appendChild(card);
  } catch (err) {
    box.innerHTML = '<div class="find-error">' + esc(err.message) + '</div>';
  }
}

function openChatWith(u) {
  state.users[u.id] = u;
  if (!getChat(u.id)) {
    state.chats.unshift({ peer: u, lastMessage: null, unread: 0 });
    renderChatList();
  }
  openChat(u.id);
}

function openProfilePanel() {
  $('#profile-panel').classList.remove('hidden');
  $('#new-chat-panel').classList.add('hidden');
  setAvatar($('#profile-avatar'), state.me);
  $('#profile-name').innerHTML = nameHtml(state.me);
  $('#profile-username').textContent = '@' + state.me.username;
  $('#profile-number').textContent = fmtNumber(state.me.number);
  $('#profile-country').textContent = countryText(state.me.country);
}

/* ============================================================
   PANGGILAN SUARA & VIDEO (WebRTC)
   ============================================================ */
const RTC_CONFIG = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] };

const callState = {
  id: null, peer: null, type: 'voice', dir: null,
  pc: null, stream: null,
  active: false, seconds: 0, dtInt: null, timeout: null,
  muted: false, camOff: false
};
let incomingCall = null;

function callPeerInfo() { return callState.peer || (incomingCall && incomingCall.from); }

async function startCall(type) {
  if (!state.activePeer) return toast('Buka chat dulu untuk menelepon');
  if (callState.id || incomingCall) return toast('Kamu sedang dalam panggilan');
  const peer = getChatPeer(state.activePeer);
  if (!peer) return;

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: type === 'video' ? { width: { ideal: 960 }, height: { ideal: 540 } } : false
    });
  } catch (e) {
    return toast((type === 'video' ? 'Kamera/mikrofon' : 'Mikrofon') + ' tidak diizinkan. Izinkan akses dulu ya 🎙️');
  }

  callState.id = 'call_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  callState.peer = peer; callState.type = type; callState.dir = 'out';
  callState.stream = stream;

  setupPeerConnection();
  stream.getTracks().forEach(t => callState.pc.addTrack(t, stream));

  showCallOverlay('Berdering…');
  startRingback();
  callState.timeout = setTimeout(() => {
    if (!callState.active) {
      toast('Tidak ada jawaban');
      logCallEnd('missed');
      cleanupCall();
    }
  }, 45000);

  try {
    await callState.pc.setLocalDescription(await callState.pc.createOffer());
    state.socket.emit('call:offer', { toId: peer.id, callType: type, sdp: callState.pc.localDescription, callId: callState.id });
  } catch (e) {
    toast('Gagal memulai panggilan');
    logCallEnd('failed');
    cleanupCall();
  }
}

function setupPeerConnection() {
  const pc = new RTCPeerConnection(RTC_CONFIG);
  callState.pc = pc;
  pc.onicecandidate = (e) => {
    if (e.candidate && callState.peer)
      state.socket.emit('call:ice', { toId: callState.peer.id, callId: callState.id, candidate: e.candidate });
  };
  pc.ontrack = (e) => {
    const v = $('#remote-video');
    if (e.streams && e.streams[0]) v.srcObject = e.streams[0];
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      toast('Koneksi panggilan gagal 😞');
      logCallEnd('failed');
      cleanupCall();
    }
  };
}

function showCallOverlay(statusText) {
  const o = $('#call-overlay');
  o.classList.remove('hidden');
  const peer = callPeerInfo();
  setAvatar($('#call-avatar'), peer);
  $('#call-name').innerHTML = nameHtml(peer);
  $('#call-status').textContent = statusText;
  const isVideo = callState.type === 'video';
  $('#remote-video').style.display = isVideo ? 'block' : 'none';
  $('#local-video').style.display = 'none';
  $$('.video-only-ctl').forEach(b => b.style.display = isVideo ? 'inline-flex' : 'none');
  if (isVideo && callState.stream) {
    const lv = $('#local-video');
    lv.srcObject = callState.stream;
    lv.style.display = 'block';
  }
}

function callConnected() {
  callState.active = true;
  clearTimeout(callState.timeout);
  stopRingback(); stopRing();
  callState.seconds = 0;
  $('#call-status').textContent = '0:00';
  callState.dtInt = setInterval(() => {
    callState.seconds++;
    $('#call-status').textContent = fmtDur(callState.seconds);
  }, 1000);
  if (callState.type === 'video') $('.call-top').style.opacity = '.95';
}

async function onIncomingCall({ fromId, from, callType, sdp, callId }) {
  if (callState.id) {
    state.socket.emit('call:reject', { toId: fromId, callId });
    return;
  }
  state.users[fromId] = from;
  incomingCall = { fromId, from, callType, sdp, callId };
  setAvatar($('#incoming-avatar'), from);
  $('#incoming-name').innerHTML = nameHtml(from);
  $('#incoming-type').textContent = callType === 'video' ? '📹 Panggilan video masuk' : '📞 Panggilan suara masuk';
  $('#incoming-call').classList.remove('hidden');
  startRing();
}

async function acceptCall() {
  const inc = incomingCall;
  if (!inc) return;
  stopRing();
  $('#incoming-call').classList.add('hidden');
  incomingCall = null;

  callState.id = inc.callId;
  callState.peer = inc.from;
  callState.type = inc.callType;
  callState.dir = 'in';

  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: inc.callType === 'video' ? { width: { ideal: 960 }, height: { ideal: 540 } } : false
    });
  } catch (e) {
    toast('Kamera/mikrofon tidak diizinkan');
    state.socket.emit('call:reject', { toId: inc.fromId, callId: inc.callId });
    cleanupCall();
    return;
  }
  callState.stream = stream;
  setupPeerConnection();
  stream.getTracks().forEach(t => callState.pc.addTrack(t, stream));
  try {
    await callState.pc.setRemoteDescription(inc.sdp);
    const ans = await callState.pc.createAnswer();
    await callState.pc.setLocalDescription(ans);
    state.socket.emit('call:answer', { toId: inc.fromId, callId: inc.callId, sdp: callState.pc.localDescription });
    showCallOverlay('0:00');
    callConnected();
  } catch (e) {
    toast('Gagal menjawab panggilan');
    state.socket.emit('call:reject', { toId: inc.fromId, callId: inc.callId });
    cleanupCall();
  }
}

function declineCall() {
  if (!incomingCall) return;
  stopRing();
  state.socket.emit('call:reject', { toId: incomingCall.fromId, callId: incomingCall.callId });
  incomingCall = null;
  $('#incoming-call').classList.add('hidden');
}

async function onCallAnswered({ callId, sdp }) {
  if (callState.id !== callId || !callState.pc) return;
  try {
    await callState.pc.setRemoteDescription(sdp);
    callConnected();
  } catch (e) {
    toast('Panggilan gagal tersambung');
    logCallEnd('failed');
    cleanupCall();
  }
}

function toggleMute() {
  if (!callState.stream) return;
  callState.muted = !callState.muted;
  callState.stream.getAudioTracks().forEach(t => t.enabled = !callState.muted);
  $('#btn-call-mute').classList.toggle('active-off', callState.muted);
}
function toggleCamera() {
  if (!callState.stream) return;
  callState.camOff = !callState.camOff;
  callState.stream.getVideoTracks().forEach(t => t.enabled = !callState.camOff);
  $('#btn-call-camera').classList.toggle('active-off', callState.camOff);
}

function logCallEnd(outcome) {
  if (!callState.id || !callState.peer) return;
  state.socket.emit('call:end', {
    toId: callState.peer.id, callId: callState.id,
    log: { callType: callState.type, duration: callState.active ? callState.seconds : 0, outcome }
  });
}

function endCall(outcome) {
  logCallEnd(outcome);
  cleanupCall();
}

function cleanupCall() {
  clearTimeout(callState.timeout);
  clearInterval(callState.dtInt);
  stopRing(); stopRingback();
  if (callState.pc) { try { callState.pc.close(); } catch (e) { } }
  if (callState.stream) callState.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) { } });
  $('#call-overlay').classList.add('hidden');
  $('#incoming-call').classList.add('hidden');
  const rv = $('#remote-video'), lv = $('#local-video');
  rv.srcObject = null; lv.srcObject = null;
  $('#btn-call-mute').classList.remove('active-off');
  $('#btn-call-camera').classList.remove('active-off');
  Object.assign(callState, {
    id: null, peer: null, type: 'voice', dir: null, pc: null, stream: null,
    active: false, seconds: 0, dtInt: null, timeout: null, muted: false, camOff: false
  });
  incomingCall = null;
}

/* ============================================================
   MULAI
   ============================================================ */
(async function start() {
  initAuth();
  if (state.token) {
    try {
      const res = await api('/api/me');
      state.me = res.user;
      bootstrap();
      return;
    } catch (e) {
      localStorage.removeItem('mensaje_token');
      state.token = null;
    }
  }
  $('#auth-view').classList.remove('hidden');
})();
