'use strict';
// Shown on Railway while the service cannot start yet. It names the missing settings, never their values, and accepts nothing:
// what is typed into the box stays in the browser until its owner pastes it into Railway.
const http = require('node:http'), crypto = require('node:crypto'), fs = require('node:fs'), path = require('node:path'), { load } = require('./config.js');
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const FIRST = ['ADMIN_EMAILS=', 'ANTHROPIC_API_KEY='];
const OPEN = ['RESEND_API_KEY=', 'MAIL_FROM=', 'OPERATOR_NAME=', 'OPERATOR_ADDRESS=', 'OPERATOR_ID=', 'OPERATOR_EMAIL='];
module.exports = function setup(env = process.env, port = Number(env.PORT) || 8080) {
  let bad = []; try { load(env); } catch (e) { bad = e.settings || ['A setting is wrong: see the log']; }
  const unset = l => l.filter(x => !(env[x.slice(0, -1)] || '').trim()), block = [...unset(FIRST), 'RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30'].join('\n'), later = unset(OPEN);
  const script = "document.getElementById('c').onclick=async e=>{const t=document.getElementById('t');try{await navigator.clipboard.writeText(t.value)}catch{t.select();document.execCommand('copy')}e.target.textContent='Copied'}";
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'base.css'), 'utf8') + 'main{max-width:720px;margin:0 auto;padding:48px 20px}h1{margin:0 0 12px}h2{margin:36px 0 8px}li{margin:8px 0}textarea{width:100%;font:15px/1.6 ui-monospace,monospace;padding:12px;margin:8px 0}';
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Almost there</title><style>${css}</style></head><body><main>
<h1>Almost there</h1><p>The service is installed. It starts by itself once these are done in Railway:</p><ul>${bad.map(x => `<li>${esc(x)}</li>`).join('')}</ul>
<h2>Settings to add</h2><p>Fill in the values here, copy, then paste into Railway: your service, Variables, Raw Editor. Then press Deploy. Nothing you type here is sent anywhere.</p>
<textarea id="t" rows="${block.split('\n').length + 1}" spellcheck="false" autocomplete="off" aria-label="Settings">${esc(block)}</textarea><p><button class="main" id="c">Copy</button></p>
<p>ADMIN_EMAILS is your own e-mail. The Anthropic key comes from console.anthropic.com.</p>
${later.length ? `<h2>Later, before customers can sign up</h2><p>Until these are set, only you can create an account: ${later.map(x => `<code>${esc(x.slice(0, -1))}</code>`).join(', ')}.</p>` : ''}
</main><script>${script}</script></body></html>`;
  const sha = crypto.createHash('sha256').update(script).digest('base64');
  const srv = http.createServer((q, r) => {
    if (q.url === '/healthz') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end('{"ok":true,"setup":true}'); }
    r.writeHead(q.method === 'GET' || q.method === 'HEAD' ? 200 : 405, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'content-security-policy': `default-src 'none';style-src 'unsafe-inline';script-src 'sha256-${sha}';base-uri 'none';form-action 'none';frame-ancestors 'none'` });
    r.end(q.method === 'GET' ? html : '');
  });
  srv.listen(port, '0.0.0.0', () => console.log('Setup page is on. Waiting for the settings above.'));
  for (const s of ['SIGTERM', 'SIGINT']) process.once(s, () => { srv.closeAllConnections?.(); srv.close(() => process.exit(0)); });
  return srv;
};
