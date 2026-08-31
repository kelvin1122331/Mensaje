from flask import Flask, request, jsonify, render_template
import os

app = Flask(__name__)

# Simple keyword-based responses for demo
def get_bot_reply(user_msg):
    msg = user_msg.lower()
    if any(word in msg for word in ["hai", "halo", "hallo"]):
        return "Halo! Ada yang bisa saya bantu?"
    if any(word in msg for word in ["bagaimana", "conditions", "how are you"]):
        return "Saya baik-baik saja, terima kasih! Anda apa bisa saya bantu?"
    if any(word in msg for word in ["nama", "siapa"]):
        return "Saya adalah asisten AI bernama Nemotron, dan saya dilatih oleh peneliti NVIDIA."
    if any(word in msg for word in ["terima kasih", "thank you"]):
        return "Sama-sama! Senang bisa membantu."
    if any(word in msg for word in ["pertanyaan", "tanya", "what"]):
        # Very basic fallback
        return "Pertanyaan menarik! Saya saat ini hanya memiliki jawaban sederhana berdasarkan kata kunci."
    # Default fallback
    return "Maaf, saya belum paham tentang itu. Bisakah Anda mengulang atau menanyakan hal lain?"

@app.route("/")
def index():
    return open("index.html").read()

@app.route("/api/chat", methods=["POST"])
def chat():
    data = request.get_json()
    user_msg = data.get("message", "") if data else ""
    reply = get_bot_reply(user_msg)
    return jsonify({"reply": reply})

if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="0.0.0.0", port=port)