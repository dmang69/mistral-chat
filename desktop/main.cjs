const { app, BrowserWindow } = require("electron");
const { spawn } = require("child_process");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const children = [];

function startNode(script, label) {
  const child = spawn("node", [script], { cwd: ROOT, stdio: "inherit", shell: false });
  child.on("error", (err) => console.error(`[${label}] failed to start:`, err.message));
  children.push(child);
}

function startServers() {
  startNode(path.join(ROOT, "connector", "connector.mjs"), "connector");
  startNode(path.join(ROOT, "server.mjs"), "chat");
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1000,
    height: 720,
    title: "Mistral Chat",
    backgroundColor: "#0f1117",
  });
  win.loadURL("http://localhost:3000");
  return win;
}

app.whenReady().then(() => {
  startServers();
  setTimeout(createWindow, 2000);
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  for (const child of children) {
    try {
      child.kill();
    } catch {}
  }
  app.quit();
});
