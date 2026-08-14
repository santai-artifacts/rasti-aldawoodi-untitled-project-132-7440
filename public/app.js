const messagesEl = document.getElementById("messages");
const emptyState = document.getElementById("emptyState");
const form = document.getElementById("chatForm");
const input = document.getElementById("input");
const sendBtn = document.getElementById("sendBtn");
const joinOverlay = document.getElementById("joinOverlay");
const joinForm = document.getElementById("joinForm");
const nameInput = document.getElementById("nameInput");
const mePill = document.getElementById("mePill");
const meName = document.getElementById("meName");
const meAvatar = document.getElementById("meAvatar");
const connDot = document.getElementById("connDot");
const connText = document.getElementById("connText");
const typingBar = document.getElementById("typingBar");

marked.setOptions({ breaks: true, gfm: true });

let me = "";
let seen = new Set(); // message ids already rendered
let source = null; // EventSource

// Deterministic pleasant color from a name (HSL hue on the wheel)
function colorFor(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  return `hsl(${h}, 68%, 62%)`;
}
function initials(name) {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || "")).toUpperCase() || "?";
}

function setConn(state) {
  // state: 'live' | 'connecting' | 'offline'
  connDot.style.background =
    state === "live" ? "#35d07f" : state === "offline" ? "#e5484d" : "#e0a92a";
  connDot.style.boxShadow =
    state === "live"
      ? "0 0 0 3px rgba(53,208,127,0.18)"
      : state === "offline"
      ? "0 0 0 3px rgba(229,72,77,0.18)"
      : "0 0 0 3px rgba(224,169,42,0.18)";
  connText.textContent =
    state === "live" ? "live" : state === "offline" ? "reconnecting…" : "connecting…";
}

function renderMessage(m) {
  if (seen.has(m.id)) return;
  seen.add(m.id);
  if (emptyState) emptyState.style.display = "none";

  const isBot = m.role === "assistant";
  const isMe = !isBot && m.author === me;

  const wrap = document.createElement("div");
  wrap.className = "msg " + (isBot ? "assistant" : isMe ? "user" : "other");

  const avatar = document.createElement("div");
  avatar.className = "avatar";
  if (isBot) {
    avatar.textContent = "✦";
  } else {
    avatar.textContent = initials(m.author);
    if (!isMe) avatar.style.background = colorFor(m.author);
  }

  const col = document.createElement("div");
  col.className = "bubble-col";

  // Author label (skip for own messages)
  if (!isMe) {
    const label = document.createElement("div");
    label.className = "author-label";
    label.textContent = isBot ? "Nova" : m.author;
    if (isBot) label.classList.add("bot-label");
    else label.style.color = colorFor(m.author);
    col.appendChild(label);
  }

  const bubble = document.createElement("div");
  bubble.className = "bubble";
  if (isBot) bubble.innerHTML = marked.parse(m.content);
  else bubble.textContent = m.content;
  col.appendChild(bubble);

  wrap.append(avatar, col);
  messagesEl.appendChild(wrap);
  scrollToBottom();
}

function scrollToBottom() {
  messagesEl.scrollTop = messagesEl.scrollHeight;
}

async function loadHistory() {
  try {
    const res = await fetch("/api/messages");
    const data = await res.json();
    (data.messages || []).forEach(renderMessage);
  } catch {
    /* stream will backfill nothing, but history is best-effort */
  }
}

function connect() {
  setConn("connecting");
  source = new EventSource("/api/stream");

  source.addEventListener("ready", () => setConn("live"));
  source.onopen = () => setConn("live");

  source.onmessage = (e) => {
    try {
      renderMessage(JSON.parse(e.data));
    } catch {}
  };

  source.addEventListener("typing", (e) => {
    try {
      const { active } = JSON.parse(e.data);
      typingBar.hidden = !active;
      if (active) scrollToBottom();
    } catch {}
  });

  source.onerror = () => {
    setConn("offline");
    // EventSource auto-reconnects; refresh history on next successful open
    if (source.readyState === EventSource.CLOSED) {
      setTimeout(connect, 1500);
    }
  };
}

// ---- Join flow ----
joinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = nameInput.value.trim().slice(0, 40);
  if (!name) return;
  if (name.toLowerCase() === "nova") {
    nameInput.value = "";
    nameInput.placeholder = "That name is reserved — try another";
    return;
  }
  me = name;
  meName.textContent = me;
  meAvatar.textContent = initials(me);
  meAvatar.style.background = colorFor(me);
  mePill.hidden = false;

  joinOverlay.style.opacity = "0";
  setTimeout(() => (joinOverlay.style.display = "none"), 250);

  input.disabled = false;
  sendBtn.disabled = false;
  input.focus();

  await loadHistory();
  connect();
});

// ---- Composer ----
function autosize() {
  input.style.height = "auto";
  input.style.height = Math.min(input.scrollHeight, 160) + "px";
}
input.addEventListener("input", autosize);
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const content = input.value.trim();
  if (!content || !me) return;

  input.value = "";
  autosize();

  try {
    const res = await fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ author: me, content }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      flashError(data.error || "Couldn't send message.");
    }
    // The message renders when it arrives back over the stream (single source of truth).
  } catch {
    flashError("Network error — message not sent.");
  }
  input.focus();
});

function flashError(text) {
  const el = document.createElement("div");
  el.className = "toast";
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add("show"), 10);
  setTimeout(() => {
    el.classList.remove("show");
    setTimeout(() => el.remove(), 300);
  }, 3000);
}

nameInput.focus();
