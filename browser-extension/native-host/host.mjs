import fs from 'node:fs';
import path from 'node:path';

const localAppData = process.env.LOCALAPPDATA || process.env.TEMP || '.';
const targetDir = path.join(localAppData, 'WinThemeStudio');
const targetFile = path.join(targetDir, 'browser-media.json');

fs.mkdirSync(targetDir, { recursive: true });

let buffer = Buffer.alloc(0);

process.stdin.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  while (buffer.length >= 4) {
    const msgLen = buffer.readUInt32LE(0);
    if (buffer.length < 4 + msgLen) break;
    const rawJson = buffer.subarray(4, 4 + msgLen).toString('utf8');
    buffer = buffer.subarray(4 + msgLen);
    try {
      const parsed = JSON.parse(rawJson);
      const tmp = `${targetFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(parsed), 'utf8');
      fs.renameSync(tmp, targetFile);
    } catch {
      // Ignore malformed payload.
    }
  }
});
