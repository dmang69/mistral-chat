# Mistral Chat + Desktop Connector

Minimal chat web app using the official [Mistral TypeScript SDK](https://github.com/mistralai/client-js) with `mistral-small-latest`, plus a local desktop connector that lets the assistant browse files and launch whitelisted programs on your machine.

## What's inside

| Part | What it does |
|---|---|
| `server.mjs` | Chat server (no framework). Serves the UI and `POST /api/chat`, which calls Mistral with tool-calling |
| `public/index.html` | Chat UI, shows tool activity lines (⚙) before replies |
| `connector/connector.mjs` | Local connector: list files, read files, launch whitelisted programs. **Binds to 127.0.0.1 only**, requires a shared token, and only allows paths under `allowedRoots` (default: your home directory) |
| `desktop/` | Optional Electron launcher: runs both servers and opens the chat in a desktop window |

## Shopify (optional)

The chat can also query your Shopify store (read-only: list products, get product details, list recent orders).

1. In Shopify admin: **Settings → Apps and sales channels → Develop apps → Create an app**
2. Under **Configuration → Admin API integration**, enable `read_products` and `read_orders`, save
3. **Install app** and reveal the Admin API access token (starts with `shpat_`)
4. Put your store domain and token in `.env`:

```bash
SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
SHOPIFY_ADMIN_TOKEN=shpat_xxxxxxxxxxxxxxxx
```

Restart `npm start`, then ask the chat things like "list my products" or "show my 5 most recent orders".

## Setup

```bash
npm install
cp .env.example .env   # then edit .env and paste your Mistral API key
```

Get an API key at https://console.mistral.ai/.

## Run (browser)

```bash
npm start          # chat server on http://localhost:3000
npm run connector  # desktop connector on http://127.0.0.1:8787
```

Run each in its own terminal. The chat works without the connector — file/program tools just report that the connector is offline.

## Run (desktop app, optional)

```bash
npm run desktop
```

This installs Electron on first run (a few hundred MB), starts both servers, and opens the chat in a window. Closing the window stops both servers.

## Using the desktop features

Ask things like:

- "List the files in my Documents folder"
- "Read ~/notes/todo.txt and summarize it"
- "Open notepad" / "Open vscode in ~/projects"

The connector only launches programs listed in `connector/config.json` under `programs`. Edit that file to add or remove entries (each entry is a fixed command with optional `${path}` substitution — it is not a shell, so arbitrary commands cannot be run). Adjust `allowedRoots` to widen or narrow which folders the assistant may see.

## Security notes

- The connector listens on `127.0.0.1` only — nothing on your network can reach it.
- Requests must carry the token from `connector/config.json` (`x-connector-token` header); change the default token for real use.
- File access is restricted to `allowedRoots`; reads are capped at 200 KB.
- `MISTRAL_API_KEY` never leaves the server; the browser only talks to `/api/chat`.
- Conversation history is kept in memory (last 40 messages per conversation).

## API

`POST /api/chat`

```json
{ "message": "Hello", "conversationId": "optional-uuid" }
```

Response:

```json
{ "conversationId": "...", "reply": "...", "steps": [{ "tool": "list_files", "summary": "12 entries in /home/you" }] }
```
