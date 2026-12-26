'use strict';
// Forgiving matching: typos, missing words, any order, half-typed words.

const SMALL = new Set('a an and the of in on or to for by with from is it at as de la le el der die das und et book novel'.split(' '));

const fold = (text) => text.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/['’]/g, '').toLowerCase();
// Different ways to write the same word.
const SAME = new Map(Object.entries({
  mister: 'mr', missus: 'mrs', doctor: 'dr', saint: 'st', colour: 'color', grey: 'gray',
  1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 20: 'twenty', 80: 'eighty',
}));
const plain = (word) => SAME.get(word) || word;
const wordsOf = (text) => (fold(text).match(/[\p{L}\p{N}]+/gu) || []).map(plain);

// Words worth matching on. "The" alone is still a search, so never return nothing.
function queryWords(text) {
  const all = [...new Set(wordsOf(text))].slice(0, 12);
  const useful = all.filter((w) => !SMALL.has(w));
  return useful.length ? useful : all;
}

const slack = (length) => (length < 4 ? 0 : length < 6 ? 1 : length < 10 ? 2 : 3);

// How many typos apart two words are; swapped neighbours count as one. Gives up past `max`.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let older = [];
  let old = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(old[j] + 1, row[j - 1] + 1, old[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, older[j - 2] + 1);
      row.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    older = old;
    old = row;
  }
  return old[b.length];
}

// 1 is the same word, 0 is unrelated.
function likeness(typed, word) {
  if (typed === word) return 1;
  if (typed.length >= 3 && word.startsWith(typed)) return 0.9;
  const max = slack(typed.length);
  if (!max || word.length < 3) return 0;
  const d = distance(typed, word, max);
  if (d > max) return 0;
  return (typed[0] === word[0] ? 0.86 : 0.74) - 0.09 * (d - 1);
}

class FuzzyIndex {
  constructor() {
    this.words = new Map(); // word -> [entry number, weight, entry number, weight, ...]
    this.entries = [];
  }

  // fields: [[text, weight], ...]
  add(id, fields) {
    const n = this.entries.push({ id, size: wordsOf(fields[0][0]).length }) - 1;
    const put = (word, weight) => {
      let places = this.words.get(word);
      if (!places) this.words.set(word, places = []);
      if (places.at(-2) !== n) places.push(n, weight);
      else if (places.at(-1) < weight) places[places.length - 1] = weight;
    };
    fields.forEach(([text, weight], i) => {
      const words = wordsOf(text);
      words.forEach((w, j) => {
        put(w, weight);
        // So "mobydick" finds "Moby Dick".
        if (i < 2 && j && words[j - 1].length + w.length >= 6 && !SMALL.has(words[j - 1])) put(words[j - 1] + w, weight * 0.95);
      });
    });
  }

  search(text, limit = 40) {
    const typed = queryWords(text);
    if (!typed.length) return [];
    const scores = new Map();
    const matched = new Map();
    const run = (words, share) => {
      for (const q of words) {
        const best = new Map();
        for (const [word, places] of this.words) {
          const like = likeness(q, word);
          if (!like) continue;
          for (let i = 0; i < places.length; i += 2) {
            const n = places[i];
            const v = like * places[i + 1];
            if (v > (best.get(n) || 0)) best.set(n, v);
          }
        }
        for (const [n, v] of best) {
          scores.set(n, (scores.get(n) || 0) + v * share);
          matched.set(n, (matched.get(n) || 0) + share);
        }
      }
    };
    run(typed, 1 / typed.length);
    // "franken stein" should find "Frankenstein".
    if (typed.length === 2 && typed.join('').length >= 6) {
      const joined = typed.join('');
      for (const [word, places] of this.words) {
        const like = likeness(joined, word);
        if (!like) continue;
        for (let i = 0; i < places.length; i += 2) {
          const v = like * places[i + 1];
          if (v > (scores.get(places[i]) || 0)) { scores.set(places[i], v); matched.set(places[i], 1); }
        }
      }
    }
    // One word in three may be misremembered altogether.
    const top = [...scores].reduce((best, [n, s]) => (matched.get(n) > 0.6 && s > best ? s : best), 0);
    return [...scores].filter(([n, s]) => matched.get(n) > 0.6 && s >= top * 0.62)
      .map(([n, score]) => ({ id: this.entries[n].id, score, size: this.entries[n].size }))
      .sort((a, b) => b.score - a.score || a.size - b.size || (a.id > b.id ? 1 : -1))
      .slice(0, limit);
  }
}

const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Finds passages in a book: the exact phrase if it is there, otherwise
// paragraphs that hold the words in any order, allowing for typos.
function findPassages(blocks, text, limit) {
  const terms = text.trim().split(/\s+/).filter(Boolean).slice(0, 12);
  if (!terms.length) return { count: 0, hits: [], close: false };
  const hits = [];
  let count = 0;
  const cut = (block, body, from, length) => {
    count++;
    if (hits.length >= limit) return;
    let start = Math.max(0, from - 60);
    let end = Math.min(body.length, from + length + 90);
    // Don't cut words in half.
    if (start) start = Math.min(from, start + Math.max(0, body.slice(start, from).search(/\s/) + 1));
    if (end < body.length) end = Math.max(from + length, body.lastIndexOf(' ', end));
    hits.push({
      block, match: body.slice(from, from + length),
      before: (start ? '…' : '') + body.slice(start, from), after: body.slice(from + length, end) + (end < body.length ? '…' : ''),
    });
  };
  const exact = new RegExp(terms.map((t) => escape(t).replace(/['’]/g, "['’]")).join('[\\s_]+'), 'giu');
  blocks.forEach(([, body], block) => {
    for (const m of body.matchAll(exact)) cut(block, body, m.index, m[0].length);
  });
  if (count) return { count, hits, close: false };

  const typed = queryWords(text);
  if (!typed.length) return { count: 0, hits: [], close: false };
  const known = new Map(); // word -> which typed word it stands for, and how well
  const meaning = (raw) => {
    if (!known.has(raw)) {
      const word = plain(fold(raw));
      let best = null;
      typed.forEach((q, i) => { const v = likeness(q, word); if (v > (best?.v || 0)) best = { i, v }; });
      known.set(raw, best);
    }
    return known.get(raw);
  };
  const need = typed.length < 3 ? typed.length : Math.ceil(typed.length * 0.66);
  const found = [];
  blocks.forEach(([, body], block) => {
    const last = new Map(); // typed word -> where it was last seen
    let best = null;
    for (const m of body.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’]\p{L}+)?/gu)) {
      const is = meaning(m[0]);
      if (!is) continue;
      last.set(is.i, { v: is.v, at: m.index, end: m.index + m[0].length });
      if (last.size < need) continue;
      // Words close together are a better match than the same words far apart.
      const places = [...last.values()];
      const from = Math.min(...places.map((p) => p.at));
      const span = m.index + m[0].length - from;
      const score = places.reduce((n, p) => n + p.v, 0) + 1.5 / (1 + span / 60);
      if (!best || score > best.score) best = { score, from, span, word: places.reduce((a, p) => (p.end - p.at > a.end - a.at ? p : a)) };
    }
    if (best) found.push({ block, body, ...best });
  });
  found.sort((a, b) => b.score - a.score || a.block - b.block);
  for (const f of found) {
    if (f.span <= 60) cut(f.block, f.body, f.from, f.span);
    else cut(f.block, f.body, f.word.at, f.word.end - f.word.at);
  }
  return { count, hits, close: count > 0 };
}

module.exports = { FuzzyIndex, findPassages, likeness, distance, wordsOf, queryWords };
