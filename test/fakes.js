'use strict';
// Stand-ins for the AI provider and Stripe, speaking their real wire formats.
const http = require('node:http');
const listen = h => new Promise(ok => { const s = http.createServer((q, r) => { const b = []; q.on('data', x => b.push(x)); q.on('end', () => h(q, r, Buffer.concat(b))); }); s.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, close: () => { s.closeAllConnections(); s.close(); } })); });
async function ai() {
  const st = { calls: [], reply: null, delay: 0, status: 200, stop: 'end_turn' };
  const s = await listen(async (q, r, b) => {
    const body = JSON.parse(b); st.calls.push({ body, key: q.headers['x-api-key'] || q.headers.authorization?.slice(7) }); if (st.delay) await new Promise(x => setTimeout(x, st.delay)); if (r.destroyed) return;
    if (st.status !== 200) { r.writeHead(st.status, { 'content-type': 'application/json', 'retry-after': '0' }); return r.end(JSON.stringify({ type: 'error', error: { type: 'x', message: 'fake' } })); }
    const text = JSON.stringify(st.reply(body)); r.writeHead(200, { 'content-type': 'text/event-stream' }); const ev = (t, d) => r.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
    ev('message_start', { message: { id: 'm', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10000, output_tokens: 1 } } }); ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
    for (let i = 0; i < text.length; i += 500) ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: text.slice(i, i + 500) } });
    ev('content_block_stop', { index: 0 }); ev('message_delta', { delta: { stop_reason: st.stop, stop_sequence: null }, usage: { output_tokens: 2000 } }); ev('message_stop', {}); r.end();
  }); return Object.assign(st, s);
}
async function stripe() {
  const st = { calls: [], subs: [], sessions: [], get open() { return st.sessions.filter(x => x.status === 'open').length; } };
  const s = await listen((q, r, b) => { const u = q.url.split('?')[0]; st.calls.push({ m: q.method, u, b: Object.fromEntries(new URLSearchParams(b.toString())) }); const j = x => { r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(x)); }, list = d => j({ object: 'list', has_more: false, url: u, data: d });
    if (u === '/v1/customers') return j({ id: 'cus_1', object: 'customer' }); if (u === '/v1/billing_portal/sessions') return j({ id: 'bps', object: 'billing_portal.session', url: 'https://billing.stripe.com/x' });
    if (u === '/v1/checkout/sessions') { if (q.method === 'GET') return list(st.sessions.filter(x => x.status === 'open')); const x = { id: 'cs_' + st.sessions.length, object: 'checkout.session', status: 'open', url: 'https://checkout.stripe.com/x' }; st.sessions.push(x); return j(x); }
    let m; if ((m = u.match(/sessions\/(\w+)\/expire/))) { const x = st.sessions.find(y => y.id === m[1]); x.status = 'expired'; return j(x); } if (u === '/v1/subscriptions') return list(st.subs);
    if ((m = u.match(/subscriptions\/(\w+)$/))) { const x = st.subs.find(y => y.id === m[1]); if (q.method === 'DELETE') x.status = 'canceled'; return j(x); } r.writeHead(404); r.end('{}'); });
  return Object.defineProperties(st, Object.getOwnPropertyDescriptors(s));
}
module.exports = { ai, stripe };
