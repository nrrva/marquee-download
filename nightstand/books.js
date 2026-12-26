'use strict';
// Nightstand's book search: every free-book site it knows, with the same checks on
// copyright, loans and addresses. Marquee's Reading section is the interface.
const path = require('node:path');
const { createFetcher, readCatalog, readStandard, readTextbooks, underCopyright, archiveAddress, readArchive, FriendlyError } = require('./net');
const { FuzzyIndex, queryWords, wordsOf, findPassages } = require('./fuzzy');
const request = require('./request');
const createNewer = require('./newer');
const { createTitles } = require('./titles');

let get;
let titles;
let newer;
const catalog = new Map();

const splitId = (id) => [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)];

async function askCatalog(params, timeoutMs) {
  const query = new URLSearchParams({ copyright: 'false', mime_type: 'text/plain', ...params });
  const data = await get(`https://gutendex.com/books/?${query}`, { maxBytes: 5e6, timeoutMs });
  let result;
  try { result = readCatalog(JSON.parse(data.toString('utf8'))); } catch {
    throw new FriendlyError('Project Gutenberg sent an answer the app could not read. Try again in a minute.');
  }
  if (catalog.size > 20000) catalog.clear();
  for (const b of result.books) catalog.set(b.id, b);
  return result;
}

// Shown when the popularity list can't be reached.
const FAVORITES = [
  [1342, 'Pride and Prejudice', 'Jane Austen'], [84, 'Frankenstein; Or, The Modern Prometheus', 'Mary Wollstonecraft Shelley'],
  [2701, 'Moby Dick; Or, The Whale', 'Herman Melville'], [11, "Alice's Adventures in Wonderland", 'Lewis Carroll'],
  [1661, 'The Adventures of Sherlock Holmes', 'Arthur Conan Doyle'], [345, 'Dracula', 'Bram Stoker'],
  [98, 'A Tale of Two Cities', 'Charles Dickens'], [174, 'The Picture of Dorian Gray', 'Oscar Wilde'],
  [76, 'Adventures of Huckleberry Finn', 'Mark Twain'], [120, 'Treasure Island', 'Robert Louis Stevenson'],
  [2600, 'War and Peace', 'Leo Tolstoy'], [64317, 'The Great Gatsby', 'F. Scott Fitzgerald'],
].map(([id, title, author]) => ({ id: `gutenberg:${id}`, title, author, language: 'en', hasCover: true }));

const remember = (list) => { for (const b of list) if (!catalog.has(b.id)) catalog.set(b.id, b); return list; };

// Two ways to search, so one being down doesn't matter: Gutendex, an outside service that ranks
// by popularity but wants exact spelling, and Gutenberg's own title list, which the app keeps
// a copy of and searches itself, forgiving typos.
let quietUntil = 0; // after Gutendex fails, leave it alone for five minutes
async function searchCatalog(words, page) {
  if (!words || page > 1) {
    try {
      if (page === 1 && Date.now() < quietUntil) throw new Error('Gutendex is resting');
      return { ...await askCatalog({ ...(words && { search: words }), ...(page > 1 && { page: String(page) }) }, page > 1 ? 20000 : 8000), close: [] };
    } catch (error) {
      if (page > 1) throw error;
      if (Date.now() >= quietUntil) quietUntil = Date.now() + 300000;
      return { books: remember(FAVORITES), more: false, close: [] };
    }
  }
  const [direct, own] = await Promise.allSettled([
    Date.now() < quietUntil ? Promise.reject(new FriendlyError("Project Gutenberg's search isn't answering. Try again in a few minutes.")) : askCatalog({ search: words }, 8000),
    titles.search(words)]);
  if (direct.status === 'rejected' && Date.now() >= quietUntil) quietUntil = Date.now() + 300000;
  if (own.status === 'rejected') console.error('Title list unavailable:', own.reason?.message);
  if (direct.status === 'rejected' && own.status === 'rejected') throw direct.reason;
  const found = direct.status === 'fulfilled' ? direct.value : { books: [], more: false };
  const have = new Set(found.books.map((b) => b.id));
  const close = found.books.length >= 8 || own.status === 'rejected' ? []
    : remember(own.value.filter((b) => !have.has(b.id)).slice(0, 24));
  return { ...found, close, limited: own.status === 'rejected' };
}

async function searchArchive(words) {
  const typed = queryWords(words);
  if (!typed.length) return [];
  const data = await get(archiveAddress(typed), { maxBytes: 5e6 });
  let books;
  try { books = readArchive(JSON.parse(data.toString('utf8'))); } catch {
    throw new FriendlyError('The Internet Archive sent an answer the app could not read. Try again in a minute.');
  }
  // Many libraries scanned the same book, so keep the most used scan of each.
  const seen = new Set();
  books = books.filter((b) => {
    const key = `${wordsOf(b.title.split(/[:;/]/)[0]).join(' ')}|${wordsOf(b.author).at(-1)}`;
    return !seen.has(key) && seen.add(key);
  });
  const index = new FuzzyIndex();
  for (const b of books) index.add(b.id, [[b.title, 1], [b.author, 0.97]]);
  const byId = new Map(books.map((b) => [b.id, b]));
  const best = index.search(words, 24).map((r) => byId.get(r.id));
  for (const b of best) catalog.set(b.id, b);
  return best;
}

const search = (address, params) => `${address}?${new URLSearchParams(params)}`;

async function searchStandard(words) {
  const html = await get(search('https://standardebooks.org/ebooks', { query: words, view: 'list', 'per-page': '24' }), { maxBytes: 5e6, timeoutMs: 20000 });
  return remember(readStandard(html.toString('utf8')).slice(0, 24));
}

async function standardBook(entry, name) {
  const file = await get(`https://standardebooks.org/ebooks/${name}/downloads/${name.replaceAll('/', '_')}.epub?source=download`, { maxBytes: 60e6, timeoutMs: 120000 });
  if (file[0] !== 0x50 || file[1] !== 0x4b) throw new FriendlyError("Standard Ebooks didn't send the book. Try again in a few minutes.");
  return file;
}

async function searchTextbooks(words) {
  const data = await get(search('https://open.umn.edu/opentextbooks/textbooks.json', { q: words }), { maxBytes: 20e6, timeoutMs: 20000 });
  let books;
  try { books = readTextbooks(JSON.parse(data.toString('utf8'))); } catch {
    throw new FriendlyError('The Open Textbook Library sent an answer the app could not read.');
  }
  return remember(books);
}

const searchNewer = async (words) => remember((await newer.search(words)).map((b) => ({ ...b, page: `https://www.smashwords.com/books/view/${b.id.slice(11)}` })));

async function gutenbergText(name) {
  const limits = { maxBytes: 40e6, timeoutMs: 120000 };
  try {
    return await get(`https://www.gutenberg.org/cache/epub/${name}/pg${name}.txt`, limits);
  } catch (error) {
    if (!error.missing) throw error;
    return get(`https://www.gutenberg.org/ebooks/${name}.txt.utf-8`, limits);
  }
}

async function archiveText(name) {
  const limits = { maxBytes: 40e6, timeoutMs: 120000 };
  try {
    return await get(`https://archive.org/download/${name}/${name}_djvu.txt`, limits);
  } catch (error) {
    if (!error.missing) throw error;
    // A few scans name their files differently, so look the name up.
    const about = JSON.parse((await get(`https://archive.org/metadata/${name}`, { maxBytes: 10e6 })).toString('utf8'));
    const file = about.files?.find((f) => f.format === 'DjVuTXT' && f.private !== 'true');
    if (typeof file?.name !== 'string') throw error;
    return get(`https://archive.org/download/${name}/${encodeURIComponent(file.name)}`, limits);
  }
}

function coverAddress(b) {
  if (!b.hasCover) return null;
  const [site, name] = splitId(b.id);
  return b.coverAt || (site === 'archive' ? `https://archive.org/services/img/${name}` : `https://www.gutenberg.org/cache/epub/${name}/pg${name}.cover.medium.jpg`);
}
const outward = (list) => list.map((b) => ({
  id: b.id, title: b.title, author: b.author, year: b.year || null, cover: coverAddress(b), page: b.page || null, rating: b.ratings ? b.rating : null, ratings: b.ratings || 0,
}));

/** An EPUB with pictures when the site has one, else plain text. */
async function fetchBook(id) {
  const entry = catalog.get(id);
  if (!entry || entry.page) throw new FriendlyError('Search for the book again, then add it.');
  const [site, name] = splitId(id);
  const about = { title: entry.title, author: entry.author, cover: coverAddress(entry) };
  if (site === 'standard') return { ...about, epub: await standardBook(entry, name) };
  if (site === 'archive') return { ...about, scan: await archiveText(name) };
  if (entry.unchecked) {
    // The title list doesn't say which few books are still under copyright. Their text does.
    if (underCopyright(await gutenbergText(name))) throw new FriendlyError('That book is still under copyright, so the app left it out.');
  }
  try {
    const epub = await get(`https://www.gutenberg.org/ebooks/${name}.epub3.images`, { maxBytes: 80e6, timeoutMs: 120000 });
    if (epub[0] === 0x50 && epub[1] === 0x4b) return { ...about, epub };
  } catch (error) {
    if (!error.missing) throw error;
  }
  return { ...about, text: await gutenbergText(name) };
}

async function getCover(address) {
  const data = await get(address, { maxBytes: 3e6, timeoutMs: 20000 });
  return data[0] === 0xff && data[1] === 0xd8 ? data : null;
}

module.exports = {
  setUp(folder) {
    get = createFetcher(request);
    titles = createTitles(path.join(folder, 'titles.csv.gz'), get);
    newer = createNewer(folder, get);
    newer.tidy();
  },
  search: {
    gutenberg: async (words, page) => { const r = await searchCatalog(words, page); return { books: outward([...r.books, ...r.close]), more: r.more }; },
    standard: async (words) => ({ books: outward(await searchStandard(words)), more: false }),
    archive: async (words) => ({ books: outward(await searchArchive(words)), more: false }),
    textbooks: async (words) => ({ books: outward(await searchTextbooks(words)), more: false }),
    smashwords: async (words) => ({ books: outward(await searchNewer(words)), more: false }),
  },
  newerStatus: () => newer.status(),
  newerFetch: () => newer.fetch(),
  fetchBook, getCover, findPassages,
};
