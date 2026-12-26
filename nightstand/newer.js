'use strict';
// Newer free books from Smashwords. They ask apps to use their daily catalog file instead of
// their search page, so the app fetches that once, when asked, and keeps only the free books.
const fs = require('node:fs/promises');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const createSearcher = require('./searcher');

const LIST = 'https://sitemaps.smashwords.com/dev/books.latest.gz';

module.exports = function createNewer(folder, get) {
  const file = path.join(folder, 'smashwords-free.gz');
  const download = path.join(folder, 'smashwords.part');
  let job = null;
  let problem = '';
  const searcher = createSearcher('smashwords', file, async () => {});

  function build(output) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'newer-build.js'), { workerData: { input: download, output }, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
      let count = 0;
      worker.on('message', (m) => { if (m.count) count = m.count; else job.seen = m.seen; });
      worker.on('error', reject);
      worker.on('exit', () => (count ? resolve(count) : reject(new Error('List building stopped'))));
    });
  }

  async function run() {
    const fresh = `${file}.new`;
    try {
      await get.toFile(LIST, download, { maxBytes: 3e9, onProgress: (done, total) => { job.done = done; job.total = total; } });
      job.phase = 'sorting';
      await build(fresh);
      searcher.close();
      await fs.rename(fresh, file);
    } catch (error) {
      console.error('Smashwords list failed:', error.message);
      problem = error.code === 'ENOSPC' ? 'The disk is full. The list needs about 1 GB of free space while it downloads.'
        : error.friendly || "The Smashwords list didn't finish downloading. Try again.";
    } finally {
      await fs.rm(download, { force: true }).catch(() => {});
      await fs.rm(fresh, { force: true }).catch(() => {});
      job = null;
    }
  }

  return {
    async status() {
      const saved = await fs.stat(file).then((s) => s.mtimeMs, () => 0);
      return { ready: saved > 0, saved, problem, working: job && { ...job } };
    },
    fetch() {
      if (!job) {
        problem = '';
        job = { phase: 'downloading', done: 0, total: 0, seen: 0 };
        run();
      }
    },
    async search(words) {
      if (!await fs.stat(file).catch(() => null)) return [];
      return searcher.search(words);
    },
    // Leftovers from a download that was cut off by closing the app.
    tidy: () => fs.rm(download, { force: true }).catch(() => {}),
  };
};
