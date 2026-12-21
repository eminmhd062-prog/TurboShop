// Vercel serverless API. Storage: Upstash Redis (Vercel Marketplace -> Upstash KV). Env: SESSION_SECRET, ADMIN_EMAIL (+ KV vars added automatically)
const C = require('crypto');
const U = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL, TK = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const SECRET = process.env.SESSION_SECRET || 'change-me';
const DEF = { shop_name: 'KEY SHOP', tagline: 'Instant keys · Secure wallet · 24/7', maintenance: '0', maint_msg: 'We are under maintenance. Please come back soon.', welcome_text: 'Welcome to {shop}, {name}!', howto_text: '1. Deposit balance. 2. Buy Keys. 3. Your key arrives instantly.',
  link_drops: '', drops_label: 'Update File', logo: '', song: '', terms_link: '', support_link: '', admin_email: '', google_client_id: process.env.GOOGLE_CLIENT_ID || '', google_client_secret: '', upi_id: '', upi_name: '', gmail: '', app_pw: '', mail_sender: '',
  qr_expiry: '10', qr_style: 'rounded', qr_eye: 'rounded', qr_color: '#d6001c', qr_grad: 'none', qr_color2: '#7c3aed', qr_eyecol: 'same', qr_eyec: '#d6001c', qr_bg: '#ffffff', qr_logo: '1', qr_lsize: '20', topup_min: '10', topup_max: '5000', api_url: '', api_key: '', api_on: '1', reseller_on: '1', reseller_discount: '50', reseller_fee: '0', ref_join: '10', ref_pay: '5', extra_keys: '' };
const kv = async (...c) => (await (await fetch(U, { method: 'POST', headers: { Authorization: 'Bearer ' + TK }, body: JSON.stringify(c) })).json()).result;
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
const pub = u => ({ id: u.id, name: u.name, email: u.email, balance: u.balance, ref: u.ref, api_key: u.api_key, rs: u.rs ? 1 : 0 });
const stock = (d, pid) => d.keys.filter(k => k.plan === pid && !k.sold).length;
function addUser(d, email, name, pw, ref) {
  const r = ref && d.users.find(x => x.ref === ref);
  const u = { id: nid(d), email, name: name || email.split('@')[0], pw: pw ? hp(pw) : '', balance: 0, ref: C.randomBytes(4).toString('hex'), by: r ? r.id : 0, api_key: 'sk_' + C.randomBytes(16).toString('hex'), rs: 0, ban: 0, ts: Date.now() };
  if (r) r.balance += +d.set.ref_join || 0; d.users.push(u); return u;
}
// ---------- Keys Panel API (same protocol as the bot: x-master-key header, then api_key form field on 401) ----------
const ready = d => d.set.api_on === '1' && !!d.set.api_url && !!d.set.api_key;
async function panel(d, action, params = {}) {
  const url = d.set.api_url.trim(), key = d.set.api_key.trim(); if (!url.startsWith('https://')) throw 'Keys Panel Base URL must start with https://';
  const body = { action, ...params }; if (action === 'buy') body.api_version = 'v2';
  const send = async (data, h) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Mozilla/5.0 ShopBot', ...h }, body: new URLSearchParams(data).toString(), signal: AbortSignal.timeout(25000) }); return [r.status, await r.text()]; };
  let [st, raw] = await send(body, { 'x-master-key': key }); if (st === 401) [st, raw] = await send({ ...body, api_key: key }, {});
  const j = JSON.parse(raw.replace(/^\uFEFF/, '')); if (!j || typeof j !== 'object' || !('ok' in j)) throw 'unexpected API response'; return j;
}
const VC = { t: 0, data: {} };
async function variants(d) { if (Date.now() - VC.t < 60000) return VC.data; const r = await panel(d, 'variants'); if (!r.ok) throw String(r.error || 'API error'); VC.data = {}; (r.variants || []).forEach(v => VC.data[v.variant_id] = v); VC.t = Date.now(); return VC.data; }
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
  const c = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: d.set.gmail.trim(), pass: d.set.app_pw.replace(/\s/g, '') }, logger: false });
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
// Auto-detect: after the user pays through their UPI app, find the matching bank credit mail without asking for the UTR.
// Match = amount equal + mail newer than the QR + (order id appears in the mail OR this is the only pending order with that amount).
async function autoClaim(d, p) {
  const { ImapFlow } = require('imapflow'), { simpleParser } = require('mailparser');
  const c = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: d.set.gmail.trim(), pass: d.set.app_pw.replace(/\s/g, '') }, logger: false });
  await c.connect(); const lock = await c.getMailboxLock('INBOX');
  try {
    const ids = (await c.search({ gmailraw: `from:${d.set.mail_sender.trim()} newer_than:2d` }, { uid: true })) || [];
    const exact = new RegExp('(?<![A-Za-z0-9])' + p.id + '(?![A-Za-z0-9])', 'i');
    const same = d.pays.filter(x => x.st === 'pending' && x.amt === p.amt && Date.now() <= x.exp + 600000).length;
    for (const uid of ids.slice(-15).reverse()) {
      const m = await c.fetchOne(uid, { source: true, labels: true }, { uid: true }), msg = await simpleParser(m.source);
      const text = (msg.subject || '') + '\n' + (msg.text || String(msg.html || '').replace(/<[^>]+>/g, ' '));
      if (!genuine(msg, d.set.mail_sender) || !/received|credited/i.test(text)) continue;
      const ts = msg.date ? +msg.date : 0; if (!ts || ts < p.created - 120000) continue;
      const mid = msg.messageId || 'uid-' + uid; if ((m.labels && m.labels.has('BotUsed')) || d.used.includes(mid)) continue;
      if (Math.round(p.amt * 100) !== recvAmt(text)) continue;
      if (!exact.test(text) && same !== 1) continue; // two people paying the same amount: ask for the UTR instead of guessing
      const um = text.match(/(?<![0-9])([0-9]{12})(?![0-9])/), utr = um ? um[1] : '';
      if (utr && d.pays.some(x => x.st === 'paid' && x.utr === utr)) continue;
      await c.messageFlagsAdd({ uid }, ['BotUsed'], { uid: true, useLabels: true }); d.used.push(mid); p.utr = utr || 'auto-' + p.id; return 'ok';
    }
    return 'none';
  } finally { lock.release(); await c.logout().catch(() => { }); }
}
module.exports = async (req, res) => {
  const out = (c, o) => res.status(c).json(o);
  const mid = req.query && req.query.m;
  if (req.method === 'GET' && mid) { // uploaded video / song, served in pieces
    if (!/^[a-f0-9]{24}$/.test(mid)) return out(404, {});
    const meta = JSON.parse(await kv('GET', 'media:' + mid) || 'null'); if (!meta) return out(404, {});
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
    const done = async o => { if (dirty) await save(d); return out(200, o); };
    // ---------- Reseller API (same protocol as the Keys Panel: x-master-key header OR api_key field; actions balance/variants/buy/status/history) ----------
    const xk = String(req.headers['x-master-key'] || req.headers['x-api-key'] || b.api_key || '').trim();
    if (xk) {
      const fail = (c, m, x) => out(c, { ok: false, error: m, ...x });
      const u = d.users.find(x => x.api_key && x.api_key === xk && !x.ban);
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
    if (a === 'cfg') { const s = d.set; return out(200, { terms: s.terms_link, song: s.song, mail: !!(s.gmail && s.app_pw), shop: s.shop_name, tagline: s.tagline, google: s.google_client_id, maint: s.maintenance, maint_msg: s.maint_msg, welcome: s.welcome_text, howto: s.howto_text, drops: s.link_drops, drops_label: s.drops_label, logo: s.logo, qrs: s.qr_style, qre: s.qr_eye, qrc: s.qr_color, qrg: s.qr_grad, qrc2: s.qr_color2, qrec: s.qr_eyecol, qrecc: s.qr_eyec, qrbg: s.qr_bg, qrl: s.qr_logo, qrls: s.qr_lsize, support: s.support_link, upi: s.upi_id, upi_name: s.upi_name, min: s.topup_min, max: s.topup_max, ref_pay: s.ref_pay, rs: s.reseller_on, disc: s.reseller_discount, rs_fee: s.reseller_fee, gw: gw(d) }); }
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
      await require('nodemailer').createTransport({ service: 'gmail', auth: { user: d.set.gmail.trim(), pass: d.set.app_pw.replace(/\s/g, '') } })
        .sendMail({ from: { name, address: d.set.gmail.trim() }, to: em, subject: 'Sign in to ' + name, text: 'Open this link to sign in (valid 15 minutes, one time):\n' + link });
      return out(200, { ok: 1 });
    }
    if (a === 'magicin') {
      const hh = C.createHash('sha256').update(String(b.k || '')).digest('hex'), m = (d.ml || []).find(x => x.h === hh && x.exp > Date.now());
      if (!m) throw 'This sign-in link has expired or was already used';
      d.ml = d.ml.filter(x => x !== m);
      let u = d.users.find(x => x.email === m.em); if (u && u.ban) throw 'Account blocked'; if (!u) u = addUser(d, m.em, '', null, m.ref);
      await save(d); return out(200, { t: mk(u.id) });
    }
    if (a === 'login' && process.env.ADMIN_PASSWORD && String(b.email || '').trim().toLowerCase() === admEmail(d)) {
      const H = x => C.createHash('sha256').update(String(x)).digest();
      if (!C.timingSafeEqual(H(b.pw), H(process.env.ADMIN_PASSWORD))) throw 'Wrong email or password';
      let u = d.users.find(x => x.email === admEmail(d)); if (!u) { u = addUser(d, admEmail(d), 'Admin', null); await save(d); } return out(200, { t: mk(u.id) });
    }
    if (a === 'login') { const u = d.users.find(x => x.email === String(b.email).trim().toLowerCase()); if (!u || u.ban || !u.pw || !cp(b.pw, u.pw)) throw 'Wrong email or password'; return out(200, { t: mk(u.id) }); }
    if (a === 'register') {
      const em = String(b.email || '').trim().toLowerCase(); if (!/^\S+@\S+\.\S+$/.test(em) || String(b.pw || '').length < 6) throw 'Valid email and 6+ char password required';
      if (em === admEmail(d)) throw 'This email cannot sign up here'; if (d.users.find(x => x.email === em)) throw 'Email already registered'; const u = addUser(d, em, b.name, b.pw, b.ref); dirty = true; await save(d); return out(200, { t: mk(u.id) });
    }
    if (a === 'google') {
      const cid = d.set.google_client_id; const r = await (await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(b.credential || ''))).json();
      if (!cid || r.aud !== cid || String(r.email_verified) !== 'true') throw 'Google login failed';
      let u = d.users.find(x => x.email === r.email.toLowerCase()); if (!u) { u = addUser(d, r.email.toLowerCase(), r.name, null, b.ref); await save(d); } return out(200, { t: mk(u.id) });
    }
    const u = d.users.find(x => x.id === rd(req.headers.authorization) && !x.ban); if (!u) return out(401, { err: 'login' });
    const adm = isAdm(d, u);
    if (d.set.maintenance === '1' && !adm) return out(200, { maint: 1 });
    if (a === 'me') {
      const my = d.orders.filter(o => o.uid === u.id), day = new Date().setHours(0, 0, 0, 0), mon = new Date(new Date().setDate(1)).setHours(0, 0, 0, 0), S = (t) => my.filter(o => o.ts >= t);
      const cnt = {}; d.orders.forEach(o => cnt[o.uid] = (cnt[o.uid] || 0) + 1);
      return out(200, { u: pub(u), adm, st: { ds: S(day).length, ms: S(mon).length, dr: S(day).reduce((x, o) => x + o.price, 0), mr: S(mon).reduce((x, o) => x + o.price, 0) },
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
      let r = 'none'; try { r = await autoClaim(d, p); } catch (e) { return out(200, { st: 'pending' }); }
      if (r !== 'ok') return out(200, { st: 'pending' });
      p.st = 'paid'; u.balance += p.amt; const rf = d.users.find(y => y.id === u.by); if (rf) rf.balance += Math.floor(p.amt * (+d.set.ref_pay || 0) / 100); await save(d);
      return out(200, { st: 'paid', amt: p.amt, balance: u.balance });
    }
    if (a === 'payverify') {
      const p = d.pays.find(x => x.uid === u.id && x.id === b.id && x.st === 'pending'), ref = String(b.utr || '').trim(); if (!p) throw 'This payment is no longer active. Create a new QR.';
      if (!/^[A-Za-z0-9]{6,30}$/.test(ref)) throw 'Enter a valid UTR / Transaction ID (letters and numbers only).';
      if (Date.now() > p.exp + 10 * 60000) { p.st = 'expired'; await save(d); throw 'QR expired. Create a new one.'; }
      if (d.pays.some(x => x.st === 'paid' && x.utr && x.utr.toLowerCase() === ref.toLowerCase())) throw 'This UTR was already used.';
      let r; try { r = await claim(d, ref, p); } catch (e) { throw 'Could not check payments right now. Try again in a minute.'; }
      if (r === 'ok') { p.st = 'paid'; p.utr = ref; u.balance += p.amt; const rf = d.users.find(y => y.id === u.by); if (rf) rf.balance += Math.floor(p.amt * (+d.set.ref_pay || 0) / 100); await save(d); return out(200, { ok: 1, amt: p.amt, balance: u.balance }); }
      await save(d); throw r === 'used' ? 'This payment was already used.' : r === 'amount' ? 'Amount in the payment does not match the QR amount.' : 'Payment not received yet. Try again in a minute.';
    }
    if (a === 'rsunlock') {
      if (d.set.reseller_on !== '1') throw 'Reseller panel is disabled'; if (u.rs) throw 'Already unlocked';
      const fee = Math.max(0, Math.round(+d.set.reseller_fee || 0)); if (u.balance < fee) throw 'Insufficient balance - deposit \u20b9' + fee + ' first to unlock';
      u.balance -= fee; u.rs = 1; dirty = true; return done({ ok: 1, balance: u.balance });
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
    if (a === 'adm.media') {
      const id = String(b.id), i = +b.i, size = +b.size, cs = 524288, total = Math.ceil(size / cs);
      if (!/^[a-f0-9]{24}$/.test(id) || !/^(video\/(mp4|webm)|audio\/(mpeg|mp3|mp4|aac|ogg|wav|x-wav|x-m4a))$/.test(b.type)) throw 'Only MP4 / WEBM video or MP3 / M4A / OGG song';
      if (!(size > 0 && size <= 20 * 1048576) || !Number.isInteger(i) || i < 0 || i >= total || String(b.data).length > 700000) throw 'File must be under 20 MB';
      if (await kv('SET', 'media:' + id + ':' + i, b.data) !== 'OK') throw 'Upload failed: storage is full or unavailable';
      if (i === total - 1) await kv('SET', 'media:' + id, JSON.stringify({ type: b.type, size, cs }));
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
