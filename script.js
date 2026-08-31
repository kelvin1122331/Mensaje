/* script.js - Simple AI Chat Client */
const messagesContainer = document.getElementById('messages');
const userInput = document.getElementById('user-input');
const sendBtn = document.getElementById('send-btn');

// Fungsi untuk menambah pesan ke UI
function addMessage(text, sender) {
  const div = document.createElement('div');
  div.className = `message ${sender}`;
  div.textContent = text;
  messagesContainer.appendChild(div);
  messagesContainer.scrollTop = messagesContainer.scrollHeight;
}

// Fungsi mengirim pesan ke "AI"
async function sendMessage() {
  const text = userInput.value.trim();
  if (!text) return;

  // Tambahkan pesan user
  addMessage(text, 'user');
  userInput.value = '';

  // Tampilkan indikator loading sederhana
  const loadingDiv = document.createElement('div');
  loadingDiv.className = 'message bot';
  loadingDiv.textContent = 'AI mengetik...';
  messagesContainer.appendChild(loadingDiv);
  messagesContainer.scrollTop = messagesContainer.scrollHeight;

  try {
    // Ganti dengan endpoint backend Anda atau API AI
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ message: text }),
    });
    const data = await response.json();
    // Hapus baris loading dan gantikan dengan respons AI
    messagesContainer.removeChild(loadingDiv);
    addMessage(data.reply, 'bot');
  } catch (error) {
    messagesContainer.removeChild(loadingDiv);
    addMessage('Maaf, terjadi kesalahan. Coba lagi nanti.', 'bot');
    console.error(error);
  }
}

// Event listener
sendBtn.addEventListener('click', sendMessage);

// Enable Kirim dengan tombol Enter
userInput.addEventListener('keypress', (e) => {
  if (e.key === 'Enter') {
    sendMessage();
  }
});

// Untuk demo: jika tidak ada backend, respons dummy berdasarkan keyword
if ('serviceWorker' in navigator) {
  // opsional: register service worker untuk caching
}