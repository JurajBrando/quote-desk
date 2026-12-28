'use strict';
process.umask(0o077);   // the database and its copies: readable only by the service's own user
let cfg; try { cfg = require('./config.js').load(); } catch (e) { console.error(e.message); if (!e.settings || !process.env.RAILWAY_PROJECT_ID) process.exit(1); }
if (!cfg) return require('./setup.js')();   // on Railway: a page that says what is missing
let app; const started = (async () => { app = await require('./app.js')(cfg); await app.listen({ port: cfg.port, host: cfg.host }); })().catch(e => { console.error(e); process.exit(1); });
let down = false; for (const s of ['SIGTERM', 'SIGINT']) process.on(s, async () => { if (down) return; down = true; await started; app.log.info('stopping'); try { await app.close(); } finally { process.exit(0); } });
process.on('unhandledRejection', e => (app?.log || console).error({ err: e?.stack || String(e) }, 'unhandled'));
