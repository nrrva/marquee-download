'use strict';
// Turns plain text and machine-read scans into headings, paragraphs and verse. From Nightstand.
const NAMED = /^(chapter|book|part|volume|vol\.|canto|act|scene|letter|stave|section|epilogue|prologue|preface|introduction|foreword|afterword|appendix|conclusion|etymology|contents|dedication)\b/i;
const NUMERAL = /^(?=[IVXLC])(C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})\.?$/;

function isHeading(lines, gapBefore) {
  if (lines.length > 3) return false;
  const text = lines.join(' ').trim();
  if (text.length > 110 || /[,;]$/.test(text)) return false;
  if (NUMERAL.test(text)) return true;
  if (NAMED.test(text)) {
    if (/^[a-z]/.test(text)) return false;
    const rest = text.replace(NAMED, '').trim();
    return !rest || /^([\dIVXLC]+\b|the\b|[.:—-]|(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|first|second|third|last)\b)/i.test(rest) && !/[a-z]{3}\.\s+[A-Z][a-z]+ .*\.$/.test(rest);
  }
  return gapBefore >= 3 && lines.length <= 2 && text.length <= 80 && /\p{Lu}/u.test(text) && text === text.toUpperCase();
}

function textToBlocks(input, { gutenberg = false } = {}) {
  let text = input.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\f/g, '\n\n\n\n');
  if (gutenberg) {
    const start = /\*\*\* ?START OF[^\n]*(?:\n[^\n*]+)*\*\*\*/.exec(text);
    const end = /\n\*\*\* ?END OF/.exec(text);
    text = text.slice(start ? start.index + start[0].length : 0, end ? end.index : undefined);
  }
  const blocks = [];
  let lines = [];
  let gap = 4;
  let gapBefore = 4;
  const flush = () => {
    if (!lines.length) return;
    const found = lines;
    lines = [];
    if (isHeading(found, gapBefore)) {
      blocks.push(['h', found.map((l) => l.trim()).join('\n')]);
      return;
    }
    const indented = found.some((l) => /^\s/.test(l));
    const prose = found.length === 1 || (!indented && Math.min(...found.slice(0, -1).map((l) => l.length)) > 45);
    if (prose) blocks.push(['p', found.map((l) => l.trim()).join(' ')]);
    else blocks.push(['v', found.join('\n')]);
  };
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    if (!line) { flush(); gap++; continue; }
    if (!lines.length) gapBefore = gap;
    gap = 0;
    lines.push(line);
  }
  flush();
  if (gutenberg) {
    const credit = /^(produced by|e-?text (prepared|produced)|this e-?(text|book) was|transcribed (by|from))/i;
    const first = blocks.findIndex(([, t]) => !credit.test(t.trim()));
    if (first > 0) blocks.splice(0, first);
  }
  return demoteLists(blocks);
}

// A long run of headings with nothing between them is a table of contents, not chapters.
function demoteLists(blocks) {
  for (let i = 0; i < blocks.length; i++) {
    let end = i;
    while (end < blocks.length && blocks[end][0] === 'h') end++;
    // The last heading of the run may be the first real chapter, so it stays.
    if (end - i >= 5) for (let j = i + 1; j < end - 1; j++) blocks[j][0] = 'v';
    if (end > i) i = end;
  }
  return blocks;
}

// Text read off scanned pages by a machine: drops page numbers and running titles,
// and rejoins words and paragraphs that a page or line break cut in two.
function scanToBlocks(input) {
  let text = input.replace(/\r\n?/g, '\n').replace(/\f/g, '\n\n').replace(/[ \t]+/g, ' ');
  const notice = text.slice(0, 20000).lastIndexOf('books.google.com');
  if (notice > 0) text = text.slice(text.indexOf('\n', notice));
  let parts = text.split(/\n\s*\n/).map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean)).filter((p) => p.length);
  const shape = (l) => l.toLowerCase().replace(/[^\p{L}]+/gu, '');
  const seen = new Map();
  for (const p of parts) if (p.length === 1 && p[0].length < 70) seen.set(shape(p[0]), (seen.get(shape(p[0])) || 0) + 1);
  parts = parts.filter((p) => {
    if (p.length > 1) return true;
    const l = p[0];
    if (/^[^\p{L}]*$/u.test(l) || /^[ivxlc]{1,6}$/.test(l) || /digiti[sz]ed by/i.test(l)) return false;
    return l.length >= 70 || seen.get(shape(l)) < 4 || NAMED.test(l);
  });
  const blocks = [];
  for (const lines of parts) {
    if (isHeading(lines, 1)) { blocks.push(['h', lines.join('\n')]); continue; }
    let joined = '';
    for (const l of lines) joined = /\p{Ll}[-¬]$/u.test(joined) && /^\p{Ll}/u.test(l) ? joined.slice(0, -1) + l : `${joined}${joined && ' '}${l}`;
    const last = blocks.at(-1);
    if (last?.[0] === 'p' && /^\p{Ll}/u.test(joined) && !/[.!?:"”’')]$/.test(last[1])) {
      last[1] = /\p{Ll}[-¬]$/u.test(last[1]) ? last[1].slice(0, -1) + joined : `${last[1]} ${joined}`;
    } else blocks.push(['p', joined]);
  }
  return demoteLists(blocks);
}

module.exports = { textToBlocks, scanToBlocks };
