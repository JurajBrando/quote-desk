'use strict';
const nodemailer = require('nodemailer'), crypto = require('node:crypto');
const T = {
  sk: { hi: 'Dobrý deň,', ignore: 'Ak ste o to nežiadali vy, túto správu ignorujte.', valid: h => `Odkaz platí ${h} hodín.`,
    verify: ['Potvrďte svoj e-mail', 'kliknutím potvrdíte svoj e-mail a otvoríte svoj účet:'], exists: ['Účet už máte', 'niekto sa pokúsil založiť účet s týmto e-mailom, ale účet už existuje. Prihláste sa tu, alebo si nastavte nové heslo:'],
    reset: ['Nové heslo', 'kliknutím si nastavíte nové heslo:'], invite: (o, a) => [`${o} vás pozýva do ${a}`, `firma ${o} vás pozýva do svojho účtu. Účet si vytvoríte tu:`],
    won: (n, c) => [`Ponuka ${n} bola prijatá`, `zákazník ${c} prijal ponuku ${n}.`], lost: (n, c) => [`Ponuka ${n} bola odmietnutá`, `zákazník ${c} odmietol ponuku ${n}.`], note: 'Poznámka zákazníka:' },
  cs: { hi: 'Dobrý den,', ignore: 'Pokud jste o to nežádali vy, tuto zprávu ignorujte.', valid: h => `Odkaz platí ${h} hodin.`,
    verify: ['Potvrďte svůj e-mail', 'kliknutím potvrdíte svůj e-mail a otevřete svůj účet:'], exists: ['Účet už máte', 'někdo se pokusil založit účet s tímto e-mailem, ale účet už existuje. Přihlaste se zde, nebo si nastavte nové heslo:'],
    reset: ['Nové heslo', 'kliknutím si nastavíte nové heslo:'], invite: (o, a) => [`${o} vás zve do ${a}`, `firma ${o} vás zve do svého účtu. Účet si vytvoříte zde:`],
    won: (n, c) => [`Nabídka ${n} byla přijata`, `zákazník ${c} přijal nabídku ${n}.`], lost: (n, c) => [`Nabídka ${n} byla odmítnuta`, `zákazník ${c} odmítl nabídku ${n}.`], note: 'Poznámka zákazníka:' },
  en: { hi: 'Hello,', ignore: 'If this was not you, ignore this message.', valid: h => `The link works for ${h} hours.`,
    verify: ['Confirm your e-mail', 'click to confirm your e-mail and open your account:'], exists: ['You already have an account', 'someone tried to create an account with this e-mail, but one already exists. Sign in here, or set a new password:'],
    reset: ['New password', 'click to set a new password:'], invite: (o, a) => [`${o} invites you to ${a}`, `${o} invites you to join their account. Create your access here:`],
    won: (n, c) => [`Quote ${n} was accepted`, `${c} accepted quote ${n}.`], lost: (n, c) => [`Quote ${n} was declined`, `${c} declined quote ${n}.`], note: "The customer's note:" }
};
const line = s => String(s).replace(/[\r\n\t]+/g, ' ').slice(0, 200);
module.exports = (cfg, log) => {
  const tr = cfg.smtp.url && cfg.smtp.from ? nodemailer.createTransport(cfg.smtp.url, { connectionTimeout: 15000, socketTimeout: 30000 }) : null;
  // Railway's smaller plans block SMTP, so mail can also go through Resend over HTTPS
  async function resend(to, subject, text, key) {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { authorization: `Bearer ${cfg.smtp.resend}`, 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify({ from: cfg.smtp.from, to: to.split(','), subject, text }) });
    if (r.ok) return; const d = await r.json().catch(() => ({})), e = new Error(`Resend ${r.status}: ${line(d.message || d.name || '')}`); e.code = r.status; e.final = r.status < 500 && r.status !== 429; throw e;
  }
  const byWeb = !!(cfg.smtp.resend && cfg.smtp.from);
  async function send(to, subject, text) {
    if (byWeb) { const key = crypto.randomUUID(); for (let i = 0; ; i++) try { return await resend(to, line(subject), text, key); } catch (e) { if (i >= 2 || e.final) { log.error({ err: e.message, code: e.code }, 'mail not sent'); throw e; } await new Promise(r => setTimeout(r, 1500 * (i + 1)).unref()); } }
    if (!tr) { if (!cfg.prod) { api.dev.push({ to, subject, text }); if (api.dev.length > 200) api.dev.shift(); }
      else if (/\/app#(verify|reset|invite)=/.test(text)) log.warn({ to, link: text.match(/https:\S+/)[0] }, 'No e-mail account is set up yet. Open this link yourself');   // private mode only: the log belongs to the operator
      return; }
    for (let i = 0; ; i++) try { return await tr.sendMail({ from: cfg.smtp.from, to, subject: line(subject), text }); } catch (e) { if (i >= 2) { log.error({ err: e.message, code: e.code }, 'mail not sent'); throw e; } await new Promise(r => setTimeout(r, 1500 * (i + 1)).unref()); }
  }
  const body = (t, ...p) => [t.hi, ...p, `${cfg.name}\n${cfg.op.email || cfg.url}`].join('\n\n');
  const link = (kind, hours) => (to, lang, url) => { const t = T[lang] || T.en; return send(to, `${t[kind][0]} - ${cfg.name}`, body(t, t[kind][1], url, ...(hours ? [t.valid(hours)] : []), t.ignore)); };
  let last = 0;
  const api = { dev: [], send, verify: link('verify', 48), exists: link('exists'), reset: link('reset', 2),
    invite: (to, lang, url, org) => { const t = T[lang] || T.en, [a, b] = t.invite(line(org), cfg.name); return send(to, a, body(t, b, url, t.valid(168), t.ignore)); },
    decided: (to, lang, won, no, cust, note, url) => { const t = T[lang] || T.en, [a, b] = t[won ? 'won' : 'lost'](line(no), line(cust)); return send(to, a, body(t, b, ...(note ? [`${t.note}\n${note}`] : []), url)); },
    // tells the operator about trouble, at most once every 30 minutes
    alert: (what, detail) => { log.error({ detail }, what); if (Date.now() - last < 18e5 || !cfg.admins.length) return; last = Date.now(); send(cfg.admins.join(','), `[${cfg.name}] ${what}`, `${what}\n\n${String(detail).slice(0, 1000)}\n\n${cfg.url}`).catch(() => {}); } };
  return api;
};
