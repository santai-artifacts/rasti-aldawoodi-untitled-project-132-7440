const messagesEl = document.getElementById("messages");
const welcomeEl = document.getElementById("welcome");
const form = document.getElementById("chatForm");
const input = document.getElementById("input");
const sendBtn = document.getElementById("sendBtn");
const clearBtn = document.getElementById("clearBtn");

// In-memory conversation state (resets on reload — no persistence layer)
let history = [];
let busy = false;

marked.setOptions({ breaks: true, gfm: true });

function autosize() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 180) + "px";
}
input.addEventListener("input", autosize);

// Enter to send, Shift+Enter for newline
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

// Suggestion chips
document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    input.value = chip.dataset.prompt;
    autosize();
    input.focus();
    form.requestSubmit();
  });
});

clearBtn.addEventListener("click", () => {
  history = [];
  messagesEl.querySelectorAll(".msg, .error").forEach((n) => n.remove());
  if (welcomeEl) welcomeEl.style.display = "";
  input.focus();
});

function hideWelcome() {
  if (welcomeEl) welcomeEl.style.display = "none";
}

function addMessage(role, content) {
  const wrap = document.createElement("div");
  wrap.className = `msg ${role}`;

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = role === "assistant" ? "✦" : "You".charAt(0);

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (role === "assistant") {
    bubble.innerHTML = marked.parse(content);
  } else {
    bubble.textContent = content;
  }

  wrap.append(avatar, bubble);
  messagesEl.appendChild(wrap);
  scrollToBottom();
  return bubble;
}

function addTyping() {
  const wrap = document.createElement("div");
  wrap.className = "msg assistant typing-msg";
  wrap.innerHTML =
    '<div class="avatar">✦</div><div class="bubble"><div class="typing"><span></span><span></span><span></span></div></div>';
  messagesEl.appendChild(wrap);
  scrollToBottom();
  return wrap;
}

function scrollToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

function setBusy(state) {
  busy = state;
  sendBtn.disabled = state;
  input.disabled = state;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text || busy) return;

  hideWelcome();
  addMessage("user", text);
  history.push({ role: "user", content: text });

  input.value = "";
  autosize();
  setBusy(true);

  const typing = addTyping();

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: history }),
    });

    typing.remove();

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || "Request failed.");
    }

    const data = await res.json();
    const reply = data.reply || "…";
    addMessage("assistant", reply);
    history.push({ role: "assistant", content: reply });
  } catch (err) {
    typing.remove();
    const errEl = document.createElement("div");
    errEl.className = "msg assistant";
    errEl.innerHTML =
      '<div class="avatar">✦</div><div class="bubble" style="border-color:#5b2530;color:#ffb4c0;">' +
      (err.message || "Something went wrong.") +
      "</div>";
    messagesEl.appendChild(errEl);
    scrollToBottom();
  } finally {
    setBusy(false);
    input.focus();
  }
});

input.focus();
