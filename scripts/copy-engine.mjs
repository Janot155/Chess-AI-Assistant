import { mkdir, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const source = resolve('node_modules/stockfish/bin');
const destination = resolve('public/engine');
const files = ['stockfish-19-lite-single.js', 'stockfish-19-lite-single.wasm'];
await mkdir(destination, { recursive: true });
for (const file of files) {
  const from = resolve(source, file);
  if (!existsSync(from)) {
    throw new Error(`Stockfish asset missing: ${from}. Run npm install and verify the stockfish package version.`);
  }
  await copyFile(from, resolve(destination, file));
}
console.log('Prepared Stockfish 19 lite single-threaded WASM engine.');