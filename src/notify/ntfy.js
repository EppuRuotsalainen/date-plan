// Alternative notifier: ntfy.sh push (free, no account). Set NOTIFIER=ntfy and secret NTFY_TOPIC
// to a long random topic name, then subscribe to that topic in the ntfy app.
export async function send(env, msg) {
  if (!env.NTFY_TOPIC) return null;
  const headers = { 'content-type': 'text/plain; charset=utf-8' };
  if (msg.title) headers['x-title'] = encodeURIComponent(msg.title);
  if (msg.url) headers['x-click'] = msg.url;
  const res = await fetch(`https://ntfy.sh/${encodeURIComponent(env.NTFY_TOPIC)}`, {
    method: 'POST', headers, body: msg.text,
  });
  return res.ok;
}
