'use strict';
const crypto = require('node:crypto'), fs = require('node:fs'), fsp = fs.promises, path = require('node:path'), { promisify } = require('node:util');
const Fastify = require('fastify'), E = require('../public/engine.js'), { open } = require('./db.js'), pages = require('./pages.js');
const scrypt = promisify(crypto.scrypt), DAY = 864e5, HOUR = 36e5, SESSION = 30 * DAY;
const id = () => crypto.randomBytes(12).toString('base64url'), secret = () => crypto.randomBytes(32).toString('base64url'), sha = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const SC = { N: 2 ** 15, r: 8, p: 3, maxmem: 128 * 2 ** 20 };
async function hashPass(p) { const salt = crypto.randomBytes(16); return `s1$${salt.toString('base64')}$${(await scrypt(p.normalize('NFKC'), salt, 32, SC)).toString('base64')}`; }
async function checkPass(p, h) { const [, a, b] = h.split('$'), x = await scrypt(p.normalize('NFKC'), Buffer.from(a, 'base64'), 32, SC); return crypto.timingSafeEqual(x, Buffer.from(b, 'base64')); }
const DEFAULTS = { company: '', address: '', ico: '', vatid: '', phone: '', email: '', terms: '', lang: 'sk', cur: 'EUR', vat: 23, markup: 25, valid: 30, follow: 3, rules: '' };

module.exports = async function build(cfg, over = {}) {
  const now = () => (over.now ? over.now() : Date.now());
  const app = Fastify({ logger: over.logger ?? { level: cfg.logLevel, redact: ['req.headers.cookie', 'req.headers.authorization'], serializers: { req: r => ({ method: r.method, url: String(r.url).replace(/(\/(?:q|public)\/)[\w-]+/, '$1…'), ip: r.ip }) } }, ...(cfg.rail ? { rewriteUrl: q => { const ip = q.headers['x-real-ip']; if (typeof ip === 'string' && ip) q.headers['x-forwarded-for'] = ip; else delete q.headers['x-forwarded-for']; return q.url; } } : {}), trustProxy: cfg.proxy ? (a, hop) => hop < cfg.proxy : false, bodyLimit: 2 ** 20, genReqId: id, routerOptions: { maxParamLength: 200 } });
  const db = open(cfg.data), mail = require('./mail.js')(cfg, app.log), ai = over.ai || require('./ai.js')(cfg), FILES = path.join(cfg.data, 'files');
  const stripe = cfg.stripe.key ? new (require('stripe'))(cfg.stripe.key, { maxNetworkRetries: 2, timeout: 20000, ...(cfg.stripe.host ? { host: new URL(cfg.stripe.host).hostname, port: new URL(cfg.stripe.host).port, protocol: 'http' } : {}) }) : null;
  const fail = (code, status = 400, extra) => Object.assign(new Error(code), { statusCode: status, code, extra, known: true });
  const audit = (u, action, detail = '') => db.run('INSERT INTO audit(org_id,user_id,action,detail,at) VALUES(?,?,?,?,?)', u?.org_id ?? null, u?.id ?? null, action, String(detail).slice(0, 300), now());
  const str = (v, n, code) => { if (typeof v !== 'string' || !v.trim() || v.length > n) throw fail(code || 'bad_input'); return v.trim(); };
  const email = v => { const e = str(v, 200, 'bad_email').toLowerCase(); if (!/^[^\s@<>,;"']+@[^\s@<>,;"']+\.[a-z]{2,}$/i.test(e)) throw fail('bad_email'); return e; };
  const pass = v => { if (typeof v !== 'string' || v.length < 10 || v.length > 200) throw fail('weak_password'); if (/^(.)\1+$|^(1234567890|password|heslo|qwertyuiop)/i.test(v)) throw fail('weak_password'); return v; };
  const lang = v => ['sk', 'cs', 'en'].includes(v) ? v : 'sk';

  // Awaited: these must be in place before any route is defined, or the limits silently do nothing.
  await app.register(require('@fastify/cookie'));
  await app.register(require('@fastify/helmet'), { contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'none'"], scriptSrc: ["'self'", "'wasm-unsafe-eval'"], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], fontSrc: ["'self'", 'data:'], connectSrc: ["'self'"], workerSrc: ["'self'", 'blob:'], formAction: ["'self'"], baseUri: ["'none'"], frameAncestors: ["'none'"], manifestSrc: ["'self'"] } }, hsts: cfg.prod ? { maxAge: 31536000, includeSubDomains: false } : false, referrerPolicy: { policy: 'same-origin' }, crossOriginEmbedderPolicy: false });
  await app.register(require('@fastify/rate-limit'), { max: 600, timeWindow: '1 minute', errorResponseBuilder: (r, c) => Object.assign(fail('slow_down', 429), { extra: { wait: Math.ceil(c.ttl / 1000) } }) });
  app.setErrorHandler((e, req, rep) => {
    const st = e.statusCode || 500;
    if (st >= 500 && !e.known) { mail.alert('Server error', `${req.method} ${req.routeOptions?.url}: ${e.stack || e}`); return rep.code(500).send({ error: 'server' }); }
    rep.code(st).send({ error: e.known ? e.code : st === 413 ? 'too_large' : st === 429 ? 'slow_down' : 'bad_input', ...(e.extra || {}) });
  });
  app.setNotFoundHandler((req, rep) => req.url.startsWith('/api/') ? rep.code(404).send({ error: 'not_found' }) : rep.code(404).type('text/html').send(pages.notFound(cfg)));

  // ---------- sessions ----------
  const COOKIE = cfg.prod ? '__Host-qd' : 'qd', copt = { path: '/', httpOnly: true, sameSite: 'lax', secure: cfg.prod };
  function signIn(rep, user) { const t = secret(); db.run('INSERT INTO sessions VALUES(?,?,?,?)', sha(t), user.id, now(), now() + SESSION); db.run('UPDATE users SET seen=? WHERE id=?', now(), user.id); rep.setCookie(COOKIE, t, { ...copt, maxAge: SESSION / 1000 }); }
  // Browsers send Origin with every changing request, so a foreign page can never act for a signed-in person.
  app.addHook('onRequest', async req => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method) || req.url.startsWith('/stripe/')) return;
    if (req.headers.origin ? req.headers.origin !== new URL(cfg.url).origin : req.headers['sec-fetch-site'] !== 'same-origin') throw fail('wrong_origin', 403);
  });
  const isAdmin = u => !!u.verified && cfg.admins.includes(u.email.toLowerCase());
  async function auth(req) {
    const t = req.cookies[COOKIE], s = t && db.get('SELECT u.*,s.hash,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.hash=? AND s.expires>?', sha(t), now());
    if (!s) throw fail('signed_out', 401);
    if (s.expires - now() < SESSION - DAY) db.run('UPDATE sessions SET expires=? WHERE hash=?', now() + SESSION, s.hash);
    req.user = s;
  }
  // Runs before the body is read, so a stranger can never make the server parse anything large.
  const user = { onRequest: auth }, owner = { onRequest: async r => { await auth(r); if (r.user.role !== 'owner') throw fail('owner_only', 403); } }, admin = { onRequest: async r => { await auth(r); if (!isAdmin(r.user)) throw fail('not_found', 404); } };
  const few = (max, win = '15 minutes', by) => ({ config: { rateLimit: { max, timeWindow: win, ...(by ? { keyGenerator: by, hook: 'preHandler' } : {}) } } });
  function token(kind, u, hours, data) { const t = secret(); if (u.id) db.run('DELETE FROM tokens WHERE kind=? AND user_id=?', kind, u.id); db.run('INSERT INTO tokens VALUES(?,?,?,?,?,?,?)', sha(t), kind, u.id || null, u.org_id || null, u.email, now() + hours * HOUR, data ? JSON.stringify(data) : null); return t; }
  function take(kind, t) { const x = db.get('SELECT * FROM tokens WHERE hash=? AND kind=? AND expires>?', sha(t || ''), kind, now()); if (!x) throw fail('link_expired'); db.run('DELETE FROM tokens WHERE hash=?', x.hash); return x; }
  const quiet = p => p.catch(e => app.log.warn({ err: e.message }, 'mail failed'));

  // ---------- plan and allowance ----------
  const org = o => db.get('SELECT * FROM orgs WHERE id=?', o);
  const settings = o => ({ ...DEFAULTS, ...JSON.parse(o.settings) });
  function plan(o) {
    const t = now(), trial = o.plan === 'trial', live = trial ? o.trial_ends > t : o.plan === 'active' && o.paid_until + 3 * DAY > t, d = new Date(t);
    const limit = o.reads_limit ?? (trial ? o.trial_limit ?? cfg.plan.trialReads : cfg.plan.reads), from = trial ? 0 : Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    const used = db.get('SELECT COALESCE(SUM(units),0) n FROM jobs WHERE org_id=? AND charged=1 AND trial=? AND created>=?', o.id, +trial, from).n;
    return { name: o.plan, live, trial, ends: trial ? o.trial_ends : o.paid_until, limit, used, left: live ? Math.max(0, limit - used) : 0, price: cfg.plan.price, currency: cfg.plan.currency, online: !!stripe, managed: !!o.stripe_sub };
  }

  // ---------- accounts ----------
  app.post('/api/signup', few(10, '1 hour'), async (req, rep) => {
    const b = req.body || {}, em = email(b.email), pw = pass(b.password), company = str(b.company, 120, 'need_company'), l = lang(b.lang);
    if (b.terms !== true) throw fail('need_terms');
    if (cfg.closed.length && !cfg.admins.includes(em)) throw fail('not_open', 403);
    const old = db.get('SELECT * FROM users WHERE email=?', em), h = await hashPass(pw);
    if (old) { quiet(mail.exists(em, old.lang, `${cfg.url}/app#login`)); return { ok: true }; }   // same answer either way, so nobody can test who has an account
    // Nothing exists until the link is opened AND the password is repeated there. So signing up with someone else's address gives nobody anything.
    // Older pending sign-ups give way to newer ones, so nobody can block an address by filling it up.
    const t = now(), k = (mailed.get(em) || []).filter(x => t - x < HOUR); if (mailed.size > 20000) mailed.clear(); if (k.length >= 20) return { ok: true }; mailed.set(em, [...k, t]);
    db.run("DELETE FROM tokens WHERE kind='verify' AND email=? AND hash NOT IN (SELECT hash FROM tokens WHERE kind='verify' AND email=? ORDER BY expires DESC,rowid DESC LIMIT 20)", em, em);
    quiet(mail.verify(em, l, `${cfg.url}/app#verify=${token('verify', { email: em }, 48, { company, pass: h, lang: l })}`));
    return { ok: true };
  });
  const mailed = new Map(), emailHash = em => sha('trial:' + em.replace(/\+[^@]*@/, '@'));
  app.post('/api/verify', few(30), async (req, rep) => {
    const x = db.get("SELECT * FROM tokens WHERE hash=? AND kind='verify' AND expires>?", sha(req.body?.token || ''), now()); if (!x) throw fail('link_expired'); const d = JSON.parse(x.data);
    if (!await checkPass(String(req.body?.password || '').slice(0, 200), d.pass)) throw fail('bad_login', 401);
    const o = id(), u = { id: id(), org_id: o, email: x.email }, used = db.get('SELECT * FROM trials WHERE hash=?', emailHash(x.email));
    db.tx(() => {
      if (!db.run('DELETE FROM tokens WHERE hash=?', x.hash).changes || db.get('SELECT 1 FROM users WHERE email=?', x.email)) throw fail('link_expired');
      db.run('INSERT INTO orgs(id,name,settings,trial_ends,trial_limit,created) VALUES(?,?,?,?,?,?)', o, d.company, JSON.stringify({ company: d.company, lang: d.lang === 'en' ? 'sk' : d.lang, cur: d.lang === 'cs' ? 'CZK' : 'EUR', vat: d.lang === 'cs' ? 21 : 23 }), used ? used.ends : now() + cfg.plan.trialDays * DAY, used ? Math.max(0, cfg.plan.trialReads - used.used) : null, now());
      db.run('INSERT INTO users(id,org_id,email,name,pass,role,lang,verified,terms,created) VALUES(?,?,?,?,?,?,?,?,?,?)', u.id, o, x.email, '', d.pass, 'owner', d.lang, now(), now(), now()); db.run("DELETE FROM tokens WHERE kind='verify' AND email=?", x.email);
    });
    audit(u, 'signup'); signIn(rep, u); return { ok: true };
  });
  const dummy = hashPass(secret());
  app.post('/api/login', few(20), async (req, rep) => {
    const b = req.body || {}, em = email(b.email), key = em + ' ' + req.ip, t = now(), n = (tries.get(key) || []).filter(x => t - x < 9e5);
    if (n.length >= 10) throw fail('slow_down', 429, { wait: Math.ceil((n[0] + 9e5 - t) / 1000) });
    const u = db.get('SELECT * FROM users WHERE email=?', em), ok = await checkPass(String(b.password || '').slice(0, 200), u ? u.pass : await dummy);
    if (!u) for (const x of db.all("SELECT * FROM tokens WHERE kind='verify' AND email=? AND expires>? LIMIT 5", em, t)) if (await checkPass(String(b.password || '').slice(0, 200), JSON.parse(x.data).pass)) throw fail('not_verified', 403);
    if (!u || !ok) { tries.set(key, [...n, t]); if (tries.size > 20000) tries.clear(); throw fail('bad_login', 401); }
    tries.delete(key); signIn(rep, u); audit(u, 'login'); return { ok: true };
  });
  const tries = new Map();
  app.post('/api/logout', async (req, rep) => { if (req.cookies[COOKIE]) db.run('DELETE FROM sessions WHERE hash=?', sha(req.cookies[COOKIE])); rep.clearCookie(COOKIE, copt); return { ok: true }; });
  app.post('/api/forgot', few(8, '1 hour'), async req => { const em = email(req.body?.email), u = db.get('SELECT * FROM users WHERE email=?', em); if (u) quiet(mail.reset(em, u.lang, `${cfg.url}/app#reset=${token('reset', u, 2)}`)); return { ok: true }; });
  app.post('/api/reset', few(20), async (req, rep) => { const h = await hashPass(pass(req.body?.password)), t = take('reset', req.body?.token); db.tx(() => { db.run('UPDATE users SET pass=?,verified=COALESCE(verified,?) WHERE id=?', h, now(), t.user_id); db.run('DELETE FROM sessions WHERE user_id=?', t.user_id); }); const u = db.get('SELECT * FROM users WHERE id=?', t.user_id); audit(u, 'password reset'); signIn(rep, u); return { ok: true }; });
  app.post('/api/password', { ...user, ...few(10) }, async (req, rep) => { if (!await checkPass(String(req.body?.old || '').slice(0, 200), req.user.pass)) throw fail('bad_login', 403); const h = await hashPass(pass(req.body?.password)); db.tx(() => { db.run('UPDATE users SET pass=? WHERE id=?', h, req.user.id); db.run('DELETE FROM sessions WHERE user_id=?', req.user.id); }); audit(req.user, 'password changed'); signIn(rep, req.user); return { ok: true }; });
  app.get('/api/me', user, async req => { const u = req.user, o = org(u.org_id); return { user: { id: u.id, email: u.email, role: u.role, lang: u.lang, admin: isAdmin(u) }, company: o.name, settings: settings(o), plan: plan(o), ai: ai.ready, app: { name: cfg.name, support: cfg.op.email, url: cfg.url } }; });
  app.put('/api/me', user, async req => { db.run('UPDATE users SET lang=? WHERE id=?', lang(req.body?.lang), req.user.id); return { ok: true }; });
  app.put('/api/settings', owner, async req => {
    const b = req.body || {}, s = settings(org(req.user.org_id)), num = (k, max) => { if (b[k] === undefined) return; const v = E.num(b[k]); if (v == null || v < 0 || v > max) throw fail('bad_number', 400, { field: k }); s[k] = v; };
    for (const [k, n] of Object.entries({ company: 120, address: 200, ico: 40, vatid: 40, phone: 60, email: 120, terms: 3000, rules: 8000 })) if (b[k] !== undefined) s[k] = String(b[k] ?? '').slice(0, n);
    num('vat', 100); num('markup', 1000); num('valid', 365); num('follow', 90); if (b.lang !== undefined) s.lang = ['sk', 'cs', 'en', 'de'].includes(b.lang) ? b.lang : 'sk'; if (b.cur !== undefined) s.cur = b.cur === 'CZK' ? 'CZK' : 'EUR';
    s.valid = Math.max(1, Math.round(s.valid)); db.run('UPDATE orgs SET settings=?,name=? WHERE id=?', JSON.stringify(s), s.company.trim() || org(req.user.org_id).name, req.user.org_id); return { settings: s };
  });

  // ---------- team ----------
  app.get('/api/team', user, async req => ({ users: db.all('SELECT id,email,role,seen,verified FROM users WHERE org_id=? ORDER BY created', req.user.org_id), invites: req.user.role === 'owner' ? db.all("SELECT email,expires FROM tokens WHERE org_id=? AND kind='invite' AND expires>?", req.user.org_id, now()) : [] }));
  app.post('/api/team', { ...owner, ...few(30, '1 day', r => 'inv' + r.user.org_id) }, async req => {
    const em = email(req.body?.email); if (db.get('SELECT 1 FROM users WHERE email=?', em)) throw fail('email_taken');
    if (db.get('SELECT COUNT(*) n FROM users WHERE org_id=?', req.user.org_id).n >= 50) throw fail('too_many');
    db.run("DELETE FROM tokens WHERE kind='invite' AND org_id=? AND email=?", req.user.org_id, em);
    const t = token('invite', { org_id: req.user.org_id, email: em }, 168); await mail.invite(em, req.user.lang, `${cfg.url}/app#invite=${t}`, org(req.user.org_id).name).catch(() => { throw fail('mail_failed', 502); }); audit(req.user, 'invited', em); return { ok: true };
  });
  app.post('/api/invite', few(20), async (req, rep) => { const b = req.body || {}; if (b.terms !== true) throw fail('need_terms'); const h = await hashPass(pass(b.password)), t = take('invite', b.token); if (db.get('SELECT 1 FROM users WHERE email=?', t.email)) throw fail('email_taken'); const u = { id: id(), org_id: t.org_id }; db.run('INSERT INTO users(id,org_id,email,pass,role,lang,verified,terms,created) VALUES(?,?,?,?,?,?,?,?,?)', u.id, t.org_id, t.email, h, 'member', lang(b.lang), now(), now(), now()); audit(u, 'joined'); signIn(rep, u); return { ok: true }; });
  app.delete('/api/team/:id', owner, async req => { if (req.params.id === req.user.id) throw fail('not_yourself'); const r = db.run('DELETE FROM users WHERE id=? AND org_id=?', req.params.id, req.user.org_id); if (!r.changes) throw fail('not_found', 404); audit(req.user, 'removed user', req.params.id); return { ok: true }; });
  app.delete('/api/invites/:email', owner, async req => { db.run("DELETE FROM tokens WHERE kind='invite' AND org_id=? AND email=?", req.user.org_id, req.params.email); return { ok: true }; });

  // ---------- price list ----------
  const ITEM = 'code,name,unit,cost,price,waste,pack,stock', items = o => db.all(`SELECT ${ITEM} FROM items WHERE org_id=? ORDER BY id`, o), vals = x => [x.code, x.name, x.unit, x.cost, x.price, x.waste, x.pack, x.stock];
  app.get('/api/items', user, async req => ({ items: items(req.user.org_id) }));
  app.post('/api/items', { ...user, bodyLimit: 6 * 2 ** 20, ...few(120, '1 hour', r => 'items' + r.user.org_id) }, async req => {
    const l = req.body?.items; if (!Array.isArray(l) || !l.length) throw fail('bad_input'); if (l.length > 20000) throw fail('list_too_long');
    let bad = 0; const o = req.user.org_id, F = Array.isArray(req.body.fields) ? ITEM.split(',').filter(k => k !== 'code' && req.body.fields.includes(k)) : ITEM.split(',').slice(1); if (!F.length) throw fail('bad_input');
    db.tx(() => { if (req.body.replace === true) db.run('DELETE FROM items WHERE org_id=?', o); for (const r of l) { const x = E.item(r); if (!x) { bad++; continue; } db.run(`INSERT INTO items(org_id,${ITEM}) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(org_id,code) DO UPDATE SET ${F.map(k => `${k}=excluded.${k}`).join()}`, o, ...vals(x)); } if (db.get('SELECT COUNT(*) n FROM items WHERE org_id=?', o).n > 20000) throw fail('list_too_long'); });
    if (l.length > 1) audit(req.user, 'price list import', `${l.length} rows${req.body.replace ? ', replaced' : ''}`); return { saved: l.length - bad, skipped: bad };
  });
  app.put('/api/items', user, async req => { const x = E.item(req.body?.item), old = String(req.body?.code ?? ''); if (!x) throw fail('bad_input'); try { const r = db.run('UPDATE items SET code=?,name=?,unit=?,cost=?,price=?,waste=?,pack=?,stock=? WHERE org_id=? AND code=?', ...vals(x), req.user.org_id, old); if (!r.changes) throw fail('not_found', 404); } catch (e) { if (/UNIQUE/.test(e.message)) throw fail('code_taken'); throw e; } return { item: x }; });
  app.post('/api/items/delete', user, async req => { if (req.body?.all === true) { if (req.user.role !== 'owner') throw fail('owner_only', 403); db.run('DELETE FROM items WHERE org_id=?', req.user.org_id); audit(req.user, 'price list cleared'); } else db.run('DELETE FROM items WHERE org_id=? AND code=?', req.user.org_id, String(req.body?.code ?? '')); return { ok: true }; });

  // ---------- quotes ----------
  const Q = 'id,no,status,title,customer,gross,cur,sent,opened,decided,decision,revision,updated,created';
  const quote = (req, i = req.params.id) => { const q = db.get('SELECT * FROM quotes WHERE id=? AND org_id=?', i, req.user.org_id); if (!q) throw fail('not_found', 404); return q; };
  const out = q => ({ ...Object.fromEntries([...Q.split(','), 'version'].map(k => [k, k === 'decision' && q[k] ? JSON.parse(q[k]) : q[k]])), data: JSON.parse(q.data), link: q.token && q.status !== 'draft' ? `${cfg.url}/q/${q.token}` : null, files: db.all('SELECT id,page,name FROM files WHERE quote_id=? AND crop=0 ORDER BY page', q.id) });
  const room = o => (org(o).plan === 'trial' ? Math.min(cfg.plan.trialStorageMb, cfg.plan.storageMb) : cfg.plan.storageMb) * 2 ** 20 - stored(o);
  const stored = o => db.get('SELECT (SELECT COALESCE(SUM(size),0) FROM files WHERE org_id=?)+(SELECT COALESCE(SUM(bytes),0) FROM quotes WHERE org_id=?) n', o, o).n;
  // paid: the reading has already been done and its room was checked before it started
  function create(o, data, paid, t = now()) {
    return db.tx(() => {
      const js = JSON.stringify(data); if (!paid && (db.get('SELECT COUNT(*) n FROM quotes WHERE org_id=?', o).n >= 10000 || js.length > room(o))) throw fail('storage_full', 402);
      const y = new Date(t).getFullYear(), g = org(o), n = g.seq_year === y ? g.seq + 1 : 1, q = { id: id(), no: `${y}-${String(n).padStart(3, '0')}` };
      db.run('UPDATE orgs SET seq_year=?,seq=? WHERE id=?', y, n, o); const p = E.total(data, items(o));
      db.run('INSERT INTO quotes(id,org_id,no,data,bytes,title,customer,gross,cur,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)', q.id, o, q.no, js, js.length, data.title, data.customer.name, p.gross, data.cur, t, t); return q;
    });
  }
  const fresh = (o, r) => { const s = settings(o), codes = new Map(items(o.id).map(i => [i.code, i])), d = E.tidy({ ...r, lang: s.lang, cur: s.cur, vat: s.vat, markup: s.markup, valid: s.valid, note: s.terms }); for (const l of d.lines) if (l.code && codes.has(l.code)) d.items[l.code] = codes.get(l.code); return d; };
  app.get('/api/quotes', user, async req => { const s = `%${String(req.query.s || '').slice(0, 80).replace(/[%_\\]/g, '\\$&')}%`; return { quotes: db.all(`SELECT ${Q} FROM quotes WHERE org_id=? AND (no LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\' OR customer LIKE ? ESCAPE '\\') ORDER BY updated DESC LIMIT 300`, req.user.org_id, s, s, s).map(q => ({ ...q, decision: q.decision ? JSON.parse(q.decision) : null })), stats: db.get("SELECT COUNT(*) total,SUM(status='won') won,SUM(status='lost') lost,SUM(status='sent') sent FROM quotes WHERE org_id=?", req.user.org_id) }; });
  app.post('/api/quotes', { ...user, ...few(120, '1 hour', r => 'new' + r.user.org_id) }, async req => { const o = org(req.user.org_id), d = req.body?.data || {}, x = fresh(o, d); x.items = { ...E.tidy(d).items, ...x.items }; return out(quote(req, create(o.id, x).id)); });
  app.get('/api/quotes/:id', user, async req => out(quote(req)));
  app.put('/api/quotes/:id', { ...user, bodyLimit: 1.5 * 2 ** 20 }, async req => {
    const q = quote(req); if (q.status !== 'draft') throw fail('locked', 409); const d = E.tidy(req.body?.data); d.text = JSON.parse(q.data).text; const p = E.total(d, items(q.org_id)), js = JSON.stringify(d);
    const r = db.run("UPDATE quotes SET data=?,bytes=?,title=?,customer=?,gross=?,cur=?,version=version+1,updated=? WHERE id=? AND version=? AND status='draft'", js, js.length, d.title, d.customer.name, p.gross, d.cur, now(), q.id, Number(req.body?.version)); if (!r.changes) throw fail('changed_elsewhere', 409); return { version: q.version + 1 };
  });
  async function dropFiles(rows) { for (const f of rows) await fsp.rm(path.join(FILES, f.org_id, f.id), { force: true }); }
  app.delete('/api/quotes/:id', user, async req => { const q = quote(req), f = db.all('SELECT id,org_id FROM files WHERE quote_id=?', q.id); if (running.has(q.id)) throw fail('busy', 409); db.run('DELETE FROM quotes WHERE id=?', q.id); await dropFiles(f); audit(req.user, 'quote deleted', q.no); return { ok: true }; });
  // Issuing freezes what the customer sees. The total is worked out again here, never taken from the browser.
  app.post('/api/quotes/:id/issue', user, async req => {
    const q = quote(req); if (q.status !== 'draft') throw fail('locked', 409); if (q.version !== Number(req.body?.version)) throw fail('changed_elsewhere', 409);
    const o = org(q.org_id), s = settings(o), d = JSON.parse(q.data), p = E.total(d, items(o.id)); if (!p.ready) throw fail('not_ready', 409); if (!s.company.trim()) throw fail('need_company'); if (d.sample) throw fail('is_example', 409);
    const t = now(), snap = E.snapshot(d, p, s, q.no, q.revision, t);
    db.run("UPDATE quotes SET status='sent',snapshot=?,token=COALESCE(token,?),sent=?,opened=NULL,decided=NULL,decision=NULL,gross=?,updated=?,version=version+1 WHERE id=?", JSON.stringify(snap), secret(), t, p.gross, t, q.id); audit(req.user, 'quote issued', q.no); return out(quote(req));
  });
  app.post('/api/quotes/:id/revise', user, async req => { const q = quote(req); if (q.status === 'draft') return out(q); db.run("UPDATE quotes SET status='draft',revision=revision+1,decided=NULL,decision=NULL,updated=?,version=version+1 WHERE id=?", now(), q.id); audit(req.user, 'quote reopened', q.no); return out(quote(req)); });
  app.post('/api/quotes/:id/status', user, async req => { const q = quote(req), s = req.body?.status; if (q.status === 'draft' || !['sent', 'won', 'lost'].includes(s)) throw fail('bad_input'); db.run('UPDATE quotes SET status=?,decided=?,decision=NULL,updated=?,version=version+1 WHERE id=?', s, s === 'sent' ? null : now(), now(), q.id); return out(quote(req)); });
  app.post('/api/quotes/:id/copy', { ...user, ...few(120, '1 hour', r => 'new' + r.user.org_id) }, async req => { const d = JSON.parse(quote(req).data); d.sample = false; return out(quote(req, create(req.user.org_id, d).id)); });
  app.get('/api/quotes/:id/sent', user, async req => { const q = quote(req); if (!q.snapshot || q.status === 'draft') throw fail('not_found', 404); return JSON.parse(q.snapshot); });
  app.get('/api/files/:id', user, async (req, rep) => { const f = db.get('SELECT * FROM files WHERE id=? AND org_id=?', req.params.id, req.user.org_id); if (!f) throw fail('not_found', 404); return rep.type('image/jpeg').header('cache-control', 'private, max-age=86400').header('content-security-policy', "default-src 'none'").send(fs.createReadStream(path.join(FILES, f.org_id, f.id))); });

  // ---------- what the customer sees ----------
  const byToken = t => { const q = /^[\w-]{43}$/.test(t || '') && db.get('SELECT * FROM quotes WHERE token=?', t); if (!q || q.status === 'draft' && !q.snapshot) throw fail('not_found', 404); return q; };
  app.get('/api/public/:token', few(120, '1 minute'), async req => { const q = byToken(req.params.token); if (q.status === 'draft') return { state: 'changing', lang: JSON.parse(q.snapshot).lang }; const s = JSON.parse(q.snapshot); return { state: q.status === 'sent' && s.until < now() ? 'expired' : q.status, quote: s, decided: q.decided }; });
  app.post('/api/public/:token/seen', few(60, '1 minute'), async req => { const q = byToken(req.params.token); db.run("UPDATE quotes SET opened=? WHERE id=? AND opened IS NULL AND status='sent'", now(), q.id); return { ok: true }; });
  app.post('/api/public/:token/decision', few(20), async req => {
    const q = byToken(req.params.token), b = req.body || {}, s = JSON.parse(q.snapshot), won = b.accept === true; if (q.status !== 'sent' || s.revision !== b.revision || s.made !== b.made) throw fail('quote_changed', 409); if (s.until < now()) throw fail('quote_expired', 409);
    const d = { name: str(b.name, 120, 'need_name'), note: String(b.note || '').slice(0, 1000), gross: s.gross, revision: s.revision };
    const r = db.run("UPDATE quotes SET status=?,decided=?,decision=?,updated=?,version=version+1 WHERE id=? AND status='sent' AND version=?", won ? 'won' : 'lost', now(), JSON.stringify(d), now(), q.id, q.version); if (!r.changes) throw fail('quote_changed', 409); audit({ org_id: q.org_id }, won ? 'quote accepted' : 'quote declined', `${q.no} ${d.name}`);
    for (const u of db.all("SELECT email,lang FROM users WHERE org_id=? AND role='owner' AND verified IS NOT NULL", q.org_id)) quiet(mail.decided(u.email, u.lang, won, q.no, s.customer.name || d.name, d.note, `${cfg.url}/app#quote=${q.id}`)); return { ok: true };
  });

  // ---------- reading documents ----------
  // Pictures sit in memory while the AI reads them, so one reading and all readings together have a ceiling.
  const READ_MAX = 45 * 2 ** 20, ALL_MAX = 90 * 2 ** 20; let held = 0;
  const queue = [], live = new Map(), running = new Set(); let stopping = false;
  const today = () => new Date(now()).toISOString().slice(0, 10), spentToday = () => db.get('SELECT usd n FROM spend WHERE day=?', today())?.n || 0;
  // Takes the allowance and records the job in one step, so two clicks can never spend the same reading twice.
  function reserve(u, kind, units, input, quoteId) {
    if (!ai.ready) throw fail('ai_off', 503); if (stopping) throw fail('busy', 503);
    return db.nest(() => {
      const o = org(u.org_id), p = plan(o); if (!p.live) throw fail(p.trial ? 'trial_over' : 'plan_over', 402); if (p.left < units) throw fail('no_reads', 402); if (room(o.id) <= 0 || db.get('SELECT COUNT(*) n FROM quotes WHERE org_id=?', o.id).n >= 10000) throw fail('storage_full', 402);
      if (p.trial && spentToday() >= cfg.ai.daily) { mail.alert('Daily AI limit reached: trial readings are paused until tomorrow', `$${spentToday().toFixed(2)}`); throw fail('try_tomorrow', 503); }
      if (spentToday() >= cfg.ai.daily * 5) { mail.alert('AI spending is five times the daily limit: all readings are paused until tomorrow', `$${spentToday().toFixed(2)}`); throw fail('try_tomorrow', 503); }
      if (db.get("SELECT COUNT(*) n FROM jobs WHERE org_id=? AND status IN('queued','running')", o.id).n >= 3) throw fail('busy', 429);
      const j = id(); db.run("INSERT INTO jobs(id,org_id,user_id,kind,status,units,charged,trial,input,quote_id,created) VALUES(?,?,?,?,'queued',?,1,?,?,?,?)", j, o.id, u.id, kind, units, +p.trial, JSON.stringify(input), quoteId || null, now()); return j;
    });
  }
  const jpeg = b => b.length > 100 && b.length < 9e6 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
  app.addContentTypeParser('image/jpeg', { parseAs: 'buffer', bodyLimit: 9 * 2 ** 20 }, (r, b, d) => d(null, b));
  app.post('/api/pages', { ...user, bodyLimit: 9 * 2 ** 20, ...few(600, '1 hour', r => 'page' + r.user.org_id) }, async req => {
    const u = req.user; if (!Buffer.isBuffer(req.body) || !jpeg(req.body)) throw fail('bad_picture'); await sweep(HOUR, u.org_id); if (req.body.length > room(u.org_id)) throw fail('storage_full', 402); if (db.get('SELECT COALESCE(SUM(size),0) n FROM files WHERE org_id=? AND job_id IS NULL AND quote_id IS NULL', u.org_id).n > 100 * 2 ** 20) throw fail('uploads_full', 429);
    if (!plan(org(u.org_id)).live) throw fail(plan(org(u.org_id)).trial ? 'trial_over' : 'plan_over', 402); const f = id(), dir = path.join(FILES, u.org_id); await fsp.mkdir(dir, { recursive: true, mode: 0o700 }); await fsp.writeFile(path.join(dir, f), req.body, { mode: 0o600 });
    db.run('INSERT INTO files(id,org_id,page,crop,name,about,size,created) VALUES(?,?,0,0,?,?,?,?)', f, u.org_id, '', '', req.body.length, now()); return { id: f };
  });
  app.post('/api/read', { ...user, bodyLimit: 2 ** 20, ...few(40, '1 hour', r => 'read' + r.user.org_id) }, async req => {
    const b = req.body || {}, u = req.user, text = String(b.text || '').slice(0, 120000), src = Array.isArray(b.pages) ? b.pages : []; if (!src.length && !text.trim()) throw fail('empty'); if (src.length > 20) throw fail('too_many_pages');
    const pics = []; src.forEach((p, i) => { const add = (f, about, crop) => pics.push({ f: String(f || ''), about, crop, page: i + 1, name: String(p?.name || '').replace(/[\r\n]/g, ' ').slice(0, 120) }); add(p?.file, `page ${i + 1}, whole page`, 0); (Array.isArray(p?.crops) ? p.crops : []).slice(0, 6).forEach(c => add(c?.file, `page ${i + 1}, close-up: ${String(c?.where || '').replace(/[^\w ,]/g, '').slice(0, 60)}`, 1)); });
    if (pics.length > 100) throw fail('too_many_pages'); let j;
    try { db.tx(() => { j = reserve(u, 'read', Math.max(1, Math.ceil(src.length / 5)), { text }); for (const p of pics) if (!db.run('UPDATE files SET job_id=?,page=?,crop=?,name=?,about=? WHERE id=? AND org_id=? AND job_id IS NULL AND quote_id IS NULL', j, p.page, p.crop, p.name, p.about, p.f, u.org_id).changes) throw fail('bad_picture');
      const size = db.get('SELECT COALESCE(SUM(size),0) n FROM files WHERE job_id=?', j).n; if (size > READ_MAX) throw fail('too_large', 413); db.run('UPDATE jobs SET bytes=? WHERE id=?', size, j); }); }
    catch (e) {   // a refused reading must not leave its pictures taking up room
      const gone = []; for (const p of pics) { const f = db.get('SELECT id,org_id FROM files WHERE id=? AND org_id=? AND job_id IS NULL AND quote_id IS NULL', p.f, u.org_id); if (f) { db.run('DELETE FROM files WHERE id=?', f.id); gone.push(f); } } await dropFiles(gone); throw e;
    }
    queue.push(j); pump(); return { job: j };
  });
  app.post('/api/quotes/:id/again', { ...user, ...few(40, '1 hour', r => 'read' + r.user.org_id) }, async req => { const q = quote(req); if (q.status !== 'draft') throw fail('locked', 409); const d = JSON.parse(q.data); if (!d.text && !db.get('SELECT 1 FROM files WHERE quote_id=?', q.id)) throw fail('empty'); const j = reserve(req.user, 'again', 1, {}, q.id); db.run('UPDATE jobs SET bytes=(SELECT COALESCE(SUM(size),0) FROM files WHERE quote_id=?) WHERE id=?', q.id, j); queue.push(j); pump(); return { job: j }; });
  app.get('/api/jobs/:id', user, async req => { const j = db.get('SELECT id,kind,status,quote_id,result,error,created FROM jobs WHERE id=? AND org_id=?', req.params.id, req.user.org_id); if (!j) throw fail('not_found', 404); return { ...j, result: j.result ? JSON.parse(j.result) : null }; });
  app.post('/api/jobs/:id/cancel', user, async req => { const j = db.get('SELECT * FROM jobs WHERE id=? AND org_id=?', req.params.id, req.user.org_id); if (!j) throw fail('not_found', 404); if (live.has(j.id)) live.get(j.id).abort(); else if (j.status === 'queued') { finish(j.id, { error: 'cancelled' }); dropJobFiles(j.id); } return { ok: true }; });
  // A reading that fails is not charged. One the customer stops after it began is, because it has already cost money.
  // Failures that cost money are free only up to a fair number, so nobody can read for nothing by making readings fail.
  function finish(j, r, use = { in: 0, out: 0, usd: 0 }) {
    const row = db.get("SELECT * FROM jobs WHERE id=? AND status IN('queued','running')", j); if (use.usd) db.run('INSERT INTO spend VALUES(?,?) ON CONFLICT(day) DO UPDATE SET usd=usd+excluded.usd', today(), use.usd); if (!row) return;
    const free = r.error && !(use.usd && (r.error === 'cancelled' || r.error !== 'server' && db.get("SELECT COUNT(*) n FROM jobs WHERE org_id=? AND status='failed' AND charged=0 AND usd>0 AND created>?", row.org_id, now() - 30 * DAY).n >= (row.trial ? 5 : 30)));
    db.run("UPDATE jobs SET status=?,charged=?,result=?,error=?,quote_id=COALESCE(?,quote_id),input=NULL,tokens_in=?,tokens_out=?,usd=?,finished=? WHERE id=? AND status IN('queued','running')", r.error ? 'failed' : 'done', free ? 0 : 1, r.result ? JSON.stringify(r.result) : null, r.error || null, r.quote || null, use.in, use.out, use.usd, now(), j); }
  // pictures that were uploaded but never read
  async function sweep(age, o) { const f = db.all(`SELECT id,org_id FROM files WHERE quote_id IS NULL AND (job_id IS NULL OR job_id NOT IN (SELECT id FROM jobs WHERE status IN('queued','running'))) AND created<?${o ? ' AND org_id=?' : ''}`, now() - age, ...(o ? [o] : [])); for (const x of f) db.run('DELETE FROM files WHERE id=? AND quote_id IS NULL', x.id); await dropFiles(f); }
  async function dropJobFiles(j) { const f = db.all('SELECT id,org_id FROM files WHERE job_id=? AND quote_id IS NULL', j); db.run('DELETE FROM files WHERE job_id=? AND quote_id IS NULL', j); await dropFiles(f); }
  function pump() {
    while (!stopping && live.size < cfg.ai.parallel && queue.length) {
      const j = queue[0], row = db.get("SELECT bytes n FROM jobs WHERE id=? AND status='queued'", j); if (!row) { queue.shift(); continue; } const size = row.n; if (held && held + size > ALL_MAX) return; queue.shift(); held += size;
      const c = new AbortController(); live.set(j, c); work(j, c.signal).catch(e => app.log.error({ err: e.message }, 'job crashed')).finally(() => { live.delete(j); held -= size; pump(); });
    }
  }
  async function work(jid, signal) {
    const j = db.get("SELECT * FROM jobs WHERE id=? AND status='queued'", jid); if (!j) return; const use = { in: 0, out: 0, usd: 0 }; db.run("UPDATE jobs SET status='running' WHERE id=?", jid); if (j.quote_id) running.add(j.quote_id);
    try {
      const o = org(j.org_id), s = settings(o), u = db.get('SELECT lang FROM users WHERE id=?', j.user_id), rows = db.all(`SELECT * FROM files WHERE ${j.kind === 'read' ? 'job_id' : 'quote_id'}=? ORDER BY crop,page,rowid`, j.kind === 'read' ? jid : j.quote_id), pics = [];
      for (const f of rows) pics.push({ about: f.about, data: await fsp.readFile(path.join(FILES, f.org_id, f.id)) });
      if (j.kind === 'read') {
        const { text } = JSON.parse(j.input), r = await ai.read({ pics, text, items: items(o.id), rules: s.rules, lang: s.lang, ui: u?.lang || 'sk' }, signal, use); r.text = text;
        if (!org(j.org_id)) return; const q = create(o.id, fresh(o, r), true); db.tx(() => { db.run('UPDATE files SET quote_id=? WHERE job_id=?', q.id, jid); finish(jid, { quote: q.id }, use); });
      } else {
        const d = JSON.parse(db.get('SELECT data FROM quotes WHERE id=?', j.quote_id).data), ms = d.measures.filter(m => !m.edited); const values = ms.length ? await ai.again({ pics, text: d.text, measures: ms }, signal, use) : {}; finish(jid, { result: { values, ids: ms.map(m => m.id) } }, use);
      }
    } catch (e) {
      const code = signal.aborted ? 'cancelled' : e instanceof ai.ReadError ? e.code : 'server'; finish(jid, { error: code }, use); if (j.kind === 'read') await dropJobFiles(jid);
      if (['server', 'ai_key', 'ai_refused_request', 'ai_down', 'ai_busy'].includes(code)) mail.alert('A document could not be read', `${code}: ${e.message}`);
    } finally { if (j.quote_id) running.delete(j.quote_id); }
  }

  // ---------- billing ----------
  const LIVE = ['active', 'trialing', 'past_due'], subsOf = async c => (await stripe.subscriptions.list({ customer: c, status: 'all', limit: 100 })).data, span = (x, k) => (x.items?.data?.[0]?.[k] || x[k] || 0) * 1000;
  const closeCheckouts = async c => { for (const s of (await stripe.checkout.sessions.list({ customer: c, status: 'open', limit: 100 })).data) await stripe.checkout.sessions.expire(s.id).catch(() => {}); };
  // Looks at everything the customer has at Stripe and keeps the best one, whatever order the events arrive in.
  async function sync(o) {
    const all = await subsOf(o.stripe_customer), rank = x => (x.status === 'past_due' ? 0 : 1e15) + span(x, 'current_period_end'), best = all.filter(x => LIVE.includes(x.status)).sort((a, b) => rank(b) - rank(a))[0];
    if (best) db.run("UPDATE orgs SET plan='active',paid_until=?,stripe_sub=? WHERE id=?", best.status === 'past_due' ? span(best, 'current_period_start') : span(best, 'current_period_end'), best.id, o.id);   // unpaid renewal: access ends 3 days after the unpaid period began
    else if (o.stripe_sub) db.run("UPDATE orgs SET plan='ended',stripe_sub=NULL WHERE id=?", o.id);
    if (all.filter(x => LIVE.includes(x.status)).length > 1) mail.alert('A customer has two card subscriptions: refund and cancel one in Stripe', o.name); return best;
  }
  app.post('/api/billing/checkout', { ...owner, ...few(20) }, async req => {
    if (!stripe) throw fail('no_online_payment', 503); const o = org(req.user.org_id);
    let c = o.stripe_customer; if (!c) { c = (await stripe.customers.create({ email: req.user.email, name: o.name, metadata: { org: o.id } }, { idempotencyKey: 'cust-' + o.id })).id; db.run('UPDATE orgs SET stripe_customer=? WHERE id=?', c, o.id); }
    if (await sync(org(o.id))) throw fail('already_active', 409); await closeCheckouts(c);
    const s = await stripe.checkout.sessions.create({ mode: 'subscription', customer: c, client_reference_id: o.id, line_items: [{ price: cfg.stripe.price, quantity: 1 }], locale: req.user.lang, billing_address_collection: 'required', tax_id_collection: { enabled: true }, customer_update: { name: 'auto', address: 'auto' }, ...(cfg.stripe.tax ? { automatic_tax: { enabled: true } } : {}), subscription_data: { metadata: { org: o.id } }, success_url: `${cfg.url}/app#account=paid`, cancel_url: `${cfg.url}/app#account` }); return { url: s.url };
  });
  app.post('/api/billing/portal', owner, async req => { const o = org(req.user.org_id); if (!stripe || !o.stripe_customer) throw fail('no_online_payment', 503); return { url: (await stripe.billingPortal.sessions.create({ customer: o.stripe_customer, return_url: `${cfg.url}/app#account` })).url }; });
  await app.register(async sub => {
    sub.addContentTypeParser('application/json', { parseAs: 'buffer' }, (r, b, d) => d(null, b));
    sub.post('/stripe/webhook', async (req, rep) => {
      if (!stripe) throw fail('not_found', 404); let ev; try { ev = stripe.webhooks.constructEvent(req.body, req.headers['stripe-signature'], cfg.stripe.hook); } catch { throw fail('bad_signature', 400); }
      if (db.get('SELECT 1 FROM stripe_events WHERE id=?', ev.id)) return { ok: true };
      const ob = ev.data.object, c = typeof ob.customer === 'string' ? ob.customer : ob.customer?.id, o = c && db.get('SELECT * FROM orgs WHERE stripe_customer=?', c); if (o) { await sync(o); audit({ org_id: o.id }, 'billing', ev.type); }
      db.run('INSERT OR IGNORE INTO stripe_events VALUES(?,?)', ev.id, now()); return { ok: true };
    });
  });

  // ---------- leaving, and taking your data ----------
  app.get('/api/export', { ...owner, ...few(10, '1 hour') }, async (req, rep) => {
    const o = org(req.user.org_id); audit(req.user, 'export');
    async function* parts() {   // one quote at a time, so a large account cannot fill the memory
      yield JSON.stringify({ exported: new Date(now()).toISOString(), company: o.name, settings: settings(o), users: db.all('SELECT email,role,created FROM users WHERE org_id=?', o.id), priceList: items(o.id) }).slice(0, -1) + ',"quotes":['; let first = true;
      for (const { id: i } of db.all('SELECT id FROM quotes WHERE org_id=? ORDER BY created', o.id)) { const q = db.get('SELECT * FROM quotes WHERE id=? AND org_id=?', i, o.id); if (!q) continue; yield (first ? '' : ',') + JSON.stringify({ ...q, data: JSON.parse(q.data), snapshot: q.snapshot && JSON.parse(q.snapshot), decision: q.decision && JSON.parse(q.decision), files: db.all('SELECT id,page,name FROM files WHERE quote_id=? AND crop=0', q.id) }); first = false; await new Promise(setImmediate); } yield ']}';
    }
    return rep.type('application/json').header('content-disposition', 'attachment; filename="export.json"').send(require('node:stream').Readable.from(parts()));
  });
  app.post('/api/account/delete', { ...owner, ...few(5) }, async (req, rep) => {
    if (!await checkPass(String(req.body?.password || '').slice(0, 200), req.user.pass)) throw fail('bad_login', 403); const o = org(req.user.org_id);
    if (o.stripe_customer && stripe) try { await closeCheckouts(o.stripe_customer); for (const x of await subsOf(o.stripe_customer)) if (!['canceled', 'incomplete_expired'].includes(x.status)) await stripe.subscriptions.cancel(x.id); } catch (e) { app.log.error({ err: e.message }, 'subscription not cancelled'); throw fail('billing_down', 502); }
    const used = db.get('SELECT COALESCE(SUM(units),0) n FROM jobs WHERE org_id=? AND charged=1 AND trial=1', o.id).n + (o.trial_limit != null ? Math.max(0, cfg.plan.trialReads - o.trial_limit) : 0);
    for (const j of db.all("SELECT id FROM jobs WHERE org_id=? AND status IN('queued','running')", o.id)) { live.get(j.id)?.abort(); }
    db.tx(() => { for (const x of db.all('SELECT email FROM users WHERE org_id=?', o.id)) db.run('INSERT INTO trials VALUES(?,?,?,?) ON CONFLICT(hash) DO UPDATE SET used=MAX(used,excluded.used),at=excluded.at', emailHash(x.email.toLowerCase()), o.trial_ends || now(), used, now()); db.run('DELETE FROM audit WHERE org_id=?', o.id); db.run('DELETE FROM orgs WHERE id=?', o.id); }); await fsp.rm(path.join(FILES, o.id), { recursive: true, force: true }); audit(null, 'account deleted'); rep.clearCookie(COOKIE, copt); return { ok: true };
  });

  // ---------- the operator's view: who pays and what it costs, never anyone's documents ----------
  app.get('/api/admin', admin, async req => { const d = new Date(now()), m = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); return { ip: req.ip, closed: cfg.closed, today: spentToday(), daily: cfg.ai.daily, orgs: db.all("SELECT o.*,(SELECT email FROM users WHERE org_id=o.id AND role='owner' ORDER BY created LIMIT 1) email,(SELECT MAX(seen) FROM users WHERE org_id=o.id) seen,(SELECT COUNT(*) FROM quotes WHERE org_id=o.id) quotes,(SELECT COALESCE(SUM(usd),0) FROM jobs WHERE org_id=o.id AND created>=?) usd,(SELECT COUNT(*) FROM jobs WHERE org_id=o.id AND status='failed' AND created>=?) failed FROM orgs o ORDER BY o.created DESC LIMIT 1000", m, m).map(o => ({ id: o.id, name: o.name, email: o.email, created: o.created, seen: o.seen, quotes: o.quotes, usd: o.usd, failed: o.failed, note: o.note, reads_limit: o.reads_limit, stripe: !!o.stripe_sub, plan: plan(o) })) }; });
  app.post('/api/admin/:id', admin, async req => { const o = org(req.params.id), b = req.body || {}; if (!o) throw fail('not_found', 404); const until = b.until ? Date.parse(b.until + 'T23:59:59Z') : null; if (b.until && !until) throw fail('bad_input'); const lim = b.limit === '' || b.limit == null ? null : E.num(b.limit); if (lim != null && (lim < 0 || lim > 1e6)) throw fail('bad_input');
    if (o.stripe_sub && b.plan !== o.plan) throw fail('paid_by_card', 409); if (!['trial', 'active', 'ended'].includes(b.plan) || b.plan !== 'ended' && !until) throw fail('bad_input');
    db.run('UPDATE orgs SET plan=?,paid_until=?,trial_ends=?,reads_limit=?,note=? WHERE id=?', b.plan, b.plan === 'active' && !o.stripe_sub ? until : o.paid_until, b.plan === 'trial' ? until : o.trial_ends, lim, String(b.note || '').slice(0, 1000), o.id); audit(req.user, 'plan set', `${o.id} ${b.plan} ${b.until || ''}`); return { ok: true }; });

  // ---------- pages ----------
  const stat = require('@fastify/static'), nm = (...p) => path.join(__dirname, '..', 'node_modules', ...p), pub = path.join(__dirname, '..', 'public');
  await app.register(stat, { root: pub, prefix: '/s/', index: false, maxAge: cfg.prod ? '1h' : 0 });
  for (const [p, r] of [['pdfjs', nm('pdfjs-dist')], ['pdfmake', nm('pdfmake', 'build')], ['mammoth', nm('mammoth')], ['font', nm('@fontsource-variable', 'manrope')]]) await app.register(stat, { root: r, prefix: `/v/${p}/`, index: false, decorateReply: false, maxAge: '7d' });
  const html = (rep, x, noindex) => { if (noindex) rep.header('x-robots-tag', 'noindex'); return rep.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(x); };
  for (const l of ['sk', 'cs', 'en']) { const b = l === 'sk' ? '' : '/' + l; app.get(b || '/', async (q, r) => html(r, pages.home(cfg, l))); for (const k of ['terms', 'privacy', 'dpa']) app.get(`${b}/${k}`, async (q, r) => html(r, pages.legal(cfg, l, k))); }
  app.get('/app', async (q, r) => html(r, pages.app(cfg), true)); app.get('/q/:token', async (q, r) => html(r.header('referrer-policy', 'no-referrer'), pages.quote(cfg), true));
  app.get('/robots.txt', async (q, r) => r.type('text/plain').send(cfg.closed.length ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /app\nDisallow: /q/\nDisallow: /api/\n'));
  app.get('/healthz', { config: { rateLimit: false } }, async () => { db.get('SELECT 1 x'); return { ok: true }; });

  // ---------- upkeep ----------
  async function backup() { const dir = path.join(cfg.data, 'backups'); await fsp.mkdir(dir, { recursive: true, mode: 0o700 }); const f = path.join(dir, `quotedesk-${new Date(now()).toISOString().slice(0, 10)}.db`); await fsp.rm(f + '.part', { force: true }); await db.raw.backup(f + '.part'); await fsp.rename(f + '.part', f); const all = (await fsp.readdir(dir)).filter(x => /^quotedesk-.*\.db$/.test(x)).sort(); for (const x of all.slice(0, -14)) await fsp.rm(path.join(dir, x)); return f; }
  async function upkeep() {
    const t = now(); db.run('DELETE FROM sessions WHERE expires<?', t); db.run('DELETE FROM tokens WHERE expires<?', t); db.run('DELETE FROM audit WHERE at<?', t - 365 * DAY); db.run('DELETE FROM stripe_events WHERE at<?', t - 60 * DAY); db.run('UPDATE jobs SET result=NULL WHERE finished<?', t - 7 * DAY);
    db.run('DELETE FROM trials WHERE at<?', t - 365 * DAY); db.run('DELETE FROM spend WHERE day<?', new Date(t - 90 * DAY).toISOString().slice(0, 10));
    await sweep(HOUR);
    await backup(); const st = await fsp.statfs(cfg.data); if (st.bavail / st.blocks < .1) mail.alert('The disk is almost full', `${Math.round(st.bavail / st.blocks * 100)} % free`);
  }
  // readings cut off by a restart are given back
  for (const j of db.all("SELECT id FROM jobs WHERE status IN('queued','running')")) { finish(j.id, { error: 'interrupted' }); dropJobFiles(j.id); }
  let timer; if (!over.noUpkeep) { const run = () => upkeep().catch(e => mail.alert('Nightly upkeep or backup failed', e.stack)); timer = setInterval(run, 6 * HOUR); timer.unref(); setInterval(() => sweep(HOUR).catch(() => {}), HOUR / 2).unref(); setTimeout(run, 20000).unref(); }
  app.addHook('onClose', async () => { stopping = true; clearInterval(timer); const t = Date.now(); while (live.size && Date.now() - t < (over.drain ?? 25000)) await new Promise(r => setTimeout(r, 200)); for (const c of live.values()) c.abort(); await new Promise(r => setTimeout(r, 100)); db.close(); });
  app.decorate('qd', { db, mail, plan, org, backup, upkeep, idle: async () => { while (live.size || queue.length) await new Promise(r => setTimeout(r, 10)); } });
  return app;
};
