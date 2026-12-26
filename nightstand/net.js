'use strict';
// Everything the app fetches from the internet goes through here.
// Only HTTPS, only the book sites, with size and time limits.

const fs = require('node:fs');
const { once } = require('node:events');

const SITES = {
  'gutendex.com': 'Project Gutenberg', 'www.gutenberg.org': 'Project Gutenberg', 'gutenberg.org': 'Project Gutenberg',
  'standardebooks.org': 'Standard Ebooks', 'open.umn.edu': 'the Open Textbook Library', 'sitemaps.smashwords.com': 'Smashwords',
  'archive.org': 'the Internet Archive',
};

// The Internet Archive hands downloads to numbered servers such as ia800100.us.archive.org.
const allowed = (host) => Object.hasOwn(SITES, host) || /^[a-z0-9-]+(\.[a-z]{2})?\.archive\.org$/.test(host);

function checkUrl(value, base) {
  const url = new URL(value, base);
  if (url.protocol === 'http:' && allowed(url.hostname) && !url.port) url.protocol = 'https:';
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !allowed(url.hostname))
    throw new Error('Blocked address');
  return url;
}

class FriendlyError extends Error {}

const AGENT = 'Nightstand/2.1';

function createFetcher(fetchImpl) {
  // Follows redirects one at a time, checking each address, then hands every piece to `take`.
  async function fetchInto(address, { maxBytes, signal, take, start }) {
    let url = checkUrl(address);
    const site = SITES[url.hostname] || 'the site';
    try {
      for (let hop = 0; hop < 6; hop++) {
        const reply = await fetchImpl(url.href, { signal, headers: { 'User-Agent': AGENT } });
        if (reply.status >= 300 && reply.status < 400) {
          await reply.body?.cancel();
          const next = reply.headers.get('location');
          if (!next) throw new Error('Bad redirect');
          url = checkUrl(next, url);
          continue;
        }
        if (reply.status === 404) throw Object.assign(new FriendlyError('That book has no copy the app can download.'), { missing: true });
        if (!reply.ok) throw new Error(`HTTP ${reply.status}`);
        start?.(Number(reply.headers.get('content-length')) || 0);
        let size = 0;
        for await (const chunk of reply.body) {
          size += chunk.length;
          if (size > maxBytes) throw new FriendlyError('That download is too large to be a normal book.');
          await take(chunk, size);
        }
        return;
      }
      throw new Error('Too many redirects');
    } catch (error) {
      if (error instanceof FriendlyError || error.code === 'ENOSPC') throw error;
      if (signal.aborted) throw new FriendlyError(`${site[0].toUpperCase()}${site.slice(1)} took too long to answer. Try again in a minute.`);
      console.error('Download failed:', url.hostname, error.message);
      throw new FriendlyError(`Couldn't reach ${site}. Check your internet connection, then try again.`);
    }
  }

  async function get(address, { maxBytes, timeoutMs = 45000 }) {
    const chunks = [];
    await fetchInto(address, { maxBytes, signal: AbortSignal.timeout(timeoutMs), take: (chunk) => { chunks.push(chunk); } });
    return Buffer.concat(chunks);
  }

  // For the one big list: straight to disk, giving up only when nothing arrives for a minute.
  get.toFile = async (address, file, { maxBytes, onProgress }) => {
    const stop = new AbortController();
    let quiet;
    const alive = () => { clearTimeout(quiet); quiet = setTimeout(() => stop.abort(new Error('Stalled')), 60000); };
    const out = fs.createWriteStream(file);
    const broken = new Promise((_, no) => { out.on('error', no); });
    broken.catch(() => {});
    let total = 0;
    alive();
    try {
      await fetchInto(address, {
        maxBytes, signal: stop.signal, start: (size) => { total = size; },
        take: async (chunk, size) => {
          alive();
          if (!out.write(chunk)) await Promise.race([once(out, 'drain'), broken]);
          onProgress?.(size, total);
        },
      });
      out.end();
      await Promise.race([once(out, 'finish'), broken]);
    } finally {
      clearTimeout(quiet);
      out.destroy();
    }
  };
  return get;
}

const str = (value, max) => (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '');

// Turns "Austen, Jane" into "Jane Austen".
function personName(name) {
  const [last, first, ...rest] = str(name, 200).replace(/\s*\([^)]*\)/g, '').split(', ');
  return first && !rest.length ? `${first} ${last}` : [last, first, ...rest].filter(Boolean).join(', ');
}

// Keeps only what the app uses, and only US public domain books with a text copy.
function readCatalog(data) {
  const books = [];
  for (const b of Array.isArray(data?.results) ? data.results : []) {
    if (!Number.isInteger(b?.id) || b.id < 1 || b.copyright !== false) continue;
    const kinds = Object.keys(b.formats || {});
    if (!kinds.some((k) => k.startsWith('text/plain'))) continue;
    books.push({
      id: `gutenberg:${b.id}`,
      title: str(b.title, 300) || 'Untitled',
      author: (Array.isArray(b.authors) ? b.authors : []).slice(0, 3).map((a) => personName(a?.name)).filter(Boolean).join(' and ') || 'Unknown author',
      language: str(Array.isArray(b.languages) ? b.languages[0] : '', 8),
      hasCover: kinds.includes('image/jpeg'),
    });
  }
  return { books, more: Boolean(data?.next) };
}

// ---------- Internet Archive ----------

// US copyright has run out on books published more than 95 full years ago.
const lastFreeYear = (now = new Date()) => now.getFullYear() - 96;
// Library scans only. The Archive also holds loans and things people uploaded themselves.
const LIBRARIES = ['americana', 'europeanlibraries', 'toronto', 'library_of_congress'];
const LOANS = new Set(['inlibrary', 'printdisabled', 'lendinglibrary', 'internetarchivebooks_restricted']);

function archiveAddress(words, now) {
  const clauses = words.slice(0, 6).map((w) => {
    const near = w.length < 4 ? w : `${w}~${w.length < 6 ? 1 : 2}`;
    return `(title:${near} OR creator:${near})`;
  });
  const q = [...clauses, 'mediatype:texts', 'format:DjVuTXT', `collection:(${LIBRARIES.join(' OR ')})`,
    `date:[1400-01-01 TO ${lastFreeYear(now)}-12-31]`, 'NOT collection:(inlibrary OR printdisabled)'].join(' AND ');
  const query = new URLSearchParams({ q, rows: '60', output: 'json' });
  for (const f of ['identifier', 'title', 'creator', 'year', 'collection', 'language']) query.append('fl[]', f);
  query.append('sort[]', 'downloads desc');
  return `https://archive.org/advancedsearch.php?${query}`;
}

const list = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v]);
function readArchive(data, now) {
  if (!Array.isArray(data?.response?.docs)) throw new Error('Unexpected answer');
  const books = [];
  for (const d of data.response.docs) {
    const year = Number(list(d.year)[0]);
    const groups = list(d.collection);
    if (typeof d.identifier !== 'string' || !/^[A-Za-z0-9][\w.-]{0,150}$/.test(d.identifier)) continue;
    // Checked again here, so a change in how the site searches can't let a loan or a newer book through.
    if (!(year >= 1400 && year <= lastFreeYear(now)) || groups.some((g) => LOANS.has(g)) || !groups.some((g) => LIBRARIES.includes(g))) continue;
    books.push({
      id: `archive:${d.identifier}`,
      title: str(list(d.title)[0], 300) || 'Untitled',
      author: list(d.creator).slice(0, 3).map((c) => personName(str(c, 200).replace(/,?\s*(b\. |ca\. ?)?\d{4}\??(-(\d{4})?\??)?.*$/, ''))).filter(Boolean).join(' and ') || 'Unknown author',
      language: str(list(d.language)[0], 20),
      year,
      hasCover: true,
    });
  }
  return books;
}

// Gutenberg shares a few books that are still under copyright. The title list doesn't say which,
// but the book's own text does.
const underCopyright = (text) => /this is a copyrighted project gutenberg/i.test(text.subarray(0, 20000).toString('utf8'));

// ---------- Standard Ebooks ----------

const plain = (html) => str(html.replace(/<[^>]*>/g, '').replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|(amp|lt|gt|quot|apos|nbsp));/gi, (_all, dec, hex, name) => {
  if (name) return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[name.toLowerCase()];
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}), 300);

function readStandard(html) {
  const books = [];
  for (const [, name, body] of html.matchAll(/<li typeof="schema:Book" about="\/ebooks\/([a-z0-9-]+(?:\/[a-z0-9-]+){1,3})">([\s\S]*?)(?=<li typeof="schema:Book"|<\/ol>)/g)) {
    const title = /property="schema:name">([\s\S]*?)<\/span>/.exec(body)?.[1];
    if (!title) continue;
    const people = /<p class="author"[^>]*>[\s\S]*?<\/p>/g;
    const cover = /"(\/images\/covers\/[\w.-]+\/[0-9a-f]+\/cover)(?:@2x)?\.jpg/.exec(body)?.[1];
    books.push({ id: `standard:${name}`, title: plain(title), author: [...body.matchAll(people)].map((m) => plain(m[0])).join(' and ') || 'Unknown author',
      language: 'en', hasCover: Boolean(cover), coverAt: cover && `https://standardebooks.org${cover}.jpg` });
  }
  return books;
}

// ---------- Open Textbook Library ----------

function readTextbooks(data) {
  if (!Array.isArray(data?.data)) throw new Error('Unexpected answer');
  const books = [];
  for (const t of data.data) {
    if (!Number.isInteger(t?.id) || !/^https:\/\/open\.umn\.edu\/opentextbooks\/textbooks\/[\w-]+$/.test(t.url || '')) continue;
    const people = (Array.isArray(t.contributors) ? t.contributors : []).slice(0, 3).map((c) => str(c?.name, 100) || [c?.first_name, c?.last_name].map((n) => str(n, 60)).filter(Boolean).join(' '));
    books.push({ id: `textbook:${t.id}`, title: str(t.title, 300) || 'Untitled', author: people.filter(Boolean).join(' and ') || 'Open Textbook Library',
      year: Number.isInteger(t.copyright_year) ? t.copyright_year : 0, page: t.url });
  }
  return books;
}

module.exports = { underCopyright, readStandard, readTextbooks, archiveAddress, readArchive, checkUrl, createFetcher, readCatalog, personName, FriendlyError };
