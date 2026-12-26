'use strict';
const fs = require('node:fs/promises');
const crypto = require('node:crypto');

async function writeSafely(file, data) {
  const temp = `${file}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    const handle = await fs.open(temp, 'w');
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}
module.exports = { writeSafely };
