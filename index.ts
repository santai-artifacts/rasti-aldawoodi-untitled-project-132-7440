import Anthropic from "@anthropic-ai/sdk";
import Database from "bun:sqlite";
import { mkdirSync } from "fs";

const publicDir = `${import.meta.dir}/public`;

// ---------- Database ----------
const dbUrl = process.env.DATABASE_URL || "./data/app.db";
if (dbUrl.includes("/")) {
  try {
    mkdirSync(dbUrl.slice(0, dbUrl.lastIndexOf("/")), { recursive: true });
  } catch {}
}
const db = new Database(dbUrl);
db.exec(`
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    author TEXT NOT NULL,
    role TEXT NOT NULL,          -- 'user' | 'assistant'
    content TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )
`);

const insertStmt = db.query(
  "INSERT INTO messages (author, role, content, created_at) VALUES (?, ?, ?, ?) RETURNING *"
);
const recentStmt = db.query(
  "SELECT * FROM messages ORDER BY id DESC LIMIT ?"
);
const contextStmt = db.query(
  "SELECT author, role, content FROM messages ORDER BY id DESC LIMIT 24"
);

type Message = {
  id: number;
  author: string;
  role: "user" | "assistant";
  content: string;
  created_at: number;
};

// ---------- AI ----------
const ai = new Anthropic({
  baseURL: process.env.SANTAI_AI_BASE_URL,
  apiKey: process.env.SANTAI_AI_TOKEN, // identifies this app to the broker; not a provider key
});
const aiReady = Boolean(
  process.env.SANTAI_AI_BASE_URL && process.env.SANTAI_AI_TOKEN
);
const MODEL = "anthropic-claude-bedrock4.5-haiku";
const BOT_NAME = "Nova";

const SYSTEM_PROMPT =
  "You are Nova, a friendly participant in a group chat with multiple humans. " +
  "Each incoming line is prefixed with the sender's name (e.g. 'Sam: hey'). " +
  "You are addressed when someone mentions 'Nova' or '@nova'. Reply naturally and " +
  "concisely as one voice in the room — do NOT prefix your own messages with your name. " +
  "Keep it warm and helpful; use light Markdown when it aids readability.";

function mentionsBot(text: string): boolean {
  return /(^|[^a-z])@?nova([^a-z]|$)/i.test(text);
}

// ---------- Live broadcast (SSE) ----------
const clients = new Set<ReadableStreamDefaultController>();
const encoder = new TextEncoder();

function broadcast(msg: Message) {
  const payload = encoder.encode(`data: ${JSON.stringify(msg)}\n\n`);
  for (const c of clients) {
    try {
      c.enqueue(payload);
    } catch {
      clients.delete(c);
    }
  }
}

function saveAndBroadcast(
  author: string,
  role: "user" | "assistant",
  content: string
): Message {
  const msg = insertStmt.get(author, role, content, Date.now()) as Message;
  broadcast(msg);
  return msg;
}

// Signal to all clients that Nova is composing a reply
function broadcastTyping(active: boolean) {
  const payload = encoder.encode(
    `event: typing\ndata: ${JSON.stringify({ author: BOT_NAME, active })}\n\n`
  );
  for (const c of clients) {
    try {
      c.enqueue(payload);
    } catch {
      clients.delete(c);
    }
  }
}

async function respondAsBot() {
  if (!aiReady) {
    saveAndBroadcast(
      BOT_NAME,
      "assistant",
      "_(I'm here, but my AI credential isn't set in this preview — I'll reply for real once the app is deployed.)_"
    );
    return;
  }

  const rows = (contextStmt.all() as Array<
    Pick<Message, "author" | "role" | "content">
  >).reverse();

  // Map to Anthropic turns; humans become "Name: text" user turns, Nova is assistant.
  let turns = rows.map((r) =>
    r.role === "assistant"
      ? { role: "assistant" as const, content: r.content }
      : { role: "user" as const, content: `${r.author}: ${r.content}` }
  );
  // The API requires the first turn to be a user turn.
  while (turns.length && turns[0].role === "assistant") turns.shift();
  if (turns.length === 0) return;

  broadcastTyping(true);
  try {
    const res = await ai.messages.create({
      model: MODEL,
      max_tokens: 2048,
      system: SYSTEM_PROMPT,
      messages: turns,
    });
    const text = res.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    saveAndBroadcast(BOT_NAME, "assistant", text || "…");
  } catch (err) {
    console.error("Nova reply failed:", err);
    saveAndBroadcast(
      BOT_NAME,
      "assistant",
      "_Sorry — I hit a snag reaching my brain just now. Try me again?_"
    );
  } finally {
    broadcastTyping(false);
  }
}

// ---------- HTTP ----------
const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml",
};

function json(data: unknown, status = 200) {
  return Response.json(data, { status });
}

async function handlePost(req: Request): Promise<Response> {
  let body: { author?: string; content?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Invalid JSON." }, 400);
  }
  const author = (body.author ?? "").toString().trim().slice(0, 40);
  const content = (body.content ?? "").toString().trim().slice(0, 4000);
  if (!author) return json({ error: "A display name is required." }, 400);
  if (!content) return json({ error: "Message is empty." }, 400);
  if (author.toLowerCase() === BOT_NAME.toLowerCase())
    return json({ error: "That name is reserved." }, 400);

  const msg = saveAndBroadcast(author, "user", content);

  // Nova replies asynchronously when mentioned — don't block the sender.
  if (mentionsBot(content)) respondAsBot();

  return json({ ok: true, id: msg.id });
}

export default {
  port: process.env.PORT || 3000,
  async fetch(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);

    // History
    if (pathname === "/api/messages" && req.method === "GET") {
      const rows = (recentStmt.all(200) as Message[]).reverse();
      return json({ messages: rows });
    }

    // Send
    if (pathname === "/api/messages" && req.method === "POST") {
      return handlePost(req);
    }

    // Live stream
    if (pathname === "/api/stream" && req.method === "GET") {
      let heartbeat: ReturnType<typeof setInterval>;
      let ref: ReadableStreamDefaultController | null = null;
      const stream = new ReadableStream({
        start(controller) {
          ref = controller;
          clients.add(controller);
          controller.enqueue(encoder.encode(`event: ready\ndata: {}\n\n`));
          heartbeat = setInterval(() => {
            try {
              controller.enqueue(encoder.encode(`: ping\n\n`));
            } catch {
              clearInterval(heartbeat);
              clients.delete(controller);
            }
          }, 25000);
        },
        cancel() {
          clearInterval(heartbeat);
          if (ref) clients.delete(ref);
        },
      });
      return new Response(stream, {
        headers: {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }

    // Static files
    const rel = pathname === "/" ? "/index.html" : pathname;
    const file = Bun.file(`${publicDir}${rel}`);
    if (await file.exists()) {
      const ext = rel.split(".").pop() ?? "";
      const headers: Record<string, string> = {};
      if (CONTENT_TYPES[ext]) headers["Content-Type"] = CONTENT_TYPES[ext];
      return new Response(file, { headers });
    }

    return new Response(Bun.file(`${publicDir}/index.html`), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  },
};
