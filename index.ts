import Anthropic from "@anthropic-ai/sdk";

const publicDir = `${import.meta.dir}/public`;

const ai = new Anthropic({
  baseURL: process.env.SANTAI_AI_BASE_URL,
  apiKey: process.env.SANTAI_AI_TOKEN, // identifies this app to the broker; not a provider key
});

const aiReady = Boolean(
  process.env.SANTAI_AI_BASE_URL && process.env.SANTAI_AI_TOKEN
);

const MODEL = "anthropic-claude-bedrock4.5-haiku";

const SYSTEM_PROMPT =
  "You are Nova, a warm, sharp, and genuinely helpful assistant. " +
  "Be concise by default but go deep when asked. Use plain language, " +
  "admit uncertainty, and keep a light, friendly tone. Format answers " +
  "with Markdown when it helps readability.";

type ClientMessage = { role: "user" | "assistant"; content: string };

async function handleChat(req: Request): Promise<Response> {
  let body: { messages?: ClientMessage[] };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const messages = (body.messages ?? [])
    .filter(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim().length > 0
    )
    .slice(-20) // keep recent context bounded
    .map((m) => ({ role: m.role, content: m.content }));

  if (messages.length === 0) {
    return Response.json({ error: "No message provided." }, { status: 400 });
  }

  if (!aiReady) {
    return Response.json(
      {
        error:
          "AI isn't wired up in this preview yet — the assistant credential isn't set here. It'll respond for real once the app is deployed (or the token is added to the preview).",
      },
      { status: 503 }
    );
  }

  try {
    const msg = await ai.messages.create({
      model: MODEL,
      max_tokens: 2048,
      system: SYSTEM_PROMPT,
      messages,
    });
    const text = msg.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    return Response.json({ reply: text || "…" });
  } catch (err) {
    console.error("AI request failed:", err);
    return Response.json(
      { error: "The assistant hit a snag. Please try again." },
      { status: 502 }
    );
  }
}

const CONTENT_TYPES: Record<string, string> = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml",
};

export default {
  port: process.env.PORT || 3000,
  async fetch(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);

    if (pathname === "/api/chat" && req.method === "POST") {
      return handleChat(req);
    }

    // Static files
    const rel = pathname === "/" ? "/index.html" : pathname;
    const filePath = `${publicDir}${rel}`;
    const file = Bun.file(filePath);
    if (await file.exists()) {
      const ext = rel.split(".").pop() ?? "";
      const headers: Record<string, string> = {};
      if (CONTENT_TYPES[ext]) headers["Content-Type"] = CONTENT_TYPES[ext];
      return new Response(file, { headers });
    }

    // SPA fallback
    return new Response(Bun.file(`${publicDir}/index.html`), {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  },
};
