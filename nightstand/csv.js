'use strict';
// A small CSV reader: quoted fields, doubled quotes, line breaks inside quotes.
function* parseCsv(text) {
  let row = [];
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < text.length) {
    let field = '';
    if (text[i] === '"') {
      i++;
      for (;;) {
        const end = text.indexOf('"', i);
        if (end < 0) { field += text.slice(i); i = text.length; break; }
        field += text.slice(i, end);
        i = end + 1;
        if (text[i] !== '"') break;
        field += '"';
        i++;
      }
    } else {
      const start = i;
      while (i < text.length && text[i] !== ',' && text[i] !== '\n' && text[i] !== '\r') i++;
      field = text.slice(start, i);
    }
    row.push(field);
    if (text[i] === ',') { i++; if (i === text.length) row.push(''); continue; }
    if (text[i] === '\r') i++;
    if (text[i] === '\n') i++;
    else if (i < text.length && text[i - 1] !== '\r') { i++; continue; }
    yield row;
    row = [];
  }
  if (row.length) yield row;
}
module.exports = { parseCsv };
