import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Mistral } from "@mistralai/mistralai";

const PORT = process.env.PORT || 3000;
const MODEL = "mistral-small-latest";

if (!process.env.MISTRAL_API_KEY) {
  console.error("MISTRAL_API_KEY is not set. Copy .env.example to .env and add your key.");
}

const client = new Mistral({ apiKey: process.env.MISTRAL_API_KEY });

const conversations = new Map();

async function handleChat(req, res) {
  let body;
  try {
    body = JSON.parse(await new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (chunk) => {
        data += chunk;
        if (data.length > 1e6) reject(new Error("payload too large"));
      });
      req.on("end", () => resolve(data));
      req.on("error", reject);
    }));
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "Invalid JSON body" }));
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) {
    res.writeHead(400, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "message is required" }));
  }

  const conversationId = typeof body?.conversationId === "string" ? body.conversationId : crypto.randomUUID();
  const history = conversations.get(conversationId) ?? [];
  history.push({ role: "user", content: message });
  if (history.length > 40) history.splice(0, history.length - 40);

  try {
    const result = await client.chat.complete({
      model: MODEL,
      messages: [
        { role: "system", content: "You are a helpful assistant." },
        ...history,
      ],
    });
    const reply = result.choices?.[0]?.message?.content ?? "";
    history.push({ role: "assistant", content: reply });
    conversations.set(conversationId, history);

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ conversationId, reply }));
  } catch (err) {
    console.error("Mistral API error:", err.message);
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Failed to get a response from Mistral" }));
  }
}

const STATIC_DIR = path.join(process.cwd(), "public");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === "/api/chat" && req.method === "POST") {
    return handleChat(req, res);
  }

  if (req.method !== "GET") {
    res.writeHead(405).end("Method Not Allowed");
    return;
  }

  const relPath = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const filePath = path.normalize(path.join(STATIC_DIR, relPath));
  if (!filePath.startsWith(STATIC_DIR)) {
    res.writeHead(403).end("Forbidden");
    return;
  }

  try {
    const content = await readFile(filePath);
    res.writeHead(200, { "Content-Type": MIME[path.extname(filePath)] ?? "application/octet-stream" });
    res.end(content);
  } catch {
    res.writeHead(404).end("Not Found");
  }
});

server.listen(PORT, () => {
  console.log(`Chat app running at http://localhost:${PORT}`);
});
