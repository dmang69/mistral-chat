# Mistral Chat

Minimal chat web app using the official [Mistral TypeScript SDK](https://github.com/mistralai/client-js) with `mistral-small-latest`.

- Plain Node.js server (no framework), static HTML frontend
- `MISTRAL_API_KEY` is only ever used server-side; the browser talks to `/api/chat` on this server
- In-memory per-conversation history (last 40 messages)

## Setup

```bash
npm install
cp .env.example .env   # then edit .env and paste your Mistral API key
```

Get an API key at https://console.mistral.ai/.

## Run

```bash
npm start        # or: npm run dev (auto-reload on file changes)
```

Open http://localhost:3000 in your browser. Set `PORT` to change the port.

## API

`POST /api/chat`

```json
{ "message": "Hello", "conversationId": "optional-uuid" }
```

Response:

```json
{ "conversationId": "...", "reply": "..." }
```
