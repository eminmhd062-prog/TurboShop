// Vercel serverless API. Storage: Upstash Redis (Vercel Marketplace -> Upstash KV). Env: SESSION_SECRET, ADMIN_EMAIL (+ KV vars added automatically)
const C = require('crypto');
const U = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, TK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const SECRET = process.env.SESSION_SECRET || 'change-me';
const DEF = { shop_name: 'KEY SHOP', tagline: 'Instant keys · Secure wallet · 24/7', maintenance: '0', tg_token: '', tg_chat: '', maint_msg: 'We are under maintenance. Please come back soon.', welcome_text: 'Welcome to {shop}, {name}!', howto_text: '1. Deposit balance. 2. Buy Keys. 3. Your key arrives instantly.',
  link_drops: '', drops_label: 'Update File', logo: '', song: '', terms_link: '', support_link: '', admin_email: '', google_client_id: process.env.GOOGLE_CLIENT_ID || '', google_client_secret: '', upi_id: '', upi_name: '', gmail: '', app_pw: '', mail_sender: '',
  qr_expiry: '10', qr_style: 'rounded', qr_eye: 'rounded', qr_color: '#d6001c', qr_grad: 'none', qr_color2: '#7c3aed', qr_eyecol: 'same', qr_eyec: '#d6001c', qr_bg: '#ffffff', qr_logo: '1', qr_lsize: '20', topup_min: '10', topup_max: '5000', api_url: '', api_key: '', api_on: '1', reseller_on: '1', reseller_discount: '50', reseller_fee: '0', ref_join: '10', ref_pay: '5', extra_keys: '' };
const kv = async (...c) => (await (await fetch(U, { method: 'POST', headers: { Authorization: 'Bearer ' + TK }, body: JSON.stringify(c), signal: AbortSignal.timeout(8000) })).json().then(j => { if (j.error) throw new Error(j.error); return j; })).result;
const load = async () => { const r = await kv('GET', 'shopdb'); const d = r ? JSON.parse(r) : { users: [], cats: [], prods: [], plans: [], keys: [], orders: [], deps: [], tix: [], set: {}, n: 1 }; d.set = { ...DEF, ...d.set }; d.pays = d.pays || []; d.aorders = d.aorders || []; d.used = d.used || []; return d; };
const save = d => kv('SET', 'shopdb', JSON.stringify(d));
const hm = s => C.createHmac('sha256', SECRET).update(s).digest('hex');
const mk = uid => { const p = uid + '.' + (Date.now() + 30 * 864e5); return p + '.' + hm(p); };
const rd = t => { const [u, e, s] = String(t || '').split('.'); return s && s === hm(u + '.' + e) && +e > Date.now() ? +u : 0; };
const hp = (p, s = C.randomBytes(8).toString('hex')) => s + '$' + C.scryptSync(p, s, 32).toString('hex');
const cp = (p, h) => { try { return C.timingSafeEqual(Buffer.from(hp(p, h.split('$')[0])), Buffer.from(h)); } catch { return false; } };
const nid = d => d.n++;
const ADMIN_DEFAULT = 'smr319mgm@gmail.com';
const admEmail = d => (d.set.admin_email || process.env.ADMIN_EMAIL || ADMIN_DEFAULT).trim().toLowerCase();
const isAdm = (d, u) => u && u.email === admEmail(d);
const pub = u => ({ id: u.id, name: u.name, email: u.email, balance: u.balance, ref: u.ref, api_key: u.api_key, rs: u.rs ? 1 : 0, ask: u.ask ? 1 : 0, gname: u.ask && u.gname || '' });
const stock = (d, pid) => d.keys.filter(k => k.plan === pid && !k.sold).length;
function addUser(d, email, name, pw, ref) {
  const r = ref && d.users.find(x => x.ref === ref);
  const u = { id: nid(d), email, name: name || email.split('@')[0], pw: pw ? hp(pw) : '', balance: 0, ref: C.randomBytes(4).toString('hex'), by: r ? r.id : 0, api_key: 'sk_' + C.randomBytes(16).toString('hex'), rs: 0, ban: 0, ts: Date.now() };
  if (r) r.balance += +d.set.ref_join || 0; d.users.push(u); return u;
}
// ---------- Keys Panel API (same protocol as the bot: x-master-key header, then api_key form field on 401) ----------
const ready = d => d.set.api_on === '1' && !!d.set.api_url && !!d.set.api_key;
async function panel(d, action, params = {}, ms = 25000) {
  const url = d.set.api_url.trim(), key = d.set.api_key.trim(); if (!url.startsWith('https://')) throw 'Keys Panel Base URL must start with https://';
  const body = { action, ...params }; if (action === 'buy') body.api_version = 'v2';
  const send = async (data, h) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0 ShopBot', ...h }, body: new URLSearchParams(data).toString(), signal: AbortSignal.timeout(ms) }); return [r.status, await r.text()]; };
  let [st, raw] = await send(body, { 'x-master-key': key }); if (st === 401) [st, raw] = await send({ ...body, api_key: key }, {});
  const j = JSON.parse(raw.replace(/^\uFEFF/, '')); if (!j || typeof j !== 'object' || !('ok' in j)) throw 'unexpected API response'; return j;
}
const VC = { t: 0, data: {} };
async function variants(d) { if (Date.now() - VC.t < 60000) return VC.data; let r; try { r = await panel(d, 'variants', {}, 5000); } catch (e) { VC.t = Date.now() - 30000; throw e; } if (!r.ok) throw String(r.error || 'API error'); VC.data = {}; (r.variants || []).forEach(v => VC.data[v.variant_id] = v); VC.t = Date.now(); return VC.data; }
const noStock = v => v && [false, 0, '0', 'false'].includes(v.in_stock);
const exKey = r => { let k = r.key || (r.keys || [null])[0]; if (k && typeof k === 'object') k = k.key || k.code; return k ? String(k) : null; };
async function buy(d, u, pid, reseller, save) {
  const pl = d.plans.find(p => p.id === pid), pr = pl && d.prods.find(p => p.id === pl.prod);
  if (!pl || pr.maint) throw 'Plan unavailable';
  let price = pl.price; if (reseller) price = Math.round(price * (100 - (+d.set.reseller_discount || 0)) / 100);
  if (u.balance < price) throw 'Insufficient balance - deposit first';
  if (!(pl.variant && ready(d))) {
    const k = d.keys.find(k => k.plan === pid && !k.sold); if (!k) throw 'Out of stock';
    k.sold = 1; u.balance -= price; const o = { id: nid(d), uid: u.id, prod: pr.name, plan: pl.name, price, key: k.data, ts: Date.now() }; d.orders.push(o); return o;
  }
  if (d.aorders.some(x => x.uid === u.id && x.st === 'busy' && Date.now() - x.ts < 40000)) throw 'Your order is already processing. Please wait.';
  u.balance -= price; const ao = { id: nid(d), uid: u.id, prod: pr.name, plan: pl.name, price, variant: pl.variant, st: 'busy', ts: Date.now(), err: '' }; d.aorders.push(ao); await save(d); // hold the money first
  let res = null, err = ''; try { res = await panel(d, 'buy', { variant_id: pl.variant, quantity: 1 }); } catch (e) { err = String(e && e.message || e); }
  const key = res && res.ok ? exKey(res) : null;
  if (key) { ao.st = 'done'; ao.remote = String(res.order_id || ''); const o = { id: ao.id, uid: u.id, prod: pr.name, plan: pl.name, price, key, ts: Date.now() }; d.orders.push(o); return o; }
  if (res && !res.ok) { ao.st = 'refunded'; ao.err = String(res.error || 'unknown error'); u.balance += price; await save(d); throw 'Could not get the key right now. Your money has been refunded.'; }
  ao.st = 'pending'; ao.err = err || 'no key in response'; await save(d); // timeout/odd reply: website may have charged -> admin decides
  throw 'Your order is being checked. Order ID: ' + ao.id + '. Support will update you.';
}
// ---------- Payment gateway (same as bot: UPI QR + UTR checked against Gmail payment mails via IMAP) ----------
const gw = d => !!(d.set.gmail && d.set.app_pw && d.set.upi_id && d.set.mail_sender);
const recvAmt = t => { const m = t.match(/(?:received|credited)\D{0,40}?(?:₹|Rs\.?|INR)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i); return m ? Math.round(parseFloat(m[1].replace(/,/g, '')) * 100) : null; };
function genuine(msg, sender) {
  sender = (sender || '').trim().toLowerCase(); const addr = ((msg.from && msg.from.value[0] && msg.from.value[0].address) || '').toLowerCase(); if (!sender || !addr.includes('@')) return false;
  const dom = addr.split('@')[1];
  if (sender.includes('@') && !sender.startsWith('@')) { if (addr !== sender) return false; } else { const sd = sender.replace(/^@/, ''); if (!(dom === sd || dom.endsWith('.' + sd))) return false; }
  let ar = msg.headers.get('authentication-results'); ar = String([].concat(ar || [])[0] || '').trim().toLowerCase(); if (!ar.startsWith('mx.google.com')) return false; // only Gmail's own header
  const signed = [...ar.matchAll(/dkim=pass[^;]*?header\.(?:i|d)=[^@\s;]*@?([\w.-]+)/g)].map(m => m[1]); return signed.some(x => dom === x || dom.endsWith('.' + x));
}
async function claim(d, ref, p) {
  const { ImapFlow } = require('imapflow'), { simpleParser } = require('mailparser');
  const c = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: d.set.gmail.trim(), pass: d.set.app_pw.replace(/\s/g, '') }, logger: false, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 });
  await c.connect(); const lock = await c.getMailboxLock('INBOX');
  try {
    const ids = (await c.search({ gmailraw: `from:${d.set.mail_sender.trim()} ${ref}` }, { uid: true })) || []; let result = 'none';
    const exact = new RegExp('(?<![A-Za-z0-9])' + ref + '(?![A-Za-z0-9])', 'i');
    for (const uid of ids.slice(-10).reverse()) {
      const m = await c.fetchOne(uid, { source: true, labels: true }, { uid: true }), msg = await simpleParser(m.source);
      const text = (msg.subject || '') + '\n' + (msg.text || String(msg.html || '').replace(/<[^>]+>/g, ' '));
      if (!exact.test(text) || !genuine(msg, d.set.mail_sender) || !/received|credited/i.test(text)) continue;
      const ts = msg.date ? +msg.date : 0; if (!ts) continue; const mid = msg.messageId || 'ref-' + ref.toLowerCase();
      if ((m.labels && m.labels.has('BotUsed')) || d.used.includes(mid)) return 'used';
      if (ts < p.created - 120000) continue;
      if (Math.round(p.amt * 100) !== recvAmt(text)) { result = 'amount'; continue; }
      await c.messageFlagsAdd({ uid }, ['BotUsed'], { uid: true, useLabels: true }); d.used.push(mid); return 'ok';
    }
    return result;
  } finally { lock.release(); await c.logout().catch(() => { }); }
}
// ---------- Telegram post import (paste a t.me link -> ask what to copy -> post) ----------
const TGL = /^(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/(?:s\/)?(c\/)?([A-Za-z0-9_]+)(?:\/\d+)?\/(\d+)\/?(?:[?#].*)?$/i;
const TG_MAX = 20 * 1048576, TG_HOST = /(^|\.)(telesco\.pe|cdn-telegram\.org|telegram\.org|t\.me|telegram\.me)$/i;
const tgCall = async (tk, m, body) => { const j = await (await fetch('https://api.telegram.org/bot' + tk + '/' + m, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) })).json(); if (!j.ok) throw String(j.description || 'Telegram error'); return j.result; };
const safeType = (t, size) => (!/^(video\/(mp4|webm)|audio\/(mpeg|mp4|aac|ogg|wav)|image\/(png|jpeg|gif|webp))$/.test(t) || (/^image/.test(t) && size > 4e6)) ? 'application/octet-stream' : t;
function tgMark(text, ents) { // Telegram entities -> our own post markup
  const W = { bold: ['**', '**'], italic: ['__', '__'], underline: ['++', '++'], strikethrough: ['~~', '~~'], code: ['`', '`'], pre: ['```\n', '\n```'], blockquote: ['[quote]', '[/quote]'], expandable_blockquote: ['[menu=Read more]', '[/menu]'], spoiler: ['||', '||'] }, ins = [];
  for (const e of ents || []) { const w = e.type === 'text_link' ? ['[', '](' + e.url + ')'] : W[e.type]; if (w) ins.push([e.offset, 1, w[0], e.length], [e.offset + e.length, 0, w[1], -e.length]); }
  ins.sort((x, y) => y[0] - x[0] || y[1] - x[1] || x[3] - y[3]); for (const [at, , s] of ins) text = text.slice(0, at) + s + text.slice(at); return text;
}
// ---------- live sync: Telegram group topics -> site channels ----------
async function tgSync(load0, up) {
  const msg = up.message || up.edited_message; if (!msg || !msg.chat) return;
  const s = load0.tgs || {}, tk = load0.set.tg_token, chat = String(msg.chat.id), raw = msg.text || msg.caption || '';
  const code = /^\/connect(?:@\w+)?\s+(\w+)/.exec(raw);
  if (code) { if (code[1] !== s.code || Date.now() > s.exp) return; const d = await load(); d.tgs = { ...d.tgs, chat, title: msg.chat.title || '', code: '', from: 1, last: msg.message_id, todo: 1 }; await save(d);
    await tgCall(tk, 'sendMessage', { chat_id: chat, ...(msg.is_topic_message && { message_thread_id: msg.message_thread_id }), text: 'Connected ✅ New posts sync automatically. Keep the site admin page open while old posts are copied.' }).catch(() => { }); return; }
  if (chat !== s.chat || !(msg.is_topic_message || msg.forum_topic_created || msg.forum_topic_edited) || raw.startsWith('/')) return;
  const thread = msg.message_thread_id || msg.message_id, key = chat + ':' + thread;
  const born = msg.forum_topic_created || (msg.reply_to_message && msg.reply_to_message.forum_topic_created);
  const tname = (msg.forum_topic_edited && msg.forum_topic_edited.name) || (born && born.name) || '';
  const big = msg.photo && msg.photo[msg.photo.length - 1];
  const f = big || msg.video || msg.animation || msg.document || msg.audio || msg.voice || msg.video_note || (msg.sticker && !msg.sticker.is_animated && !msg.sticker.is_video ? msg.sticker : null);
  // premium emoji: look up the ones we do not have yet (before the fresh load below)
  let ents = (msg.entities || msg.caption_entities || []).map(e => ({ ...e }));
  const ids = [...new Set(ents.filter(e => e.type === 'custom_emoji').map(e => e.custom_emoji_id))];
  const stickers = ids.length ? await tgCall(tk, 'getCustomEmojiStickers', { custom_emoji_ids: ids.slice(0, 200) }).catch(() => []) : [];
  const d = await load(); d.chans = d.chans || []; d.folders = d.folders || []; d.emo = d.emo || [];
  const rnd = () => C.randomBytes(12).toString('hex');
  let folder = d.folders.find(x => x.tg === chat); if (!folder) { folder = { id: nid(d), k: rnd(), name: String(msg.chat.title || 'Updates').slice(0, 60), ch: [], tg: chat }; d.folders.push(folder); }
  let c = d.chans.find(x => x.tg === key);
  if (!c) { if (/^#?\s*general$/i.test(tname)) return; c = { id: nid(d), k: rnd(), name: tname.slice(0, 60) || 'Topic ' + thread, desc: '', posts: [], tg: key }; d.chans.push(c); folder.ch.push(c.id); }
  else if (tname && (msg.forum_topic_edited || c.name === 'Topic ' + thread)) c.name = tname.slice(0, 60);
  // text: custom emoji -> :name:, bare links -> clickable, then the usual formatting
  const emo = {};
  for (const st of stickers) { let e = d.emo.find(x => x.u === st.file_unique_id);
    if (!e && d.emo.length < 600) { const id = rnd(), t = st.is_video ? 'v' : st.is_animated ? 't' : '', n = 'c' + String(st.custom_emoji_id).slice(-19);
      await kv('SET', 'media:' + id, JSON.stringify({ type: t === 'v' ? 'video/webm' : t ? 'application/gzip' : 'image/webp', size: st.file_size || 1, cs: 262144, emo: 1, tg: st.file_id }));
      e = { n, url: '/api?m=' + id, t, u: st.file_unique_id }; d.emo.push(e); }
    if (e) emo[st.custom_emoji_id] = e.n; }
  let text = raw;
  for (const x of ents.filter(e => e.type === 'custom_emoji' && emo[e.custom_emoji_id]).sort((p, q) => q.offset - p.offset)) {
    const rep = ':' + emo[x.custom_emoji_id] + ':', end = x.offset + x.length, delta = rep.length - x.length;
    text = text.slice(0, x.offset) + rep + text.slice(end);
    for (const e of ents) { if (e === x) continue; if (e.offset >= end) e.offset += delta; else if (e.offset + e.length >= end) e.length += delta; }
  }
  ents = ents.map(e => { if (e.type !== 'url' && e.type !== 'text_link') return e; let u = e.type === 'url' ? text.slice(e.offset, e.offset + e.length) : e.url;
    if (!/^[a-z]+:/i.test(u)) u = 'https://' + u; u = u.replace(/^http:/i, 'https:').replace(/\(/g, '%28').replace(/\)/g, '%29'); return { ...e, type: 'text_link', url: u }; });
  text = tgMark(text, ents);
  for (const row of (msg.reply_markup && msg.reply_markup.inline_keyboard) || []) for (const k of row) if (/^https:/.test(k.url || '')) text += '\n[button=' + k.text.replace(/[\[\]\n]/g, '') + '](' + k.url + ')';
  text = text.slice(0, 8000);
  let file = null;
  if (f) { const id = rnd(), size = f.file_size || 1, type = String(big ? 'image/jpeg' : msg.sticker ? 'image/webp' : f.mime_type || (msg.voice ? 'audio/ogg' : msg.video_note ? 'video/mp4' : '')).toLowerCase();
    const link = 'https://t.me/' + (msg.chat.username || 'c/' + chat.replace(/^-100/, '')) + '/' + thread + '/' + msg.message_id;
    const meta = size > TG_MAX ? { type: 'application/octet-stream', size, cs: 262144, tg: f.file_id, big: 1, link } : { type: safeType(type, size), size, cs: 262144, tg: f.file_id };
    await kv('SET', 'media:' + id, JSON.stringify(meta));
    file = { url: '/api?m=' + id, name: String(f.file_name || (big ? 'photo.jpg' : 'file')).slice(0, 100), type: meta.type, size, mid: msg.message_id, ...(meta.big && { link }) }; }
  const g = msg.media_group_id || '';
  let p = c.posts.find(x => (x.ms || []).includes(msg.message_id)) || (g && c.posts.find(x => x.g === g));
  if (!p && (text.trim() || file)) { p = { id: nid(d), text: '', files: [], ts: msg.date * 1000, ms: [], g }; c.posts.push(p); c.posts.sort((x, y) => x.ts - y.ts); if (c.posts.length > 500) c.posts.shift(); }
  if (p) { if (!p.ms.includes(msg.message_id)) p.ms.push(msg.message_id);
    if (text || !g) p.text = text;
    if (file) { const i = p.files.findIndex(x => x.mid === msg.message_id); if (i < 0) p.files.push(file); else p.files[i] = file; } }
  await save(d);
}
async function tgViaBot(d, l) { // works for any chat the bot can see (channel/group where the bot was added). Needs bot token + your chat ID.
  const tk = d.set.tg_token, chat = d.set.tg_chat;
  const msg = await tgCall(tk, 'forwardMessage', { chat_id: chat, from_chat_id: (l[1] ? '-100' : '@') + l[2], message_id: +l[3], disable_notification: true });
  const f = msg.document || msg.video || msg.audio || msg.voice || msg.animation || msg.video_note || (msg.photo && msg.photo[msg.photo.length - 1]), files = [];
  if (f) files.push({ kind: msg.photo ? 'photo' : (msg.video || msg.video_note || msg.animation) ? 'video' : (msg.audio || msg.voice) ? 'audio' : 'file', name: f.file_name || (msg.photo ? 'photo.jpg' : (msg.video || msg.video_note || msg.animation) ? 'video.mp4' : msg.voice ? 'voice.ogg' : 'file'), type: msg.photo ? 'image/jpeg' : f.mime_type || (msg.video_note ? 'video/mp4' : ''), size: f.file_size || 0, tg: f.file_id, link: 'https://t.me/' + (l[1] ? 'c/' : '') + l[2] + '/' + l[3] });
  return { src: 'bot', text: tgMark(msg.text || msg.caption || '', msg.entities || msg.caption_entities), files };
}
const dec = s => String(s).replace(/&(#x[0-9a-f]+|#\d+|lt|gt|amp|quot|apos|nbsp);/gi, (m, x) => { x = x.toLowerCase(); if (x[0] === '#') { const n = x[1] === 'x' ? parseInt(x.slice(2), 16) : +x.slice(1); try { return String.fromCodePoint(n); } catch { return ''; } } return { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", nbsp: ' ' }[x]; });
function htmlMark(h) { // t.me preview HTML -> our own post markup
  const pre = [];
  h = h.replace(/<i class="emoji"[^>]*>(?:<b>)?([\s\S]*?)(?:<\/b>)?<\/i>/gi, '$1').replace(/<tg-emoji[^>]*>([\s\S]*?)<\/tg-emoji>/gi, '$1')
    .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (m, x) => '\u0001' + (pre.push('```\n' + dec(x.replace(/<[^>]+>/g, '')) + '\n```') - 1) + '\u0001').replace(/<br\s*\/?>/gi, '\n');
  const W = { b: ['**', '**'], strong: ['**', '**'], i: ['__', '__'], em: ['__', '__'], u: ['++', '++'], s: ['~~', '~~'], del: ['~~', '~~'], strike: ['~~', '~~'], code: ['`', '`'], blockquote: ['[quote]', '[/quote]'], 'tg-spoiler': ['||', '||'] };
  h = h.replace(/<a\s[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (m, u, t) => { u = dec(u); const tx = t.replace(/<[^>]+>/g, ''); return /^https:\/\//i.test(u) && dec(tx).trim() !== u ? '[' + tx + '](' + u + ')' : tx; })
    .replace(/<(\/?)(b|strong|i|em|u|s|del|strike|code|blockquote|tg-spoiler)(?:\s[^>]*)?>/gi, (m, c, t) => W[t.toLowerCase()][c ? 1 : 0]).replace(/<[^>]+>/g, '');
  return dec(h).replace(/\u0001(\d+)\u0001/g, (m, i) => pre[i]).trim();
}
async function tgViaWeb(l) { // public channels/groups only: reads the same preview page Telegram shows on the web. No bot needed.
  if (l[1]) throw 'private chat';
  const r = await fetch('https://t.me/' + l[2] + '/' + l[3] + '?embed=1&mode=tme', { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36', 'Accept-Language': 'en' }, signal: AbortSignal.timeout(15000) });
  const html = await r.text(), files = [], urls = new Set(), add = (u, kind, type, name) => { u = dec(u); let h; try { h = new URL(u); } catch { return; } if (h.protocol !== 'https:' || !TG_HOST.test(h.hostname) || urls.has(u)) return; urls.add(u); files.push({ kind, name, type, size: 0, url: u }); };
  const tm = /<div class="tgme_widget_message_text[^"]*js-message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(html), text = tm ? htmlMark(tm[1]) : '';
  for (const m of html.matchAll(/tgme_widget_message_photo_wrap[^>]*background-image:\s*url\((?:&quot;|['"])?([^'")&]+(?:&amp;[^'")&]+)*)/gi)) add(m[1], 'photo', 'image/jpeg', 'photo.jpg');
  for (const m of html.matchAll(/<video[^>]*?\ssrc="([^"]+)"/gi)) add(m[1], 'video', 'video/mp4', 'video.mp4');
  for (const m of html.matchAll(/<audio[^>]*?\ssrc="([^"]+)"/gi)) add(m[1], 'audio', 'audio/ogg', 'audio.ogg');
  const doc = /tgme_widget_message_document_wrap/.test(html);
  if (!text && !files.length && !doc) throw 'not found';
  return { src: 'web', text, files, warn: doc && !files.length ? 'This post has a document. A public preview cannot give the file itself. Add your bot to that channel to copy documents.' : '' };
}
async function tgStore(d, f) { // download one file of a previewed post and keep it in the shop's storage
  const tk = d.set.tg_token, chat = d.set.tg_chat, id = C.randomBytes(12).toString('hex'), cs = 262144; let buf = null, type = f.type || '', size = f.size || 0, meta;
  if (f.tg) { // already on Telegram: only keep its file_id (same as uploads do)
    let g = null; try { g = await tgCall(tk, 'getFile', { file_id: f.tg }); } catch (e) { }
    size = (g && g.file_size) || size;
    meta = !g || size > TG_MAX ? { type: 'application/octet-stream', size: size || 1, cs, tg: f.tg, big: 1, link: f.link } : { type: safeType(type, size), size, cs, tg: f.tg }; // over 20 MB: nothing is downloaded or stored, the button opens the original Telegram post
  } else {
    const r = await fetch(f.url, { signal: AbortSignal.timeout(40000) }); if (!r.ok) throw 'Could not download the media from Telegram';
    if ((+r.headers.get('content-length') || 0) > TG_MAX) throw 'This file is over 20 MB'; buf = Buffer.from(await r.arrayBuffer());
    if (!buf.length || buf.length > TG_MAX) throw 'This file is empty or over 20 MB'; size = buf.length; type = String(r.headers.get('content-type') || type).split(';')[0].trim().toLowerCase(); meta = { type: safeType(type, size), size, cs };
    if (tk && chat) { const fd = new FormData(); fd.append('chat_id', chat); fd.append('disable_content_type_detection', 'true'); fd.append('document', new Blob([buf]), f.name);
      const j = await (await fetch('https://api.telegram.org/bot' + tk + '/sendDocument', { method: 'POST', body: fd, signal: AbortSignal.timeout(40000) })).json(); if (!j.ok) throw 'Telegram: ' + j.description;
      const x = j.result.document || j.result.animation || j.result.video || j.result.audio; meta.tg = x.file_id;
    } else for (let n = 0; n * cs < size; n++) if (await kv('SET', 'media:' + id + ':' + n, buf.subarray(n * cs, (n + 1) * cs).toString('base64')) !== 'OK') throw 'Upload failed: storage is full or unavailable';
  }
  await kv('SET', 'media:' + id, JSON.stringify(meta)); return { url: '/api?m=' + id, name: f.name, type: meta.type, size, ...(meta.big && /^https:\/\/t\.me\//.test(meta.link || '') && { link: meta.link }) };
}
module.exports = async (req, res) => {
  const out = (c, o) => res.status(c).json(o);
  const mid = req.query && req.query.m;
  if (req.method === 'GET' && mid) { // uploaded video / song, served in pieces
    if (!/^[a-f0-9]{24}$/.test(mid)) return out(404, {});
    const meta = JSON.parse(await kv('GET', 'media:' + mid) || 'null'); if (!meta) return out(404, {});
    if (meta.big && /^https:\/\/t\.me\//.test(meta.link || '')) { res.setHeader('Location', meta.link); return res.status(302).end(); }
    if (meta.emo && meta.tg) {
      try {
        const tk = (await load()).set.tg_token, g = await (await fetch('https://api.telegram.org/bot' + tk + '/getFile?file_id=' + encodeURIComponent(meta.tg))).json(); if (!g.ok) return out(404, {});
        const r = await fetch('https://api.telegram.org/file/bot' + tk + '/' + g.result.file_path); if (!r.ok) return out(502, {});
        res.setHeader('Cache-Control', 'public, max-age=31536000, s-maxage=31536000, immutable'); res.setHeader('Content-Type', meta.type); res.setHeader('X-Content-Type-Options', 'nosniff'); return res.status(200).send(Buffer.from(await r.arrayBuffer()));
      } catch (e) { return out(502, {}); }
    }
    if (meta.emo) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    if (meta.emo) { res.setHeader('Content-Type', meta.type); res.setHeader('X-Content-Type-Options', 'nosniff'); return res.status(200).send(Buffer.from(await kv('GET', 'media:' + mid + ':0') || '', 'base64')); }
    if (meta.tg) {
      try {
        const tk = (await load()).set.tg_token, g = await (await fetch('https://api.telegram.org/bot' + tk + '/getFile?file_id=' + encodeURIComponent(meta.tg))).json(); if (!g.ok) return out(404, {});
        const m = !req.query.dl && /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
        const s = !m ? 0 : m[1] ? +m[1] : Math.max(0, meta.size - +m[2]); if (s >= meta.size) return res.status(416).end();
        const e = !m ? meta.size - 1 : Math.min(m[1] && m[2] ? +m[2] : meta.size - 1, s + 1048575);
        const r = await fetch('https://api.telegram.org/file/bot' + tk + '/' + g.result.file_path, m ? { headers: { Range: `bytes=${s}-${e}` } } : {}); if (!r.ok) return out(502, {});
        let buf = Buffer.from(await r.arrayBuffer()); if (m && r.status === 200) buf = buf.subarray(s, e + 1);
        res.setHeader('Content-Type', meta.type); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Accept-Ranges', 'bytes');
        if (req.query.dl || meta.type === 'application/octet-stream') res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(String(req.query.n || 'file').slice(0, 100).toWellFormed()).replace(/['()*]/g, x => '%' + x.charCodeAt(0).toString(16)));
        if (m) { res.setHeader('Content-Range', `bytes ${s}-${s + buf.length - 1}/${meta.size}`); return res.status(206).send(buf); }
        res.setHeader('Content-Length', buf.length); res.write(buf); return res.end();
      } catch (e) { return out(502, {}); }
    }
    if (req.query.dl) { // whole file, streamed, so the phone's own downloader can save it
      const name = String(req.query.n || 'file').slice(0, 100).toWellFormed();
      res.setHeader('Content-Type', meta.type); res.setHeader('Content-Length', meta.size); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Disposition', "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/['()*]/g, x => '%' + x.charCodeAt(0).toString(16)));
      for (let i = 0; i < Math.ceil(meta.size / meta.cs); i++) res.write(Buffer.from(await kv('GET', 'media:' + mid + ':' + i) || '', 'base64'));
      return res.end();
    }
    if (/^image\//.test(meta.type) && !req.headers.range) { const all = []; for (let i = 0; i < Math.ceil(meta.size / meta.cs); i++) all.push(Buffer.from(await kv('GET', 'media:' + mid + ':' + i) || '', 'base64')); res.setHeader('Content-Type', meta.type); res.setHeader('X-Content-Type-Options', 'nosniff'); return res.status(200).send(Buffer.concat(all)); }
    if (meta.type === 'application/octet-stream') res.setHeader('Content-Disposition', 'attachment');
    const r = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '') || [];
    const start = r[1] ? +r[1] : r[2] ? Math.max(0, meta.size - +r[2]) : 0; if (start >= meta.size) { res.setHeader('Content-Range', 'bytes */' + meta.size); return res.status(416).end(); }
    const n = Math.floor(start / meta.cs), part = Buffer.from(await kv('GET', 'media:' + mid + ':' + n) || '', 'base64');
    const off = start - n * meta.cs, end = Math.min(r[1] && r[2] ? +r[2] : meta.size - 1, n * meta.cs + part.length - 1);
    res.setHeader('Content-Type', meta.type); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Content-Range', `bytes ${start}-${end}/${meta.size}`);
    return res.status(206).send(part.subarray(off, end - n * meta.cs + 1));
  }
  try {
    if (!U) return out(500, { err: 'Database not connected. Add Upstash Redis (KV) in Vercel > Storage.' });
    const b0 = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}, b = { ...(req.query || {}), ...b0 }, a = String(b.a || b.action || ''), d = await load(); let dirty = false;
    if (req.query && req.query.tghook) { if (!d.tgs || req.headers['x-telegram-bot-api-secret-token'] !== d.tgs.secret) return out(401, {});
      try { await tgSync(d, b0); } catch (e) { console.error('tg sync', e.message || e); } return out(200, { ok: 1 }); }
    // rate limit: tries per IP in 10 minutes
    const LIM = { login: 10, register: 5, payverify: 10, forgot: 5, reset: 10 }[a];
    if (LIM) { const ip = String(req.headers['x-real-ip'] || req.headers['x-forwarded-for'] || '').split(',')[0].trim(), k = 'rl:' + a + ':' + ip; const n = await kv('INCR', k); if (n === 1) await kv('EXPIRE', k, 600); if (n > LIM) return out(200, { err: 'Too many attempts. Try again after 10 minutes.' }); }
    const done = async o => { if (dirty) await save(d); return out(200, o); };
    // ---------- Reseller API (same protocol as the Keys Panel: x-master-key header OR api_key field; actions balance/variants/buy/status/history) ----------
    const xk = String(req.headers['x-master-key'] || req.headers['x-api-key'] || b.api_key || '').trim();
    if (xk) {
      const fail = (c, m, x) => out(c, { ok: false, error: m, ...x });
      const u = d.users.find(x => x.api_key && x.api_key === xk && !x.ban);
      if (u && d.set.maintenance === '1' && !isAdm(d, u)) return out(503, { ok: false, error: d.set.maint_msg, err: d.set.maint_msg, maintenance: true });
      if (!u) return fail(401, 'invalid api key');
      if (d.set.reseller_on !== '1') return fail(403, 'reseller API is disabled');
      if (!u.rs) return fail(403, 'reseller access is locked - unlock it from your dashboard');
      const rp = p => Math.round(p.price * (100 - (+d.set.reseller_discount || 0)) / 100);
      const shape = o => ({ order_id: o.id, status: 'completed', key: o.key, product_name: o.prod, plan_label: o.plan, amount: o.price });
      if (a === 'buy' || a === 'order') {
        const pid = +b.variant_id || +b.plan_id; if (!d.plans.find(p => p.id === pid)) return fail(404, 'invalid variant_id');
        const q = Math.min(10, Math.max(1, Math.floor(+b.quantity) || 1)), got = []; let err = '';
        for (let i = 0; i < q; i++) { try { got.push(await buy(d, u, pid, true, save)); } catch (e) { err = typeof e === 'string' ? e : 'Server error'; break; } }
        await save(d);
        if (!got.length) return fail(400, err, { balance: u.balance });
        return out(200, { ok: true, key: got[0].key, keys: got.map(o => o.key), order_id: got[0].id, orders: got.map(shape), balance: u.balance, amount: got.reduce((x, o) => x + o.price, 0), ...(err ? { warning: 'only ' + got.length + ' of ' + q + ' delivered: ' + err } : {}) });
      }
      if (a === 'status') {
        const id = +b.order_id, o = d.orders.find(x => x.id === id && x.uid === u.id); if (o) return out(200, { ok: true, ...shape(o) });
        const ao = d.aorders.find(x => x.id === id && x.uid === u.id); if (ao) return out(200, { ok: true, order_id: ao.id, status: ao.st === 'busy' || ao.st === 'pending' ? 'pending' : ao.st, product_name: ao.prod, plan_label: ao.plan, amount: ao.price });
        return fail(404, 'order not found');
      }
      if (a === 'history') { const n = Math.min(100, Math.max(1, Math.floor(+b.limit) || 20)); return out(200, { ok: true, orders: d.orders.filter(o => o.uid === u.id).reverse().slice(0, n).map(shape) }); }
      if (a === 'variants' || a === 'plans') {
        let V = {}; if (ready(d)) { try { V = await variants(d); } catch (e) { } }
        return out(200, { ok: true, variants: d.plans.map(p => { const pr = d.prods.find(x => x.id === p.prod) || {}; return { variant_id: p.id, product: pr.name, variant: p.name, validity: p.name, price: rp(p), in_stock: !pr.maint && (p.variant && ready(d) ? !noStock(V[p.variant]) : stock(d, p.id) > 0) }; }) });
      }
      if (a && a !== 'balance') return fail(400, 'unknown action');
      return out(200, { ok: true, username: u.name, is_reseller: true, wallet_balance: u.balance });
    }
    if (a === 'cfg') { const s = d.set; return out(200, { upd: ((d.folders || []).find(f => d.dash === undefined ? d.tgs && f.tg === d.tgs.chat : f.id === d.dash) || {}).k || '', terms: s.terms_link, song: s.song, mail: !!(s.gmail && s.app_pw), shop: s.shop_name, tagline: s.tagline, google: s.google_client_id, maint: s.maintenance, maint_msg: s.maint_msg, welcome: s.welcome_text, howto: s.howto_text, drops: s.link_drops, drops_label: s.drops_label, logo: s.logo, qrs: s.qr_style, qre: s.qr_eye, qrc: s.qr_color, qrg: s.qr_grad, qrc2: s.qr_color2, qrec: s.qr_eyecol, qrecc: s.qr_eyec, qrbg: s.qr_bg, qrl: s.qr_logo, qrls: s.qr_lsize, support: s.support_link, upi: s.upi_id, upi_name: s.upi_name, min: s.topup_min, max: s.topup_max, ref_pay: s.ref_pay, rs: s.reseller_on, disc: s.reseller_discount, rs_fee: s.reseller_fee, gw: gw(d) }); }
    if (a === 'magic') {
      const em = String(b.email || '').trim().toLowerCase(), now = Date.now(), base = process.env.SITE_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL && 'https://' + process.env.VERCEL_PROJECT_PRODUCTION_URL);
      if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(em)) throw 'Enter a valid email';
      if (!base || !d.set.gmail || !d.set.app_pw) throw 'Email sign-in is not set up';
      if (em === admEmail(d) && d.set.google_client_id) throw 'Admin must sign in with Google';
      d.ml = (d.ml || []).filter(x => x.exp > now);
      if (d.ml.length >= 30 || d.ml.some(x => x.em === em && x.exp - now > 840000)) throw 'Please wait a minute and try again';
      const k = C.randomBytes(24).toString('hex');
      d.ml.push({ h: C.createHash('sha256').update(k).digest('hex'), em, ref: String(b.ref || ''), exp: now + 900000 }); await save(d);
      const name = d.set.shop_name, link = base.replace(/\/$/, '') + '/?login=' + k;
      await require('nodemailer').createTransport({ service: 'gmail', connectionTimeout: 10000, socketTimeout: 20000, auth: { user: d.set.gmail.trim(), pass: d.set.app_pw.replace(/\s/g, '') } })
        .sendMail({ from: { name, address: d.set.gmail.trim() }, to: em, subject: 'Sign in to ' + name, text: 'Open this link to sign in (valid 15 minutes, one time):\n' + link });
      return out(200, { ok: 1 });
    }
    if (a === 'magicin') {
      const hh = C.createHash('sha256').update(String(b.k || '')).digest('hex'), m = (d.ml || []).find(x => x.h === hh && x.exp > Date.now());
      if (!m) throw 'This sign-in link has expired or was already used';
      d.ml = d.ml.filter(x => x !== m);
      let u = d.users.find(x => x.email === m.em); if (u && u.ban) throw 'Account blocked'; if (!u) { u = addUser(d, m.em, '', null, m.ref); u.ask = 1; }
      await save(d); return out(200, { t: mk(u.id) });
    }
    if (a === 'login' && process.env.ADMIN_PASSWORD && String(b.email || '').trim().toLowerCase() === admEmail(d)) {
      const H = x => C.createHash('sha256').update(String(x)).digest();
      if (!C.timingSafeEqual(H(b.pw), H(process.env.ADMIN_PASSWORD))) throw 'Wrong email or password';
      let u = d.users.find(x => x.email === admEmail(d)); if (!u) { u = addUser(d, admEmail(d), 'Admin', null); await save(d); } return out(200, { t: mk(u.id) });
    }
    if (a === 'login') { const em = String(b.email || '').trim().toLowerCase(); let u = d.users.find(x => x.email === em);
      if (!u) { if (!/^\S+@\S+\.\S+$/.test(em) || em === admEmail(d)) throw 'Wrong email or password'; if (String(b.pw || '').length < 6) throw 'New email: choose a password with 6 or more characters'; u = addUser(d, em, '', b.pw, b.ref); u.ask = 1; await save(d); }
      else if (u.ban || !u.pw || !cp(b.pw, u.pw)) throw 'Wrong email or password';
      return out(200, { t: mk(u.id) }); }
    if (a === 'forgot') {
      const em = String(b.email || '').trim().toLowerCase(), now = Date.now();
      if (!d.set.gmail || !d.set.app_pw) throw 'Password reset is not set up';
      const u = d.users.find(x => x.email === em && !x.ban);
      d.otp = (d.otp || []).filter(x => x.exp > now);
      if (u && em !== admEmail(d) && !d.otp.some(x => x.em === em && x.exp - now > 540000)) {
        const code = String(C.randomInt(100000, 1000000));
        d.otp = d.otp.filter(x => x.em !== em); d.otp.push({ em, h: hm(em + ':' + code), exp: now + 600000, tries: 0 }); await save(d);
        await require('nodemailer').createTransport({ service: 'gmail', connectionTimeout: 10000, socketTimeout: 20000, auth: { user: d.set.gmail.trim(), pass: d.set.app_pw.replace(/\s/g, '') } })
          .sendMail({ from: { name: d.set.shop_name, address: d.set.gmail.trim() }, to: em, subject: code + ' is your ' + d.set.shop_name + ' code', text: 'Your password reset code is ' + code + '. It is valid for 10 minutes. If you did not ask for it, ignore this email.' });
      }
      return out(200, { ok: 1 });
    }
    if (a === 'reset') {
      const em = String(b.email || '').trim().toLowerCase(), o = (d.otp || []).find(x => x.em === em && x.exp > Date.now());
      if (String(b.pw || '').length < 6) throw 'Password must be 6 or more characters';
      if (!o || o.tries >= 5) throw 'Code expired. Ask for a new one';
      if (o.h !== hm(em + ':' + String(b.code || '').trim())) { o.tries++; await save(d); throw 'Wrong code'; }
      const u = d.users.find(x => x.email === em && !x.ban); if (!u) throw 'Code expired. Ask for a new one';
      u.pw = hp(b.pw); d.otp = d.otp.filter(x => x !== o); await save(d); return out(200, { t: mk(u.id) });
    }
    if (a === 'register') {
      const em = String(b.email || '').trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(em) || String(b.pw || '').length < 6) throw 'Valid email and 6+ char password required';
      if (em === admEmail(d)) throw 'This email cannot sign up here'; if (d.users.find(x => x.email === em)) throw 'Email already registered'; const u = addUser(d, em, b.name, b.pw, b.ref); dirty = true; await save(d); return out(200, { t: mk(u.id) });
    }
    if (a === 'google') {
      const cid = d.set.google_client_id; const r = await (await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(b.credential || ''), { signal: AbortSignal.timeout(10000) })).json();
      if (!cid || r.aud !== cid || String(r.email_verified) !== 'true') throw 'Google login failed';
      let u = d.users.find(x => x.email === r.email.toLowerCase()); if (!u) { u = addUser(d, r.email.toLowerCase(), r.name, null, b.ref); u.ask = 1; u.gname = r.name || ''; await save(d); } return out(200, { t: mk(u.id) });
    }
    const u = d.users.find(x => x.id === rd(req.headers.authorization) && !x.ban); if (!u) return out(401, { err: 'login' });
    if (a === 'setname') { const name = String(b.name || '').trim().slice(0, 40); if (!name) throw 'Enter your name'; u.name = name; delete u.ask; delete u.gname; await save(d); return out(200, { ok: 1 }); }
    const adm = isAdm(d, u);
    if (d.set.maintenance === '1' && !adm) return out(200, { maint: 1 });
    if (a === 'me') {
      const my = d.orders.filter(o => o.uid === u.id), day = new Date().setHours(0, 0, 0, 0), mon = new Date(new Date().setDate(1)).setHours(0, 0, 0, 0), S = (t) => my.filter(o => o.ts >= t);
      const cnt = {}; d.orders.forEach(o => cnt[o.uid] = (cnt[o.uid] || 0) + 1);
      const jf = (d.folders || []).filter(f => (u.jf || []).includes(f.id)).flatMap(f => f.ch), mych = (d.folders || []).some(f => (u.jf || []).includes(f.id)) || (d.chans || []).some(c => c.k && ((u.jc || []).includes(c.id) || jf.includes(c.id)));
      return out(200, { u: { ...pub(u), mych }, adm, st: { ds: S(day).length, ms: S(mon).length, dr: S(day).reduce((x, o) => x + o.price, 0), mr: S(mon).reduce((x, o) => x + o.price, 0) },
        top: Object.entries(cnt).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([i, n]) => ({ name: (d.users.find(x => x.id == i) || {}).name, n })), friends: d.users.filter(x => x.by === u.id).length });
    }
    if (a === 'catalog') { let V = {}; if (ready(d)) { try { V = await variants(d); } catch (e) { } } return out(200, { cats: d.cats, prods: d.prods, plans: d.plans.map(p => ({ ...p, api: p.variant ? 1 : 0, stock: p.variant && ready(d) ? (noStock(V[p.variant]) ? 0 : 1) : stock(d, p.id) })) }); }
    if (a === 'buy') { const o = await buy(d, u, +b.plan, false, save); dirty = true; return done({ key: o.key, balance: u.balance }); }
    if (a === 'orders') return out(200, { o: d.orders.filter(o => o.uid === u.id).reverse(), dp: d.pays.filter(x => x.uid === u.id).reverse(), ao: d.aorders.filter(x => x.uid === u.id && x.st === 'pending') });
    if (a === 'paynew') {
      const n = Math.floor(+b.amount); if (!gw(d)) throw 'Payment gateway is not set up yet'; if (!(n >= +d.set.topup_min && n <= +d.set.topup_max)) throw `Amount must be between ₹${d.set.topup_min} and ₹${d.set.topup_max}`;
      d.pays.forEach(x => { if (x.uid === u.id && x.st === 'pending') x.st = 'cancelled'; });
      const id = 'fg_' + C.randomBytes(4).toString('hex').toUpperCase(), now = Date.now(), p = { id, uid: u.id, amt: n, created: now, exp: now + Math.max(1, +d.set.qr_expiry || 10) * 60000, st: 'pending' }; d.pays.push(p);
      const uri = `upi://pay?pa=${encodeURIComponent(d.set.upi_id)}&pn=${encodeURIComponent((d.set.upi_name || d.set.shop_name).replace(/[^A-Za-z0-9 ]/g, '') || 'Store')}&am=${n.toFixed(2)}&cu=INR&tn=${id}`;
      const QQ = require('qrcode').create(uri, { errorCorrectionLevel: 'H' }), qm = { n: QQ.modules.size, d: Array.from(QQ.modules.data).join('') }; const qr = await require('qrcode').toDataURL(uri, { margin: 2, width: 640, errorCorrectionLevel: 'M', color: { dark: '#d6001c', light: '#ffffff' } }); dirty = true; return done({ id, amt: n, exp: p.exp, qr, qm, upi: d.set.upi_id, link: uri });
    }
    if (a === 'paycancel') { d.pays.forEach(x => { if (x.uid === u.id && x.id === b.id && x.st === 'pending') x.st = 'cancelled'; }); dirty = true; return done({ ok: 1 }); }
    if (a === 'payauto') {
      const p = d.pays.find(x => x.uid === u.id && x.id === b.id); if (!p) throw 'Order not found';
      if (p.st === 'paid') return out(200, { st: 'paid', amt: p.amt, balance: u.balance });
      if (p.st !== 'pending') return out(200, { st: p.st });
      if (Date.now() > p.exp + 10 * 60000) { p.st = 'expired'; await save(d); return out(200, { st: 'expired' }); }
      return out(200, { st: 'pending' });
    }
    if (a === 'payverify') {
      const p = d.pays.find(x => x.uid === u.id && x.id === b.id && x.st === 'pending'), ref = String(b.utr || '').trim(); if (!p) throw 'This payment is no longer active. Create a new QR.';
      if (!/^[A-Za-z0-9_-]{10,40}$/.test(ref)) throw 'Enter a valid UTR / Transaction ID (letters and numbers only).';
      if (Date.now() > p.exp + 10 * 60000) { p.st = 'expired'; await save(d); throw 'QR expired. Create a new one.'; }
      if (d.pays.some(x => x.st === 'paid' && x.utr && x.utr.toLowerCase() === ref.toLowerCase())) throw 'This UTR was already used.';
      let r; try { r = await claim(d, ref, p); } catch (e) { console.error('gmail check', e.message); throw e.authenticationFailed ? 'Gmail login failed. Please contact support.' : 'Could not check payments right now. Try again in a minute.'; }
      if (r === 'ok') { p.st = 'paid'; p.utr = ref; u.balance += p.amt; const rf = d.users.find(y => y.id === u.by); if (rf) rf.balance += Math.floor(p.amt * (+d.set.ref_pay || 0) / 100); await save(d); return out(200, { ok: 1, amt: p.amt, balance: u.balance }); }
      await save(d); throw r === 'used' ? 'This payment was already used.' : r === 'amount' ? 'Amount in the payment does not match the QR amount.' : 'Payment not received yet. Try again in a minute.';
    }
    if (a === 'rsunlock') {
      if (d.set.reseller_on !== '1') throw 'Reseller panel is disabled'; if (u.rs) throw 'Already unlocked';
      const fee = Math.max(0, Math.round(+d.set.reseller_fee || 0)); if (u.balance < fee) throw 'Insufficient balance - deposit \u20b9' + fee + ' first to unlock';
      u.balance -= fee; u.rs = 1; dirty = true; return done({ ok: 1, balance: u.balance });
    }
    if (a === 'ch') {
      const C1 = d.chans || [], F = d.folders || [], emo = d.emo || [], k = String(b.k || '');
      if (k) {
        const join = async (key, id) => { if (!b.join) return; u[key] = u[key] || []; if (!u[key].includes(id)) { u[key].push(id); await save(d); } };
        const f = F.find(x => x.k === k); if (f) await join('jf', f.id); if (f) return out(200, { joined: adm || (u.jf || []).includes(f.id) ? 1 : 0, folder: { name: f.name, ch: f.ch.map(i => C1.find(x => x.id === i)).filter(Boolean).map(x => ({ name: x.name, desc: x.desc, k: x.k })) } });
        const c = C1.find(x => x.k === k); if (c) await join('jc', c.id); if (c) return out(200, { c, emo, joined: adm || (u.jc || []).includes(c.id) || F.some(x => (u.jf || []).includes(x.id) && x.ch.includes(c.id)) ? 1 : 0 }); throw 'This link is not valid';
      }
      if (!adm) { // the user's joined channels; a joined folder brings in all its channels, new ones too
        const ids = new Set([...(u.jc || []), ...F.filter(f => (u.jf || []).includes(f.id)).flatMap(f => f.ch)]);
        const inF = new Set(F.filter(f => (u.jf || []).includes(f.id)).flatMap(f => f.ch));
        return out(200, { myf: F.filter(f => (u.jf || []).includes(f.id)).map(f => ({ name: f.name, k: f.k, n: f.ch.length })), mine: C1.filter(x => ids.has(x.id) && !inF.has(x.id) && x.k).map(x => ({ name: x.name, desc: x.desc, k: x.k })) });
      }
      const miss = C1.filter(x => !x.k); if (miss.length) { miss.forEach(x => x.k = C.randomBytes(12).toString('hex')); await save(d); }
      return out(200, { ch: C1, folders: F, emo, dash: d.dash === undefined ? (F.find(f => d.tgs && f.tg === d.tgs.chat) || {}).id : d.dash });
    }
    if (a === 'tix') return out(200, { t: d.tix.filter(x => x.uid === u.id).reverse() });
    if (a === 'tixnew') { d.tix.push({ id: nid(d), uid: u.id, sub: String(b.sub).slice(0, 100), msg: String(b.msg).slice(0, 1000), reply: '', ts: Date.now() }); dirty = true; return done({ ok: 1 }); }
    if (a === 'pw') { if (String(b.pw).length < 6) throw 'Min 6 characters'; u.pw = hp(b.pw); dirty = true; return done({ ok: 1 }); }
    // ---- admin ----
    if (!a.startsWith('adm') || !adm) throw 'Unknown action';
    const T = { cats: d.cats, prods: d.prods, plans: d.plans };
    if (a === 'adm.get') return out(200, { set: d.set, cats: d.cats, prods: d.prods, plans: d.plans.map(p => ({ ...p, stock: stock(d, p.id) })), pays: d.pays.slice(-50).reverse(), held: d.aorders.filter(x => x.st === 'pending'), users: d.users.map(x => ({ id: x.id, email: x.email, name: x.name, balance: x.balance, ban: x.ban, rs: x.rs ? 1 : 0 })), tix: d.tix.slice(-50).reverse(), sold: d.orders.length, rev: d.orders.reduce((x, o) => x + o.price, 0) });
    if (a === 'adm.apitest') { if (!ready(d)) throw 'Set Keys Panel API URL + key and turn it ON first'; const r = await panel(d, 'balance'); if (!r.ok) throw String(r.error || 'API error'); return out(200, { ok: 1, username: r.username, is_reseller: r.is_reseller, wallet_balance: r.wallet_balance }); }
    if (a === 'adm.variants') { if (!ready(d)) throw 'Set Keys Panel API URL + key and turn it ON first'; VC.t = 0; return out(200, { v: Object.values(await variants(d)) }); }
    if ((a === 'adm.add' || a === 'adm.upd') && b.t === 'plans' && b.o && 'variant' in b.o) { b.o.variant = Math.max(0, Math.floor(+b.o.variant) || 0); if (b.o.variant && ready(d)) { VC.t = 0; const V = await variants(d); if (!V[b.o.variant]) throw 'Variant ID ' + b.o.variant + ' not found in Keys Panel'; } }
    if ((a === 'adm.add' || a === 'adm.upd') && b.t === 'prods' && b.o && 'video' in b.o) { b.o.video = String(b.o.video || '').trim(); if (b.o.video && !/^(https:\/\/|\/api\?m=[a-f0-9]{24}$)/i.test(b.o.video)) throw 'Video link must start with https://'; }
    if (a === 'adm.ch') {
      d.chans = d.chans || []; d.emo = d.emo || []; d.folders = d.folders || [];
      const M = /^\/api\?m=[a-f0-9]{24}$/, c = d.chans.find(x => x.id === +b.id);
      const drop = async url => { if (!M.test(url)) return; const id = url.slice(-24), m = JSON.parse(await kv('GET', 'media:' + id) || 'null'); if (m && !m.tg) for (let i = 0; i < Math.ceil(m.size / m.cs); i++) await kv('DEL', 'media:' + id + ':' + i); await kv('DEL', 'media:' + id); };
      if (b.op === 'add') { const name = String(b.name || '').trim().slice(0, 60); if (!name) throw 'Enter a channel name'; const id = nid(d); d.chans.push({ id, k: C.randomBytes(12).toString('hex'), name, desc: String(b.desc || '').slice(0, 200), posts: [] }); const f = d.folders.find(x => x.id === +b.folder); if (f) f.ch.push(id); }
      else if (b.op === 'del' && c) { for (const p of c.posts) for (const f of p.files) await drop(f.url); d.chans = d.chans.filter(x => x !== c); }
      else if (b.op === 'post' && c) {
        const text = String(b.text || '').slice(0, 4000), files = (b.files || []).filter(f => M.test(f.url)).slice(0, 5).map(f => ({ url: f.url, name: String(f.name).slice(0, 100), type: String(f.type), size: +f.size }));
        if (!text.trim() && !files.length) throw 'Write something or add a file';
        c.posts.push({ id: nid(d), text, files, font: /^\w{0,12}$/.test(b.font || '') ? b.font || '' : '', ts: Date.now() }); if (c.posts.length > 200) for (const f of c.posts.shift().files) await drop(f.url);
      } else if (b.op === 'delpost' && c) { const p = c.posts.find(x => x.id === +b.post); if (p) { for (const f of p.files) await drop(f.url); c.posts = c.posts.filter(x => x !== p); } }
      else if (b.op === 'fadd') { const name = String(b.name || '').trim().slice(0, 60); if (!name) throw 'Enter a folder name'; d.folders.push({ id: nid(d), k: C.randomBytes(12).toString('hex'), name, ch: [] }); }
      else if (b.op === 'fset') { const f = d.folders.find(x => x.id === +b.id); if (f) f.ch = (b.ch || []).map(Number).filter(i => d.chans.some(x => x.id === i)); }
      else if (b.op === 'fdash') d.dash = b.on ? +b.id : 0;
      else if (b.op === 'fdel') d.folders = d.folders.filter(x => x.id !== +b.id);
      else if (b.op === 'tgpeek') { // step 1: find the post, show what it holds. Nothing is copied yet.
        const l = TGL.exec(String(b.link || '').trim()); if (!l) throw 'Paste a Telegram post link, like https://t.me/channel/123';
        let r = null, why = '';
        if (d.set.tg_token && d.set.tg_chat) { try { r = await tgViaBot(d, l); } catch (e) { why = String(e && e.message || e); } }
        if (!r) { try { r = await tgViaWeb(l); } catch (e) { r = null; } }
        if (!r) throw (l[1] ? 'This is a private chat link. Add your bot to that channel/group (as admin for a channel), set its token and your chat ID in Admin > Telegram Import, then try again.' : 'Could not read that post. ' + (why ? '(' + why + ') ' : '') + 'If it is a private or protected channel, add your bot there as admin and set the bot token and chat ID in Admin > Telegram Import.');
        if (r.src === 'web') { const bot = !(d.set.tg_token && d.set.tg_chat) ? 'Bot is not set: fill the bot token and your chat ID in Admin > Telegram Import.' : 'Bot could not read it: ' + why + ' (add the bot to that channel/group, as admin for a channel).'; r.warn = (r.warn ? r.warn + ' ' : '') + (r.warn || !r.files.length ? bot : ''); }
        if (!r.text && !r.files.length) throw 'Nothing to copy in that post';
        const tok = C.randomBytes(8).toString('hex'); await kv('SET', 'tgp:' + tok, JSON.stringify(r), 'EX', 900);
        return out(200, { tok, src: r.src, text: r.text.slice(0, 4096), files: r.files.map(f => ({ kind: f.kind, name: f.name, type: f.type, size: f.size })), warn: r.warn || '' });
      }
      else if (b.op === 'tg' && c) { // step 2: copy only what the admin chose (media / caption)
        const r = JSON.parse(await kv('GET', 'tgp:' + String(b.tok || '').replace(/[^a-f0-9]/g, '')) || 'null'); if (!r) throw 'This preview expired. Paste the link again.';
        const wantM = b.media === 1 || b.media === true || b.media === '1', wantC = b.cap === 1 || b.cap === true || b.cap === '1';
        if (!wantM && !wantC) throw 'Choose what to copy: media, caption, or both';
        if (wantM && !r.files.length && !wantC) throw 'This post has no media';
        if (wantC && !r.text && !wantM) throw 'This post has no caption or text';
        const text = wantC ? String(r.text || '').slice(0, 4096) : '', files = [];
        if (wantM) for (const f of r.files.slice(0, 5)) files.push(await tgStore(d, f));
        if (!text.trim() && !files.length) throw 'Nothing to copy';
        c.posts.push({ id: nid(d), text, files, ts: Date.now() }); if (c.posts.length > 200) for (const f of c.posts.shift().files) await drop(f.url);
        await kv('DEL', 'tgp:' + String(b.tok).replace(/[^a-f0-9]/g, ''));
      }
      else if (b.op === 'edit' && c) {
        const name = String(b.name || '').trim().slice(0, 60), k = String(b.k || '').trim();
        if (!name) throw 'Enter a channel name';
        if (k !== c.k) { if (!/^[A-Za-z0-9_-]{4,40}$/.test(k)) throw 'Link name: 4 to 40 letters, numbers, - or _'; if ([...d.chans, ...d.folders].some(x => x.k === k)) throw 'That link name is already used'; c.k = k; }
        c.name = name; c.desc = String(b.desc || '').slice(0, 200);
      }
      else if (b.op === 'editpost' && c) { const p = c.posts.find(x => x.id === +b.post), text = String(b.text || '').slice(0, 4096); if (!p) throw 'Post not found';
        const files = Array.isArray(b.files) ? b.files.map(f => p.files.find(o => o.url === f.url) || (M.test(f.url) ? { url: f.url, name: String(f.name).slice(0, 100), type: String(f.type), size: +f.size } : null)).filter(Boolean).slice(0, 10) : p.files;
        if (!text.trim() && !files.length) throw 'The post cannot be empty'; for (const o of p.files) if (!files.some(f => f.url === o.url)) await drop(o.url);
        p.text = text; p.files = files; if (/^\w{0,12}$/.test(b.font || '')) p.font = b.font || ''; }
      else if (b.op === 'tgsync') { const tk = d.set.tg_token; if (!tk) throw 'Set your bot token in Admin > Telegram Import first';
        if (b.off) { await tgCall(tk, 'deleteWebhook', {}); delete d.tgs; await save(d); return out(200, { ok: 1 }); }
        const url = (process.env.SITE_URL || 'https://' + (process.env.VERCEL_PROJECT_PRODUCTION_URL || req.headers.host)).replace(/\/$/, '') + '/api?tghook=1';
        const info = await tgCall(tk, 'getWebhookInfo', {}); if (info.url && info.url !== url) throw 'This bot is already used by another app. Make a new bot for the site';
        d.tgs = { ...d.tgs, secret: (d.tgs && d.tgs.secret) || C.randomBytes(24).toString('hex'), chat: d.tgs && d.tgs.chat, code: C.randomBytes(4).toString('hex'), exp: Date.now() + 36e5 };
        if (+b.apiId && b.apiHash) { d.tgs.apiId = +b.apiId; d.tgs.apiHash = String(b.apiHash).trim(); }
        await save(d); await tgCall(tk, 'setWebhook', { url, secret_token: d.tgs.secret, allowed_updates: ['message', 'edited_message'], max_connections: 1 });
        return out(200, { code: d.tgs.code }); }
      else if (b.op === 'tgstatus') { const tk = d.set.tg_token, s = d.tgs || {}; let admin = 0, err = '';
        if (tk && s.chat) { try { const me = await tgCall(tk, 'getMe', {}); admin = (await tgCall(tk, 'getChatMember', { chat_id: s.chat, user_id: me.id })).status === 'administrator' ? 1 : 0; const w = await tgCall(tk, 'getWebhookInfo', {}); err = w.url ? (w.last_error_date > Date.now() / 1000 - 600 ? w.last_error_message : '') : 'Webhook is off. Press Get code again'; } catch (e) { err = String(e); } }
        return out(200, { waiting: s.code ? 1 : 0, chat: s.chat || '', title: s.title || '', todo: s.todo ? 1 : 0, api: s.apiId && s.apiHash ? 1 : 0, admin, err }); }
      else if (b.op === 'tghist') { // copy old topic messages, oldest first
        const tk = d.set.tg_token, s = d.tgs || {}, box = d.set.tg_chat;
        if (!s.chat) throw 'Connect the group first (Get code)';
        if (!box || String(box) === s.chat) throw 'Set your own chat ID in Admin > Telegram Import';
        const apiId = +b.apiId || s.apiId, apiHash = String(b.apiHash || '').trim() || s.apiHash;
        if (!apiId || !apiHash) throw 'Enter API ID and API Hash from my.telegram.org';
        const { TelegramClient, Api } = require('telegram'), { StringSession } = require('telegram/sessions'), bigInt = require('big-integer');
        const client = new TelegramClient(new StringSession(s.sess || ''), apiId, apiHash, { connectionRetries: 2 });
        client.setLogLevel('error');
        try {
          await client.start({ botAuthToken: tk, onError: e => { throw e; } });
          d.tgs = { ...s, apiId, apiHash, sess: client.session.save() }; await save(d);
          const channel = new Api.InputChannel({ channelId: bigInt(s.chat.replace(/^-100/, '')), accessHash: bigInt(0) });
          const read = async ids => (await client.invoke(new Api.channels.GetMessages({ channel, id: ids.map(id => new Api.InputMessageID({ id })) }))).messages;
          let last = +b.last || s.last;
          if (!last) { const t = await tgCall(tk, 'sendMessage', { chat_id: s.chat, text: 'Copying old posts…', disable_notification: true }); last = t.message_id; await tgCall(tk, 'deleteMessage', { chat_id: s.chat, message_id: t.message_id }).catch(() => { }); }
          let from = Math.max(1, s.from || 1), done = 0, wait = 0, skipped = 0;
          const info = await tgCall(tk, 'getChat', { chat_id: s.chat });
          const list = await read(Array.from({ length: Math.max(0, Math.min(50, last - from + 1)) }, (_, i) => from + i));
          const thread = m => m.replyTo && m.replyTo.forumTopic ? m.replyTo.replyToTopId || m.replyTo.replyToMsgId : 0;
          const roots = [...new Set(list.map(thread).filter(Boolean))], names = {};
          if (roots.length) for (const r of await read(roots)) if (r.action && r.action.title) names[r.id] = r.action.title;
          for (const m of list) {
            if (done >= 8) break;
            const act = m.action && m.action.className, T = act === 'MessageActionTopicCreate' ? m.id : thread(m);
            const have = ((await load()).chans || []).find(c => c.tg === s.chat + ':' + T);
            if (!T || m.className === 'MessageEmpty' || (have && have.posts.some(p => (p.ms || []).includes(m.id)))) { from = m.id + 1; continue; }
            const base = { chat: { id: +s.chat, title: info.title, username: info.username }, is_topic_message: true, message_thread_id: T, message_id: m.id, date: m.date };
            if (act) { if (act === 'MessageActionTopicCreate') await tgSync(d, { message: { ...base, forum_topic_created: { name: m.action.title } } }); }
            else {
              try {
                const r = await tgCall(tk, 'forwardMessage', { chat_id: box, from_chat_id: s.chat, message_id: m.id, disable_notification: true });
                await tgCall(tk, 'deleteMessage', { chat_id: box, message_id: r.message_id }).catch(() => { });
                await tgSync(d, { message: { ...r, ...base, media_group_id: m.groupedId ? String(m.groupedId) : '', reply_to_message: names[T] ? { forum_topic_created: { name: names[T] } } : undefined } });
                done++;
              } catch (e) { const w = /retry after (\d+)/i.exec(String(e)); if (w) { wait = +w[1]; break; } if (/chat not found|bot was blocked/i.test(String(e))) throw 'Open your bot, press Start, then check the chat ID'; skipped++; }
            }
            from = m.id + 1;
          }
          const end = await load(); end.tgs = { ...end.tgs, from, last, todo: from <= last ? 1 : 0 }; await save(end);
          return out(200, { next: from <= last ? from : null, last, done, skipped, wait });
        } finally { await client.destroy().catch(() => { }); }
      }
      else if (b.op === 'emopack') { // import a Telegram emoji / sticker pack, 8 per call
        const tk = d.set.tg_token; if (!tk) throw 'Set your bot token in Admin > Telegram Import first';
        const m = /^(?:(?:https?:\/\/)?(?:t|telegram)\.me\/(?:addemoji|addstickers)\/)?([A-Za-z0-9_]{1,64})\/?$/.exec(String(b.link || '').trim()); if (!m) throw 'Paste a pack link like https://t.me/addemoji/PackName';
        const call = async q => (await (await fetch('https://api.telegram.org/bot' + tk + '/' + q, { signal: AbortSignal.timeout(20000) })).json());
        const set = await call('getStickerSet?name=' + m[1]); if (!set.ok) throw 'Telegram: ' + set.description;
        const all = set.result.stickers, off = Math.max(0, Math.floor(+b.off) || 0), pack = m[1].toLowerCase();
        const got = await Promise.all(all.slice(off, off + 8).map(async (s, i) => {
          if (d.emo.some(x => x.u === s.file_unique_id)) return null;
          try {
            const id = C.randomBytes(12).toString('hex'), t = s.is_video ? 'v' : s.is_animated ? 't' : '';
            if (await kv('SET', 'media:' + id, JSON.stringify({ type: t === 'v' ? 'video/webm' : t ? 'application/gzip' : 'image/webp', size: s.file_size || 1, cs: 262144, emo: 1, tg: s.file_id })) !== 'OK') return 0;
            const tail = '_' + (off + i + 1); let n = pack.slice(0, 20 - tail.length) + tail, k = 1; while (d.emo.some(x => x.n === n)) n = 'e' + (k++) + tail;
            return { n, url: '/api?m=' + id, t, u: s.file_unique_id, p: pack };
          } catch { return 0; }
        }));
        for (const e of got) if (e) { if (d.emo.length >= 600) throw 'Emoji limit (600) reached'; d.emo.push(e); }
        await save(d); return out(200, { total: all.length, next: off + 8 < all.length ? off + 8 : null, added: got.filter(Boolean).length, skipped: got.filter(x => x === null).length, failed: got.filter(x => x === 0).length }); }
      else if (b.op === 'delpack') { for (const x of d.emo.filter(x => x.p === b.name)) await drop(x.url); d.emo = d.emo.filter(x => x.p !== b.name); }
      else if (b.op === 'emo') { const n = String(b.name || '').toLowerCase(); if (!/^[a-z0-9_]{1,20}$/.test(n) || !M.test(b.url)) throw 'Emoji name: a-z, 0-9, _ only'; if (d.emo.length >= 600 || d.emo.some(x => x.n === n)) throw 'Name already used or limit reached';
        const mid = b.url.slice(-24), mm = JSON.parse(await kv('GET', 'media:' + mid) || 'null'); if (!mm || !mm.tg) { await drop(b.url); throw 'Set the bot token and your chat ID in Admin > Telegram Import first'; }
        await kv('SET', 'media:' + mid, JSON.stringify({ ...mm, emo: 1 })); d.emo.push({ n, url: b.url }); }
      else if (b.op === 'delemo') { for (const x of d.emo.filter(x => x.n === b.name)) await drop(x.url); d.emo = d.emo.filter(x => x.n !== b.name); }
      else throw 'Unknown action';
      await save(d); return out(200, { ok: 1 });
    }
    if (a === 'adm.media') {
      const id = String(b.id), i = +b.i, size = +b.size, cs = 262144, total = Math.ceil(size / cs);
      if (!/^[a-f0-9]{24}$/.test(id) || !/^(video\/(mp4|webm)|audio\/(mpeg|mp3|mp4|aac|ogg|wav|x-wav|x-m4a)|image\/(png|jpeg|gif|webp)|application\/octet-stream)$/.test(b.type)) throw 'This file type is not supported';
      if (!(size > 0 && size <= 20 * 1048576) || !Number.isInteger(i) || i < 0 || i >= total || String(b.data).length > 700000) throw 'File must be under 20 MB';
      if (await kv('SET', 'media:' + id + ':' + i, b.data) !== 'OK') throw 'Upload failed: storage is full or unavailable';
      if (i === total - 1) {
        const meta = { type: b.type, size, cs };
        if (d.set.tg_token && d.set.tg_chat) {
          const parts = []; for (let n = 0; n < total; n++) parts.push(Buffer.from(await kv('GET', 'media:' + id + ':' + n) || '', 'base64'));
          const fd = new FormData(); fd.append('chat_id', d.set.tg_chat); fd.append('disable_content_type_detection', 'true'); fd.append('document', new Blob(parts), String(b.name || 'file').slice(0, 100));
          const j = await (await fetch('https://api.telegram.org/bot' + d.set.tg_token + '/sendDocument', { method: 'POST', body: fd, signal: AbortSignal.timeout(40000) })).json(); if (!j.ok) { for (let n = 0; n < total; n++) await kv('DEL', 'media:' + id + ':' + n); throw 'Telegram: ' + j.description; }
          const x = j.result.document || j.result.animation || j.result.video || j.result.audio || j.result.sticker; meta.tg = x.file_id;
          for (let n = 0; n < total; n++) await kv('DEL', 'media:' + id + ':' + n);
        }
        await kv('SET', 'media:' + id, JSON.stringify(meta));
      }
      return out(200, { url: '/api?m=' + id });
    }
    if (a === 'adm.bulk') {
      const clean = s => String(s).replace(/\s*\[\d{15,25}\]/g, '').trim(), norm = s => clean(s).replace(/[\p{So}\p{Sk}\p{Cf}\uFE0F]/gu, '').toLowerCase().replace(/\s+/g, ' ').trim() || clean(s);
      const items = [], errs = []; let cat, prod, plan, inKeys = false;
      String(b.text || '').replace(/^\uFEFF/, '').split(/\r?\n/).forEach((raw, i) => {
        const line = raw.trim(); if (!line || line.startsWith('#')) return;
        const m = line.match(/^(category|product|plan|keys|video)\s*:\s*(.*)$/i), bad = w => errs.push('Line ' + (i + 1) + ': ' + w);
        if (!m) { if (inKeys && !line.includes('|')) plan.keys.push(line); else bad('not understood'); return; }
        const k = m[1].toLowerCase(), v = m[2].trim(); inKeys = false;
        if (k === 'keys') { if (!plan) return bad('Keys needs a Plan above it'); inKeys = true; if (v) plan.keys.push(v); return; }
        if (!v) return bad('value missing');
        if (k === 'category') { cat = { name: clean(v), prods: [] }; items.push(cat); prod = plan = null; }
        else if (k === 'product') { plan = prod = null; if (!cat) return bad('Product needs a Category above it'); prod = { name: clean(v), plans: [] }; cat.prods.push(prod); }
        else if (k === 'video') { if (!prod || !/^https:\/\//i.test(v)) return bad('Video needs a Product above it and an https link'); prod.video = v; }
        else { plan = null; if (!prod) return bad('Plan needs a Product above it');
          const q = v.split('|').map(x => x.trim()), price = Math.round(+String(q[1]).replace('₹', '')), vr = q[2] && q[2] !== '-' ? q[2] : '';
          if (q.length < 2 || q.length > 3 || !q[0] || !(price > 0) || (vr && !/^\d{1,12}$/.test(vr))) return bad('use  Plan: 1 Day | 80 | 101');
          plan = { name: clean(q[0]), price, variant: vr ? +vr : null, keys: [] }; prod.plans.push(plan); }
      });
      if (!items.length && !errs.length) errs.push('Nothing to add');
      if (errs.length) throw errs.slice(0, 8).join(' | ');
      const ids = items.flatMap(c => c.prods).flatMap(p => p.plans).map(p => p.variant).filter(Boolean);
      if (ids.length && ready(d)) { VC.t = 0; const V = await variants(d), no = ids.filter(x => !V[x]); if (no.length) throw 'Variant ID not found in Keys Panel: ' + no.join(', '); }
      let np = 0, nl = 0, up = 0;
      const get = (list, test, name, make) => list.find(x => test(x) && norm(x.name) === norm(name)) || (list.push(make()), list[list.length - 1]);
      for (const c of items) {
        const dc = get(d.cats, () => true, c.name, () => ({ id: nid(d), name: c.name }));
        for (const p of c.prods) {
          const n0 = d.prods.length, dp = get(d.prods, x => x.cat === dc.id, p.name, () => ({ id: nid(d), cat: dc.id, name: p.name })); np += d.prods.length - n0; if (p.video) dp.video = p.video;
          for (const pl of p.plans) {
            const n1 = d.plans.length, dl = get(d.plans, x => x.prod === dp.id, pl.name, () => ({ id: nid(d), prod: dp.id, name: pl.name, price: pl.price, variant: pl.variant || 0 }));
            if (d.plans.length > n1) nl++; else { up++; dl.price = pl.price; if (pl.variant !== null) dl.variant = pl.variant; }
            for (const k of pl.keys) if (!d.keys.some(x => x.plan === dl.id && x.data === k)) d.keys.push({ id: nid(d), plan: dl.id, data: k, sold: 0 });
          }
        }
      }
      await save(d); return out(200, { msg: 'Done. New products: ' + np + ', new plans: ' + nl + ', updated plans: ' + up });
    }
    if (a === 'adm.addplans') {
      const pr = d.prods.find(x => x.id === +b.prod); if (!pr) throw 'Select a product'; const rows = String(b.lines || '').split('\n').map(x => x.trim()).filter(Boolean); if (!rows.length) throw 'Type at least one plan';
      const list = rows.map(r => { const q = r.split(',').map(x => x.trim()); const price = Math.round(+q[1]); if (!q[0] || q[1] === undefined || q[1] === '' || !(price >= 0)) throw 'Wrong line: "' + r + '" (use: name, price)'; return { name: q[0].slice(0, 60), price, variant: Math.max(0, Math.floor(+q[2]) || 0) }; });
      const needV = list.filter(x => x.variant); if (needV.length && ready(d)) { VC.t = 0; const V = await variants(d); for (const x of needV) if (!V[x.variant]) throw 'Variant ID ' + x.variant + ' not found in Keys Panel'; }
      list.forEach(x => d.plans.push({ id: nid(d), prod: pr.id, ...x })); dirty = true; return done({ ok: 1, n: list.length });
    }
    if (a === 'adm.addplan') { // product -> plan name -> price -> Manual keys (typed) OR Variant ID (typed)
      const pr = d.prods.find(x => x.id === +b.prod); if (!pr) throw 'Select a product';
      const name = String(b.name || '').trim().slice(0, 60); if (!name) throw 'Enter the plan name';
      const price = Math.round(+b.price); if (b.price === '' || b.price == null || !(price >= 0)) throw 'Enter the plan price';
      let variant = 0, keys = [];
      if (b.mode === 'variant') {
        variant = Math.floor(+b.variant) || 0; if (!variant) throw 'Type the Variant ID';
        if (ready(d)) { VC.t = 0; const V = await variants(d); if (!V[variant]) throw 'Variant ID ' + variant + ' not found in Keys Panel'; }
      } else keys = String(b.keys || '').split('\n').map(s => s.trim()).filter(Boolean);
      const id = nid(d); d.plans.push({ id, prod: pr.id, name, price, variant }); keys.forEach(s => d.keys.push({ id: nid(d), plan: id, data: s, sold: 0 }));
      dirty = true; return done({ ok: 1, n: keys.length });
    }
    if (a === 'adm.set') { for (const k of ['link_drops', 'support_link', 'terms_link']) if (k in b.v && String(b.v[k]).trim() && !/^https:\/\//i.test(String(b.v[k]).trim())) throw 'Links must start with https://'; for (const k in b.v) if (k in DEF) d.set[k] = String(b.v[k]).trim(); if ('admin_email' in b.v) d.set.admin_email = d.set.admin_email.toLowerCase(); }
    else if (a === 'adm.add' && T[b.t]) T[b.t].push({ ...b.o, id: nid(d) });
    else if (a === 'adm.upd' && T[b.t]) Object.assign(T[b.t].find(x => x.id === b.id) || {}, b.o);
    else if (a === 'adm.del' && T[b.t]) { const arr = T[b.t], i = arr.findIndex(x => x.id === b.id); if (i > -1) arr.splice(i, 1); }
    else if (a === 'adm.keys') String(b.data).split('\n').map(s => s.trim()).filter(Boolean).forEach(s => d.keys.push({ id: nid(d), plan: +b.plan, data: s, sold: 0 }));
    else if (a === 'adm.held') { const x = d.aorders.find(x => x.id === b.id && x.st === 'pending'); if (x) { if (b.key) { x.st = 'done'; d.orders.push({ id: x.id, uid: x.uid, prod: x.prod, plan: x.plan, price: x.price, key: String(b.key), ts: Date.now() }); } else { x.st = 'refunded'; d.users.find(y => y.id === x.uid).balance += x.price; } } }
    else if (a === 'adm.bal') d.users.find(x => x.id === +b.uid).balance += +b.amt;
    else if (a === 'adm.rs') { const x = d.users.find(x => x.id === +b.uid); x.rs = x.rs ? 0 : 1; }
    else if (a === 'adm.ban') { const x = d.users.find(x => x.id === +b.uid); x.ban = x.ban ? 0 : 1; }
    else if (a === 'adm.reply') d.tix.find(x => x.id === b.id).reply = String(b.reply);
    else if (a === 'adm.export') return out(200, { ...d, users: d.users.map(({ pw, ...r }) => r) });
    else throw 'Unknown admin action';
    dirty = true; return done({ ok: 1 });
  } catch (e) { const m = typeof e === 'string' ? e : 'Server error'; return res.status(400).json({ err: m, ok: false, error: m }); }
};
