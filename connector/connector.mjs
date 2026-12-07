import { createServer } from "node:http";
import { readFile, readdir, stat } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const config = JSON.parse(readFileSync(path.join(__dirname, "config.json"), "utf8"));

const PORT = Number(process.env.CONNECTOR_PORT || config.port || 8787);
const TOKEN = process.env.CONNECTOR_TOKEN || config.token;
if (!TOKEN || TOKEN === "change-me-local-token") {
  console.error("Warning: using the default connector token. Set token in connector/config.json before real use.");
}

const HOME = os.homedir();
const expandTilde = (p) => (p === "~" || p.startsWith("~" + path.sep) ? path.join(HOME, p.slice(1)) : p);
const allowedRoots = (config.allowedRoots?.length ? config.allowedRoots : ["~"]).map((p) =>
  path.resolve(expandTilde(p))
);

function isAllowed(p) {
  const resolved = path.resolve(p);
  return allowedRoots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
}

function json(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json" });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
      if (data.length > 1e6) reject(new Error("payload too large"));
    });
    req.on("end", () => resolve(data));
    req.on("error", reject);
  });
}

const MAX_READ_BYTES = 200_000;

const server = createServer(async (req, res) => {
  if (req.headers["x-connector-token"] !== TOKEN) {
    return json(res, 401, { error: "Invalid connector token" });
  }

  let body = {};
  try {
    body = JSON.parse((await readBody(req)) || "{}");
  } catch {
    return json(res, 400, { error: "Invalid JSON body" });
  }

  try {
    if (req.url === "/list" && req.method === "POST") {
      const dir = expandTilde(typeof body.path === "string" && body.path ? body.path : "~");
      if (!isAllowed(dir)) return json(res, 403, { error: `Path is outside allowed roots: ${allowedRoots.join(", ")}` });
      const entries = await readdir(dir, { withFileTypes: true });
      const items = [];
      for (const e of entries.slice(0, 500)) {
        let size = null;
        try {
          if (e.isFile()) size = (await stat(path.join(dir, e.name))).size;
        } catch {}
        items.push({ name: e.name, type: e.isDirectory() ? "directory" : e.isFile() ? "file" : "other", size });
      }
      items.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "directory" ? -1 : 1));
      return json(res, 200, { path: path.resolve(dir), items });
    }

    if (req.url === "/read" && req.method === "POST") {
      const filePath = expandTilde(typeof body.path === "string" ? body.path : "");
      if (!filePath) return json(res, 400, { error: "path is required" });
      if (!isAllowed(filePath)) return json(res, 403, { error: `Path is outside allowed roots: ${allowedRoots.join(", ")}` });
      const info = await stat(filePath);
      if (!info.isFile()) return json(res, 400, { error: "Not a regular file" });
      const content = await readFile(filePath);
      const truncated = content.length > MAX_READ_BYTES;
      return json(res, 200, {
        path: path.resolve(filePath),
        size: info.size,
        truncated,
        content: content.subarray(0, MAX_READ_BYTES).toString("utf8"),
      });
    }

    if (req.url === "/run" && req.method === "POST") {
      const name = typeof body.program === "string" ? body.program : "";
      const entry = config.programs[name];
      if (!entry) {
        return json(res, 400, { error: `Unknown program '${name}'. Available: ${Object.keys(config.programs).join(", ")}` });
      }
      const userPath = typeof body.path === "string" ? expandTilde(body.path) : "";
      const needsPath = entry.args.some((a) => a.includes("${path}"));
      if (needsPath && !userPath) return json(res, 400, { error: `Program '${name}' requires a path` });
      if (userPath && !isAllowed(userPath)) {
        return json(res, 403, { error: `Path is outside allowed roots: ${allowedRoots.join(", ")}` });
      }
      const args = entry.args.map((a) => a.replace("${path}", userPath));
      const child = spawn(entry.command, args, { detached: true, stdio: "ignore" });
      child.unref();
      child.on("error", (err) => console.error(`Failed to launch '${name}':`, err.message));
      return json(res, 200, { ok: true, program: name, command: entry.command, args, pid: child.pid });
    }

    if (req.url === "/health" && req.method === "POST") {
      return json(res, 200, { ok: true, roots: allowedRoots, programs: Object.keys(config.programs) });
    }

    return json(res, 404, { error: "Not found" });
  } catch (err) {
    return json(res, 500, { error: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`Desktop connector on http://127.0.0.1:${PORT} (localhost only)`);
  console.log(`Allowed roots: ${allowedRoots.join(", ")}`);
  console.log(`Programs: ${Object.keys(config.programs).join(", ")}`);
});
