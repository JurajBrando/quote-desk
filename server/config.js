'use strict';
// Every setting comes from the environment. In production the service does not run with unsafe or missing settings.
// On Railway the address, storage folder and proxy are found by themselves; a missing setting shows a setup page (server/setup.js),
// and until mail and company details are filled in only ADMIN_EMAILS can sign up (`closed`).
const path = require('node:path');
function load(env = process.env) {
  const prod = env.NODE_ENV === 'production', s = (k, d = '') => (env[k] ?? '').trim() || d;
  const n = (k, d) => { const v = Number(s(k, String(d))); if (!Number.isFinite(v) || v < 0) throw new Error(`${k} must be a number`); return v; };
  const rail = !!(s('RAILWAY_PROJECT_ID') || s('RAILWAY_ENVIRONMENT_ID')), volume = s('RAILWAY_VOLUME_MOUNT_PATH');
  const c = {
    rail, closed: [],
    prod, port: n('PORT', 8080), host: s('HOST', '0.0.0.0'), url: s('APP_URL', s('RAILWAY_PUBLIC_DOMAIN') ? `https://${s('RAILWAY_PUBLIC_DOMAIN')}` : 'http://localhost:8080').replace(/\/+$/, ''), name: s('APP_NAME', 'Quote desk'),
    data: path.resolve(rail && volume || s('DATA_DIR', path.join(__dirname, '..', 'data'))), proxy: n('TRUST_PROXY', rail ? 1 : 0), proxySet: rail || s('TRUST_PROXY') !== '', logLevel: s('LOG_LEVEL', 'info'),
    admins: s('ADMIN_EMAILS').toLowerCase().split(/[,\s]+/).filter(Boolean),
    ai: { key: s('ANTHROPIC_API_KEY'), base: s('ANTHROPIC_BASE_URL') || undefined, model: s('AI_MODEL', 'claude-opus-5-6'), matchModel: s('AI_MATCH_MODEL', 'claude-sonnet-5-6'),
      // USD per million tokens, used only for the cost figures and the daily safety limit
      price: { 'claude-opus-5-6': [4, 20], 'claude-sonnet-5-6': [2, 10], 'claude-fable-5-2': [8, 40], 'claude-haiku-5-5': [0.1, 0.5] },
      daily: n('AI_DAILY_BUDGET_USD', 30), parallel: n('AI_PARALLEL', 4), timeout: n('AI_TIMEOUT_SECONDS', 600) * 1000 },
    smtp: { url: s('SMTP_URL'), from: s('MAIL_FROM'), resend: s('RESEND_API_KEY') },
    stripe: { key: s('STRIPE_SECRET_KEY'), hook: s('STRIPE_WEBHOOK_SECRET'), price: s('STRIPE_PRICE_ID'), tax: s('STRIPE_AUTOMATIC_TAX') === 'true', host: s('STRIPE_TEST_HOST') },
    plan: { price: n('PLAN_PRICE', 290), currency: s('PLAN_CURRENCY', 'EUR'), reads: n('PLAN_READS', 150), trialDays: n('TRIAL_DAYS', 14), trialReads: n('TRIAL_READS', 10), storageMb: n('STORAGE_MB', 5000), trialStorageMb: n('TRIAL_STORAGE_MB', 300) },
    // who runs the service: printed on the legal pages and in e-mails
    op: { name: s('OPERATOR_NAME'), address: s('OPERATOR_ADDRESS'), id: s('OPERATOR_ID'), tax: s('OPERATOR_TAX_ID'), register: s('OPERATOR_REGISTER'), email: s('OPERATOR_EMAIL'), phone: s('OPERATOR_PHONE'), hosting: s('HOSTING_PROVIDER', rail ? 'Railway' : ''), mail: s('MAIL_PROVIDER', s('RESEND_API_KEY') ? 'Resend' : '') }
  };
  const bad = [], later = rail ? c.closed : bad;   // `later`: needed before customers may come in
  if (prod) {
    if (rail && !volume) bad.push('No storage is attached: right-click the service, Attach Volume, mount path /data. Without it everything is lost at each update');
    if (!/^https:\/\/[^/]+$/.test(c.url)) bad.push(rail && !s('APP_URL') ? 'No public address yet: service Settings, Networking, Generate Domain' : 'APP_URL must be the public https:// address, without a path');
    if (!c.ai.key) bad.push('ANTHROPIC_API_KEY is missing');
    if (!c.smtp.url && !c.smtp.resend || !c.smtp.from) later.push('RESEND_API_KEY (or SMTP_URL) and MAIL_FROM are needed: people confirm their e-mail and reset passwords by mail');
    if (!c.admins.length) bad.push('ADMIN_EMAILS is missing');
    for (const [k, v] of Object.entries({ OPERATOR_NAME: c.op.name, OPERATOR_ADDRESS: c.op.address, OPERATOR_ID: c.op.id, OPERATOR_EMAIL: c.op.email, HOSTING_PROVIDER: c.op.hosting, MAIL_PROVIDER: c.op.mail })) if (!v) later.push(`${k} is missing: the law requires it on the public pages`);
    if (!c.proxySet) bad.push('TRUST_PROXY is missing: 1 behind the supplied Caddy or on Railway, 0 if visitors connect directly. Without it everyone shares one set of limits');
    if (c.stripe.host) bad.push('STRIPE_TEST_HOST is for tests only');
    if (c.stripe.key && (!c.stripe.hook || !c.stripe.price)) bad.push('STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_ID are needed with STRIPE_SECRET_KEY');
  }
  if (bad.length) { const e = new Error('The service cannot start:\n- ' + bad.join('\n- ')); e.settings = bad; throw e; }
  return c;
}
module.exports = { load };
