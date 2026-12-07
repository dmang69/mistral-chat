import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { Mistral } from "@mistralai/mistralai";

try {
  const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = (m[2] ?? "").replace(/^["']|["']$/g, "");
    }
  }
} catch {}

const PORT = process.env.PORT || 3000;
const MODEL = "mistral-small-latest";
const CONNECTOR_URL = process.env.CONNECTOR_URL || "http://127.0.0.1:8787";
const CONNECTOR_TOKEN = process.env.CONNECTOR_TOKEN || "change-me-local-token";
const MAX_TOOL_ROUNDS = 5;

if (!process.env.MISTRAL_API_KEY) {
  console.error("MISTRAL_API_KEY is not set. Copy .env.example to .env and add your key.");
}

const client = new Mistral({ apiKey: process.env.MISTRAL_API_KEY });

const conversations = new Map();

const TOOLS = [
  {
    type: "function",
    function: {
      name: "list_files",
      description:
        "List the files and folders in a directory on the user's laptop. Use '~' for the user's home directory.",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "Directory path, e.g. '~' or '~/Documents'" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "read_file",
      description: "Read the beginning of a text file on the user's laptop (first 200 KB).",
      parameters: {
        type: "object",
        properties: {
          path: { type: "string", description: "File path, e.g. '~/notes/todo.txt'" },
        },
        required: ["path"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "run_program",
      description:
        "Launch a whitelisted program on the user's laptop. Ask the user before running anything.",
      parameters: {
        type: "object",
        properties: {
          program: {
            type: "string",
            description:
              "One of the whitelisted program names: notepad, calculator, explorer, vscode, file_manager",
          },
          path: { type: "string", description: "Optional path to open the program with" },
        },
        required: ["program"],
      },
    },
  },
];

async function callConnector(endpoint, payload) {
  const res = await fetch(`${CONNECTOR_URL}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-connector-token": CONNECTOR_TOKEN },
    body: JSON.stringify(payload),
  });
  return res.json();
}

async function executeTool(name, args) {
  try {
    if (name === "list_files") return await callConnector("/list", { path: args.path });
    if (name === "read_file") return await callConnector("/read", { path: args.path });
    if (name === "run_program") return await callConnector("/run", { program: args.program, path: args.path });
    return { error: `Unknown tool '${name}'` };
  } catch (err) {
    const cause = err.cause?.code ? ` (${err.cause.code})` : "";
    return {
      error: `Desktop connector unreachable at ${CONNECTOR_URL}${cause}. Start it with: npm run connector`,
    };
  }
}

function summarizeToolResult(name, result) {
  if (result.error) return result.error;
  if (name === "list_files") return `${result.items?.length ?? 0} entries in ${result.path}`;
  if (name === "read_file") {
    return `Read ${result.content?.length ?? 0} chars of ${result.path}${result.truncated ? " (truncated)" : ""}`;
  }
  if (name === "run_program") return `Launched ${result.program} (pid ${result.pid})`;
  return "done";
}

async function runAgent(history) {
  const messages = [
    {
      role: "system",
      content:
        "You are a helpful assistant with access to tools for browsing files and launching whitelisted programs on the user's laptop. " +
        "Use tools when they help answer. Always confirm with the user before running a program. " +
        "Summarize file listings and file contents instead of dumping them verbatim unless asked.",
    },
    ...history,
  ];
  const steps = [];

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const result = await client.chat.complete({ model: MODEL, messages, tools: TOOLS });
    const msg = result.choices?.[0]?.message;
    if (!msg) throw new Error("Empty response from Mistral");

    if (!msg.toolCalls?.length) {
      return { reply: msg.content ?? "", steps };
    }

    messages.push(msg);
    for (const tc of msg.toolCalls) {
      let args = {};
      try {
        args = JSON.parse(tc.function.arguments || "{}");
      } catch {}
      const outcome = await executeTool(tc.function.name, args);
      steps.push({ tool: tc.function.name, args, summary: summarizeToolResult(tc.function.name, outcome) });
      messages.push({
        role: "tool",
        name: tc.function.name,
        content: JSON.stringify(outcome).slice(0, 8000),
        tool_call_id: tc.id,
      });
    }
  }
  return { reply: "I hit the tool-call limit before finishing. Try narrowing the request.", steps };
}

async function handleChat(req, res) {
  let body;
  try {
    body = JSON.parse(
      await new Promise((resolve, reject) => {
        let data = "";
        req.on("data", (chunk) => {
          data += chunk;
          if (data.length > 1e6) reject(new Error("payload too large"));
        });
        req.on("end", () => resolve(data));
        req.on("error", reject);
      })
    );
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "Invalid JSON body" }));
  }

  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!message) {
    res.writeHead(400, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ error: "message is required" }));
  }

  const conversationId =
    typeof body?.conversationId === "string" ? body.conversationId : crypto.randomUUID();
  const history = conversations.get(conversationId) ?? [];
  history.push({ role: "user", content: message });
  if (history.length > 40) history.splice(0, history.length - 40);

  try {
    const { reply, steps } = await runAgent(history);
    history.push({ role: "assistant", content: reply });
    conversations.set(conversationId, history);

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ conversationId, reply, steps }));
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
  console.log(`Desktop connector: ${CONNECTOR_URL}`);
});
