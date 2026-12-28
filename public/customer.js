{
const root = document.getElementById('root'), token = location.pathname.split('/').pop(), esc = Paper.esc, guess = ['sk', 'cs', 'de'].find(l => navigator.language.startsWith(l)) || 'en';
const api = async (p, body) => { const r = await fetch(`/api/public/${token}${p}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error), { code: j.error }); return j; };
const page = x => root.innerHTML = `<main class="wrap customer">${x}</main>`;
async function show() {
  let r; try { r = await api(''); } catch (e) { return page(`<h1>${esc(e.code === 'not_found' ? Paper.T[guess].gone : Paper.T[guess].fail)}</h1>`); }
  const s = r.quote, t = Paper.T[r.lang || s.lang]; document.documentElement.lang = r.lang || s.lang; if (r.state === 'changing') return page(`<h1>${esc(t.changing)}</h1>`);
  document.title = `${t.quote} ${s.no}`; const d = Paper.date(r.decided || s.until, t);
  page(`${r.state === 'sent' ? '' : `<p class="banner" role="status">${esc(t[r.state](d))}</p>`}${Paper.html(s)}<p class="row"><button id="pdf">${esc(t.pdf)}</button><span id="m" role="status"></span></p>${r.state === 'sent' ? `<form id="f"><div class="two"><label>${esc(t.who)}<input id="who" maxlength="120" autocomplete="name" required></label><label>${esc(t.note)}<textarea id="note" rows="2" maxlength="1000"></textarea></label></div><p class="small mute">${esc(t.hint)}</p><p class="row"><button class="main" value="1">${esc(t.yes)}</button><button value="0">${esc(t.no)}</button></p></form>` : ''}`);
  const m = x => document.getElementById('m').textContent = x;
  document.getElementById('pdf').onclick = async () => { try { Paper.save(await Paper.pdf(s), Paper.file(s, 'pdf')); } catch { m(t.fail); } };
  const f = document.getElementById('f'); if (!f) return; api('/seen', {}).catch(() => {});
  f.onsubmit = async e => { e.preventDefault(); const b = [...f.querySelectorAll('button')]; b.forEach(x => x.disabled = true); try { await api('/decision', { accept: e.submitter?.value !== '0', name: document.getElementById('who').value, note: document.getElementById('note').value, revision: s.revision, made: s.made }); await show(); scrollTo(0, 0); } catch (x) { b.forEach(y => y.disabled = false); m({ quote_changed: t.moved, quote_expired: t.moved, need_name: t.name }[x.code] || t.fail); } };
}
show();
}
