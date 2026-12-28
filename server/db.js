'use strict';
const Database = require('better-sqlite3'), fs = require('node:fs'), path = require('node:path');
// Each entry runs once, in order. Never edit an old one: add a new one.
const STEPS = [`
CREATE TABLE orgs(id TEXT PRIMARY KEY, name TEXT NOT NULL, settings TEXT NOT NULL DEFAULT '{}', plan TEXT NOT NULL DEFAULT 'trial', trial_ends INTEGER, paid_until INTEGER, reads_limit INTEGER, trial_limit INTEGER,
  stripe_customer TEXT, stripe_sub TEXT, seq_year INTEGER NOT NULL DEFAULT 0, seq INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL);
CREATE TABLE users(id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL DEFAULT '', pass TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN('owner','member')),
  lang TEXT NOT NULL DEFAULT 'sk', verified INTEGER, terms INTEGER NOT NULL, created INTEGER NOT NULL, seen INTEGER);
CREATE INDEX users_org ON users(org_id);
CREATE TABLE sessions(hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX sessions_user ON sessions(user_id);
CREATE TABLE tokens(hash TEXT PRIMARY KEY, kind TEXT NOT NULL, user_id TEXT REFERENCES users(id) ON DELETE CASCADE, org_id TEXT REFERENCES orgs(id) ON DELETE CASCADE, email TEXT NOT NULL, expires INTEGER NOT NULL, data TEXT);
CREATE INDEX tokens_email ON tokens(email);
CREATE TABLE items(id INTEGER PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, code TEXT NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL, cost REAL, price REAL, waste REAL NOT NULL DEFAULT 0, pack REAL NOT NULL DEFAULT 0, stock REAL, UNIQUE(org_id,code));
CREATE TABLE quotes(id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, no TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN('draft','sent','won','lost')), data TEXT NOT NULL, bytes INTEGER NOT NULL DEFAULT 0, version INTEGER NOT NULL DEFAULT 1, revision INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL DEFAULT '', customer TEXT NOT NULL DEFAULT '', gross REAL NOT NULL DEFAULT 0, cur TEXT NOT NULL DEFAULT 'EUR', token TEXT UNIQUE, snapshot TEXT, sent INTEGER, opened INTEGER, decided INTEGER, decision TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL, UNIQUE(org_id,no));
CREATE INDEX quotes_org ON quotes(org_id,updated);
CREATE TABLE files(id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, job_id TEXT, quote_id TEXT REFERENCES quotes(id) ON DELETE CASCADE, page INTEGER NOT NULL, crop INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, about TEXT NOT NULL, size INTEGER NOT NULL, created INTEGER NOT NULL);
CREATE INDEX files_quote ON files(quote_id); CREATE INDEX files_job ON files(job_id); CREATE INDEX files_org ON files(org_id);
CREATE TABLE jobs(id TEXT PRIMARY KEY, org_id TEXT NOT NULL REFERENCES orgs(id) ON DELETE CASCADE, user_id TEXT, kind TEXT NOT NULL, status TEXT NOT NULL, units INTEGER NOT NULL, charged INTEGER NOT NULL DEFAULT 1, trial INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, input TEXT, quote_id TEXT, result TEXT, error TEXT, tokens_in INTEGER NOT NULL DEFAULT 0, tokens_out INTEGER NOT NULL DEFAULT 0, usd REAL NOT NULL DEFAULT 0, created INTEGER NOT NULL, finished INTEGER);
CREATE INDEX jobs_org ON jobs(org_id,created); CREATE INDEX jobs_day ON jobs(created);
CREATE TABLE audit(id INTEGER PRIMARY KEY, org_id TEXT, user_id TEXT, action TEXT NOT NULL, detail TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE INDEX audit_org ON audit(org_id,at);
CREATE TABLE stripe_events(id TEXT PRIMARY KEY, at INTEGER NOT NULL);
-- these two outlive a deleted account: what the AI cost each day, and which trials were already used (address kept only as a hash)
CREATE TABLE spend(day TEXT PRIMARY KEY, usd REAL NOT NULL);
CREATE TABLE trials(hash TEXT PRIMARY KEY, ends INTEGER NOT NULL, used INTEGER NOT NULL, at INTEGER NOT NULL);
`];
function open(dir) {
  fs.mkdirSync(path.join(dir, 'files'), { recursive: true, mode: 0o700 });
  const db = new Database(path.join(dir, 'quotedesk.db'));
  db.pragma('journal_mode = WAL'); db.pragma('synchronous = FULL'); db.pragma('foreign_keys = ON'); db.pragma('busy_timeout = 5000'); db.pragma('secure_delete = ON');
  const at = db.pragma('user_version', { simple: true });
  if (at > STEPS.length) throw new Error('This database was written by a newer version of the service.');
  for (let i = at; i < STEPS.length; i++) db.transaction(() => { db.exec(STEPS[i]); db.pragma(`user_version = ${i + 1}`); })();
  const cache = new Map(), st = q => { let x = cache.get(q); if (!x) cache.set(q, x = db.prepare(q)); return x; };
  return { raw: db, get: (q, ...a) => st(q).get(...a), all: (q, ...a) => st(q).all(...a), run: (q, ...a) => st(q).run(...a), tx: f => db.transaction(f).immediate(), nest: f => db.transaction(f)(), close: () => db.close() };
}
module.exports = { open };
