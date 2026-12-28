/* Spreadsheets come from strangers, so they are opened here, away from the page, and can be stopped. */
importScripts('/s/xlsx/xlsx.full.min.js');
onmessage = ({ data: { buf, text, write } }) => { try {
  if (write) { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(write), 'List1'); return postMessage({ file: XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) }); }
  const wb = text != null ? XLSX.read(text, { type: 'string', raw: true }) : XLSX.read(buf);
  postMessage({ sheets: wb.SheetNames.slice(0, 20).map(n => ({ name: String(n), rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '', blankrows: false }).slice(0, 25000).map(r => r.slice(0, 60).map(c => typeof c === 'number' ? c : String(c).slice(0, 500))) })) });
} catch (e) { postMessage({ error: String(e.message || e) }); } };
