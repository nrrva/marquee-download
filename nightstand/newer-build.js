'use strict';
// Boils the Smashwords catalog (every book they sell, several GB unpacked) down to a small
// list of the free ones. Runs once per download, in a worker.
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const zlib = require('node:zlib');
const readline = require('node:readline');

const MOST = 120000;
const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');

function pick(line) {
  if (!/"amount_int":\s*0\b/.test(line)) return null; // quick look before the slow parse
  let b;
  try { b = JSON.parse(line); } catch { return null; }
  const id = Number(b.id);
  if (!Number.isInteger(id) || id < 1 || b.published !== true || b.adult || b.erotica || b.taboo_erotica || b.need_erotic_cert) return null;
  if (!Array.isArray(b.formats) || !b.formats.includes('EPUB') || b.language?.iso_code !== 'eng') return null;
  if (!Array.isArray(b.price?.prices) || !b.price.prices.some((p) => p.amount_int === 0)) return null;
  const subjects = [];
  for (const c of Array.isArray(b.categories) ? b.categories : []) subjects.push(clean(c?.name, 60), ...(Array.isArray(c?.parents) ? c.parents : []).map((p) => clean(p?.name, 60)));
  if (subjects.some((s) => /erotic/i.test(s))) return null;
  const tags = (Array.isArray(b.tags) ? b.tags : []).slice(0, 8).map((t) => clean(t, 40));
  const title = clean(b.title, 200);
  if (!title) return null;
  const author = (Array.isArray(b.contributors) ? b.contributors : []).filter((c) => c?.role === 'A01').slice(0, 3).map((c) => clean(c.account?.display_name, 80)).filter(Boolean).join(' and ');
  const year = new Date(Number(b.original_publication_date) || Number(b.publication_date) || 0).getUTCFullYear();
  return [id, title, author, year > 1970 ? year : 0, Math.round((Number(b.rating) || 0) * 10) / 10, Number(b.ratingCount) || 0,
    [...new Set([...subjects, ...tags])].filter((s) => s && s !== 'General').join('; ').slice(0, 220)];
}

async function build(input, output) {
  const source = fs.createReadStream(input).pipe(zlib.createGunzip());
  const lines = readline.createInterface({ input: source, crlfDelay: Infinity });
  let broken = null;
  source.on('error', (error) => { broken = error; lines.close(); });
  let books = [];
  let seen = 0;
  for await (const line of lines) {
    if (++seen % 50000 === 0) parentPort?.postMessage({ seen });
    const book = pick(line);
    if (book) books.push(book);
  }
  if (broken) throw broken;
  if (!books.length) throw new Error('No free books in the list');
  books.sort((a, b) => b[5] - a[5] || b[3] - a[3]);
  books = books.slice(0, MOST);
  fs.writeFileSync(output, zlib.gzipSync(books.map((b) => JSON.stringify(b)).join('\n')));
  return books.length;
}

if (parentPort && workerData?.input) build(workerData.input, workerData.output).then((count) => parentPort.postMessage({ count }));
module.exports = { pick, build };
