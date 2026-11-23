import { tg } from '../telegram/api.js';
import { fitTelegramHtml } from '../../public/js/shared/richtext.js';

export function keyboardFor(msg) {
  const rows = [];
  if (msg.webAppUrl) rows.push([{ text: msg.button, web_app: { url: msg.webAppUrl } }]);
  else if (msg.url && msg.url.startsWith('https://')) rows.push([{ text: msg.button, url: msg.url }]);
  if (msg.extraButtons) rows.push(...msg.extraButtons);
  return rows.length ? { inline_keyboard: rows } : undefined;
}

export async function sendNotice(env, chatId, msg) {
  let text = msg.html;
  // Telegram rejects non-https URL buttons (e.g. localhost in dev): put the link in the text instead.
  if (msg.url && !msg.webAppUrl && !msg.url.startsWith('https://')) text += `\n\n${msg.url}`;
  return tg(env, 'sendMessage', {
    chat_id: chatId,
    text: fitTelegramHtml(text),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: true },
    reply_markup: keyboardFor(msg),
  });
}
