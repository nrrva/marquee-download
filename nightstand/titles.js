'use strict';
// Project Gutenberg's official weekly title list.
const fs = require('node:fs/promises');
const zlib = require('node:zlib');
const createSearcher = require('./searcher');
const { writeSafely } = require('./library');

const LIST = 'https://www.gutenberg.org/cache/epub/feeds/pg_catalog.csv.gz';
const WEEKS_2 = 14 * 24 * 3600 * 1000;

function createTitles(file, get) {
  async function refresh() {
    let data = await get(LIST, { maxBytes: 80e6, timeoutMs: 120000 });
    // Some servers unpack it on the way.
    if (data[0] !== 0x1f || data[1] !== 0x8b) data = zlib.gzipSync(data);
    await writeSafely(file, data);
  }
  const searcher = createSearcher('gutenberg', file, async () => {
    const age = await fs.stat(file).then((s) => Date.now() - s.mtimeMs, () => Infinity);
    if (age === Infinity) await refresh();
    else if (age > WEEKS_2) refresh().catch(() => {}); // used from the next start
  });
  return {
    async search(words) {
      try {
        return await searcher.search(words);
      } catch (error) {
        await fs.rm(file, { force: true }); // damaged or missing: fetch a new one next time
        throw error;
      }
    },
  };
}

module.exports = { createTitles };
