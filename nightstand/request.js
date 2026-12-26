'use strict';
// One web request through Electron's network stack. Electron's own fetch refuses to hand
// back a redirect, so this does: net.js checks where it leads before asking again.
const { net } = require('electron');

module.exports = function request(address, { signal, headers }) {
  return new Promise((resolve, reject) => {
    const ask = net.request({ url: address, method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store' });
    const stop = () => { ask.abort(); reject(signal.reason); };
    signal.addEventListener('abort', stop, { once: true });
    for (const [name, value] of Object.entries(headers)) ask.setHeader(name, value);
    ask.on('redirect', (status, _method, location) => {
      signal.removeEventListener('abort', stop);
      resolve(new Response(null, { status: [301, 302, 303, 307, 308].includes(status) ? status : 302, headers: { location } }));
      ask.abort();
    });
    ask.on('response', (reply) => {
      const body = new ReadableStream({
        start(out) {
          let open = true;
          const end = (work) => { if (open) { open = false; signal.removeEventListener('abort', stop); work(); } };
          reply.on('data', (chunk) => {
            if (!open) return;
            out.enqueue(new Uint8Array(chunk));
            if (out.desiredSize <= 0) reply.pause(); // let a slow reader catch up
          });
          reply.on('end', () => end(() => out.close()));
          reply.on('error', (error) => end(() => out.error(error)));
          reply.on('aborted', () => end(() => out.error(signal.reason || new Error('Connection lost'))));
          signal.addEventListener('abort', () => end(() => out.error(signal.reason)), { once: true });
        },
        pull() { reply.resume(); },
        cancel() { ask.abort(); },
      }, { highWaterMark: 64 });
      const empty = [204, 205, 304].includes(reply.statusCode);
      resolve(new Response(empty ? null : body, { status: Math.max(200, reply.statusCode), headers: { 'content-length': String([].concat(reply.headers['content-length'] || '')[0] || '') } }));
    });
    ask.on('error', reject);
    ask.end();
  });
};
