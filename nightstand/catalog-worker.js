'use strict';
// Holds one saved book list in memory and answers searches, off the main thread.
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const zlib = require('node:zlib');
const { FuzzyIndex } = require('./fuzzy');
const { parseCsv } = require('./csv');
const { personName } = require('./net');

const index = new FuzzyIndex();
const books = new Map();
const text = zlib.gunzipSync(fs.readFileSync(workerData.file), { maxOutputLength: 150e6 }).toString('utf8');
const near = (a, b) => Math.round(b.score * 12) - Math.round(a.score * 12);

function loadGutenberg() {
  let at = null;
  for (const row of parseCsv(text)) {
    if (!at) {
      at = Object.fromEntries(['Text#', 'Type', 'Title', 'Authors', 'Subjects', 'Language'].map((name) => [name, row.indexOf(name)]));
      if (at['Text#'] < 0 || at.Title < 0 || at.Authors < 0) throw new Error('Unexpected catalog layout');
      continue;
    }
    const id = Number(row[at['Text#']]);
    if (!Number.isInteger(id) || id < 1 || (row[at.Type] && row[at.Type] !== 'Text')) continue;
    books.set(id, [row[at.Title] || '', row[at.Authors] || '', row[at.Language] || '']);
    const authors = (row[at.Authors] || '').replace(/\b\d{3,4}\??|\b(BCE|CE)\b|\[[^\]]*\]/g, ' ');
    index.add(id, [[(row[at.Title] || '').slice(0, 400), 1], [authors.slice(0, 400), 0.97], [(row[at.Subjects] || '').slice(0, 400), 0.6]]);
  }
  const describe = ({ id, score }) => {
    const [title, authors, language] = books.get(id);
    // Authors first; illustrators, editors and translators are marked in brackets.
    const people = authors.split(';').map((a) => a.trim()).filter((a) => a && !/\[/.test(a)).slice(0, 3)
      .map((a) => personName(a.replace(/,?\s*(\d{1,4}\??( BCE)?)?-(\d{1,4}\??( BCE| CE)?)?$/, '')));
    return { id: `gutenberg:${id}`, score, title: title.replace(/\s+/g, ' ').trim().slice(0, 300) || 'Untitled',
      author: people.join(' and ') || 'Unknown author', language: language.slice(0, 8), hasCover: true, unchecked: true };
  };
  // Near-equal matches go to the lower number: Gutenberg started with the best-known books.
  return (words) => index.search(words, 60).sort((a, b) => near(a, b) || a.id - b.id).slice(0, 36).map(describe);
}

function loadSmashwords() {
  for (const line of text.split('\n')) {
    const [id, title, author, year, rating, ratings, subjects] = JSON.parse(line);
    books.set(id, { id: `smashwords:${id}`, title, author: author || 'Unknown author', year, rating, ratings });
    index.add(id, [[title, 1], [author, 0.97], [subjects, 0.7]]);
  }
  // The list is already sorted by how many people rated each book.
  const favorites = [...books.values()].filter((b) => b.rating >= 4).slice(0, 36);
  const votes = (f) => books.get(f.id).ratings;
  return (words) => (words ? index.search(words, 300).sort((a, b) => near(a, b) || votes(b) - votes(a)).slice(0, 36).map((f) => books.get(f.id)) : favorites);
}

const search = workerData.kind === 'smashwords' ? loadSmashwords() : loadGutenberg();
if (index.entries.length < 1) throw new Error('Empty catalog');
parentPort.postMessage({ ready: index.entries.length });
parentPort.on('message', ({ n, words }) => parentPort.postMessage({ n, found: search(words) }));
