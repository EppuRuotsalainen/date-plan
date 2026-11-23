// Local stand-in for api.telegram.org used by tests (wrangler dev with TG_API_BASE=http://127.0.0.1:8789).
// Records every Bot API call; GET /__calls returns them, POST /__reset clears them (and any failure).
// POST /__fail {"chat_id": 7001, "error_code": 403, "description": "Forbidden: bot was blocked by the user"}
// makes every later call for that chat fail like Telegram does (until /__reset); with "method":
// "deleteMessages" only that method fails (e.g. "Bad Request: message can't be deleted").
import { createServer } from 'node:http';

const PORT = Number(process.env.MOCK_TG_PORT || 8789);
let calls = [];
let messageId = 100;
let fail = null; // { chat_id, error_code, description }

createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const raw = Buffer.concat(chunks);
  const send = (obj) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };

  if (req.url === '/__calls') return send(calls);
  if (req.url === '/__reset') { calls = []; fail = null; return send({ ok: true }); }
  if (req.url === '/__fail') { fail = JSON.parse(raw.toString() || 'null'); return send({ ok: true }); }

  const m = /^\/bot([^/]+)\/(\w+)$/.exec(req.url);
  if (!m) { res.writeHead(404); return res.end(); }
  let body;
  const ct = req.headers['content-type'] || '';
  if (ct.includes('application/json')) body = JSON.parse(raw.toString() || '{}');
  else body = { multipart: true, size: raw.length, text: raw.toString('utf8').slice(0, 4000) };
  calls.push({ method: m[2], token: m[1], body, at: Date.now() });
  if (fail && String(body.chat_id) === String(fail.chat_id) && (!fail.method || fail.method === m[2])) return send({ ok: false, error_code: fail.error_code, description: fail.description });
  const result = m[2] === 'getMe' ? { id: 1, is_bot: true, username: 'mock_bot' } : ['sendMessage', 'sendDocument', 'editMessageText'].includes(m[2])
    ? { message_id: ++messageId, chat: { id: body.chat_id } }
    : true;
  send({ ok: true, result });
}).listen(PORT, '127.0.0.1', () => console.log(`mock telegram on :${PORT}`));
