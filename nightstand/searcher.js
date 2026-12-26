'use strict';
// Searches one of the saved book lists in a worker, and lets the memory go when idle.
const path = require('node:path');
const { Worker } = require('node:worker_threads');

module.exports = function createSearcher(kind, file, prepare) {
  let ready;
  let count = 0;
  let idle;
  let current;
  const waiting = new Map();

  function open() {
    return new Promise((resolve, reject) => {
      const worker = new Worker(path.join(__dirname, 'catalog-worker.js'), { workerData: { kind, file }, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
      current = worker;
      worker.unref();
      const fail = (error) => {
        if (current === worker) ready = null;
        reject(error);
        for (const [n, w] of waiting) if (w.worker === worker) { w.reject(error); waiting.delete(n); }
      };
      worker.on('error', fail);
      worker.on('exit', () => fail(new Error('Title search stopped')));
      worker.on('message', (m) => {
        if (m.ready) return resolve(worker);
        waiting.get(m.n)?.resolve(m.found);
        waiting.delete(m.n);
      });
    });
  }

  function close() {
    clearTimeout(idle);
    ready = null;
    current?.terminate();
  }

  return {
    close,
    async search(words) {
      if (!ready) {
        const attempt = ready = prepare().then(open);
        attempt.catch(() => { if (ready === attempt) ready = null; });
      }
      const worker = await ready;
      clearTimeout(idle);
      idle = setTimeout(close, 180000);
      idle.unref?.();
      return new Promise((resolve, reject) => {
        const n = ++count;
        waiting.set(n, { resolve, reject, worker });
        worker.postMessage({ n, words });
      });
    },
  };
};
