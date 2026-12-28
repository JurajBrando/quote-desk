/* Opens what the customer sent and prepares it for reading: pictures, PDF, Excel, Word, text and e-mails with attachments. */
const Files = (() => {
  const LONG = 2576, MAXPAGES = 20; let n = 0;
  const decode = (b, cs) => { try { return new TextDecoder(cs || 'utf-8', { fatal: !cs }).decode(b); } catch { return new TextDecoder('windows-1250').decode(b); } };
  function sheet(msg, transfer) { return new Promise((ok, bad) => { const w = new Worker('/s/xlsx-worker.js'), t = setTimeout(() => { w.terminate(); bad(new Error('timeout')); }, 30000); const end = () => { clearTimeout(t); w.terminate(); }; w.onmessage = e => { end(); e.data.error ? bad(new Error(e.data.error)) : ok(e.data); }; w.onerror = () => { end(); bad(new Error('worker')); }; w.postMessage(msg, transfer || []); }); }
  // "1,20" in a CSV must stay text, or it would be read as 120.
  async function book(f) { const buf = await f.arrayBuffer(); return (await sheet(/\.(csv|txt)$/i.test(f.name) ? { text: decode(buf) } : { buf })).sheets; }
  const writeBook = async rows => new Blob([(await sheet({ write: rows })).file], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const jpg = (c, q = .88) => new Promise((ok, bad) => c.toBlob(b => b ? ok(b) : bad(new Error('picture')), 'image/jpeg', q));
  async function setPage(p, c) { p.blob = await jpg(c, .92); p.w = c.width; p.h = c.height; if (p.url) URL.revokeObjectURL(p.url); p.url = URL.createObjectURL(p.blob); c.width = c.height = 1; return p; }
  async function rotate(p) { const i = await createImageBitmap(p.blob), c = canvas(i.height, i.width), x = c.getContext('2d'); x.translate(c.width, 0); x.rotate(Math.PI / 2); x.drawImage(i, 0, 0); i.close(); await setPage(p, c); }
  async function image(f, st) {
    const i = await createImageBitmap(f, { imageOrientation: 'from-image' }).catch(() => { throw new Error(_('{f} could not be opened as a picture. Save iPhone HEIC photos and DWG drawings as JPG or PDF first.', { f: f.name })); });
    const s = Math.min(1, 4600 / Math.max(i.width, i.height), Math.sqrt(16e6 / (i.width * i.height))), c = canvas(i.width * s, i.height * s), x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0, c.width, c.height); i.close(); st.pages.push(await setPage({ key: 'k' + n++, name: f.name }, c));
  }
  let pdfjs;
  async function pdf(f, st, say) {
    pdfjs ||= await import('/v/pdfjs/legacy/build/pdf.min.mjs').catch(() => { throw new Error(_.err('offline')); }); pdfjs.GlobalWorkerOptions.workerSrc = '/v/pdfjs/legacy/build/pdf.worker.min.mjs';
    const task = pdfjs.getDocument({ data: await f.arrayBuffer(), isEvalSupported: false, enableXfa: false, cMapUrl: '/v/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/v/pdfjs/standard_fonts/', wasmUrl: '/v/pdfjs/wasm/', iccUrl: '/v/pdfjs/iccs/' });
    const doc = await task.promise.catch(e => { throw new Error(_(e.name === 'PasswordException' ? '{f} is protected by a password.' : '{f} could not be opened.', { f: f.name })); });
    try { for (let k = 1; k <= doc.numPages; k++) {
      if (st.pages.length >= MAXPAGES) { st.notes.push(_('Only the first 20 pages can be read at once. The rest of {f} was left out.', { f: f.name })); break; }
      say(_('Opening {f}, page {k} of {n}…', { f: f.name, k, n: doc.numPages }));
      const pg = await doc.getPage(k), b = pg.getViewport({ scale: 1 }), long = Math.max(b.width, b.height), v = pg.getViewport({ scale: Math.min((long > 1300 ? 4600 : LONG) / long, Math.sqrt(16e6 / (b.width * b.height))) }), c = canvas(v.width, v.height);
      await pg.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: v, background: '#fff' }).promise;
      const p = await setPage({ key: 'k' + n++, name: doc.numPages > 1 ? `${f.name} (${k})` : f.name }, c), t = (await pg.getTextContent()).items.map(i => i.str + (i.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' ').trim(); if (t) p.words = t.slice(0, 20000); st.pages.push(p); pg.cleanup();
    } } finally { task.destroy(); }
  }
  function mail(bin, depth = 0) {   // bin: one character per byte
    const cut = bin.search(/\r?\n\r?\n/), head = (cut < 0 ? bin : bin.slice(0, cut)).replace(/\r?\n[ \t]+/g, ' '), body = cut < 0 ? '' : bin.slice(cut).replace(/^\r?\n\r?\n/, '');
    const h = k => head.match(new RegExp('^' + k + ':\\s*(.*)$', 'im'))?.[1] || '', bytes = x => Uint8Array.from(x, c => c.charCodeAt(0)), qp = x => x.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (m, c) => String.fromCharCode(parseInt(c, 16))), b64 = x => { try { return atob(x.replace(/[^A-Za-z0-9+/=]/g, '')); } catch { return ''; } };
    const word = x => x.replace(/\?=\s+=\?/g, '?==?').replace(/=\?([^?]+)\?([BQ])\?([^?]*)\?=/gi, (m, cs, e, v) => decode(bytes(/b/i.test(e) ? b64(v) : qp(v.replace(/_/g, ' '))), cs));
    const type = h('Content-Type'), out = { text: '', html: '', files: [], from: word(h('From')), subject: word(h('Subject')) }, edge = type.match(/boundary="?([^";]+)"?/i)?.[1];
    if (/^multipart/i.test(type) && edge && depth < 6) { for (const part of body.split('--' + edge).slice(1)) { if (part.startsWith('--')) break; const m = mail(part.replace(/^\r?\n/, ''), depth + 1); out.text += m.text; out.html += m.html; out.files.push(...m.files); } return out; }
    const enc = h('Content-Transfer-Encoding'), data = bytes(/base64/i.test(enc) ? b64(body) : /quoted/i.test(enc) ? qp(body) : body), hd = h('Content-Disposition') + ';' + type, star = [...hd.matchAll(/name\*(?:\d+\*?)?="?([^";]+)"?/gi)].map(x => x[1]).join('').replace(/^[\w-]*'[^']*'/, '');
    let name = word(hd.match(/name="?([^";]+)"?/i)?.[1] || ''); if (star) try { name = decodeURIComponent(star); } catch { name = star; }
    if (name) out.files.push(new File([data], name)); else { const x = decode(data, type.match(/charset="?([^";\s]+)/i)?.[1]); if (/^text\/html/i.test(type)) out.html = new DOMParser().parseFromString(x.replace(/<(br|\/p|\/tr|\/div)[^>]*>/gi, '$&\n'), 'text/html').body.textContent; else if (!type || /^text/i.test(type)) out.text = x; }
    return out;
  }
  async function one(f, st, say, inside) {
    const ext = f.name.split('.').pop().toLowerCase(), put = text => { if (text.trim()) st.texts.push({ key: 'k' + n++, name: f.name, text: text.slice(0, 60000) }); };
    if (f.size > 60e6) throw new Error(_('{f} is larger than 60 MB.', { f: f.name })); if (!f.size) throw new Error(_('{f} could not be opened.', { f: f.name }));
    try {
      if (ext === 'pdf') await pdf(f, st, say);
      else if (['xlsx', 'xls', 'csv'].includes(ext)) put((await book(f)).map(s => `[${s.name}]\n` + s.rows.map(r => r.join(' | ').replace(/( \| )+$/, '')).join('\n')).join('\n\n'));
      else if (ext === 'docx') { await Paper.script('/v/mammoth/mammoth.browser.min.js'); put((await mammoth.extractRawText({ arrayBuffer: await f.arrayBuffer() })).value); }
      else if (ext === 'txt') put(decode(await f.arrayBuffer()));
      else if (ext === 'eml') { const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); const m = mail(s); put(`From: ${m.from}\nSubject: ${m.subject}\n\n${(m.text || m.html).trim()}`);
        if (!inside) for (const a of m.files) { if (/\.(png|jpe?g|gif|webp)$/i.test(a.name) && a.size < 15000) continue; if (/\.(pdf|png|jpe?g|webp|xlsx?|csv|docx|txt)$/i.test(a.name)) await one(a, st, say, true).catch(e => st.notes.push(e.message)); else st.notes.push(_('An attachment was skipped: {f}', { f: a.name })); } }
      else { if (st.pages.length >= MAXPAGES) throw new Error(_('Only the first 20 pages can be read at once. The rest of {f} was left out.', { f: f.name })); await image(f, st); }
    } catch (e) { const known = _.words.some(w => w.some(x => x.includes('{f}') && e.message.includes(x.split('{f}')[1].trim() || '\u0000'))); throw known || e.message === _.err('offline') ? e : new Error(_('{f} could not be opened.', { f: f.name })); }
  }
  // One picture of the whole page, plus overlapping close-ups when the page holds more detail than one picture can carry.
  async function pack(pages, send) {   // send stores one picture and returns its id
    const out = [];
    for (const p of pages) {
      const im = await createImageBitmap(p.blob), long = Math.max(p.w, p.h), s = Math.min(1, LONG / long), c = canvas(p.w * s, p.h * s); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); const o = { name: p.name, file: await send(await jpg(c)), crops: [] };
      if (long > 3000) { const cols = 2, rows = 2, w = p.w / cols, h = p.h / rows; for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) { const x = Math.max(0, w * (k - .08)), y = Math.max(0, h * (r - .08)), cw = Math.min(p.w - x, w * 1.16), ch = Math.min(p.h - y, h * 1.16), z = Math.min(1, LONG / Math.max(cw, ch)), q = canvas(cw * z, ch * z); q.getContext('2d').drawImage(im, x, y, cw, ch, 0, 0, q.width, q.height); o.crops.push({ where: `row ${r + 1} of ${rows}, column ${k + 1} of ${cols}`, file: await send(await jpg(q)) }); } }
      im.close(); out.push(o);
    }
    return out;
  }
  return { one, pack, rotate, book, writeBook };
})();
