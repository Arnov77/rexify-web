// Bersihkan wrapper plugin custom yang bocor ke instance milik user lain.
// Jalankan: node --env-file=.env scripts/cleanup-leaked-custom-plugins.mjs [--apply]
import { readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { Client } from 'pg';
import { INSTANCES_DIR } from '../dist/paths.js';

const APPLY = process.argv.includes('--apply');

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

// instance -> user pemilik
const { rows: sessionRows } = await client.query('SELECT id, user_id FROM sessions');
const ownerOf = new Map(sessionRows.map((r) => [r.id, r.user_id]));

// user -> daftar command plugin custom miliknya
const { rows: pluginRows } = await client.query(
  'SELECT user_id, command FROM custom_plugins',
);
const pluginsByUser = new Map();
for (const row of pluginRows) {
  if (!pluginsByUser.has(row.user_id)) pluginsByUser.set(row.user_id, new Set());
  pluginsByUser.get(row.user_id).add(`${row.command}.js`);
}

const entries = await readdir(INSTANCES_DIR).catch(() => []);
let filesRemoved = 0;
let dirsChecked = 0;

for (const sessionId of entries) {
  const dir = path.join(INSTANCES_DIR, sessionId, 'plugins', 'custom');
  let files;
  try {
    const info = await stat(dir);
    if (!info.isDirectory()) continue;
    files = await readdir(dir);
  } catch {
    continue;
  }
  dirsChecked += 1;

  const owner = ownerOf.get(sessionId);
  const allowed = owner ? pluginsByUser.get(owner) ?? new Set() : new Set();

  for (const file of files) {
    if (!file.endsWith('.js')) continue;
    if (allowed.has(file)) continue;
    const target = path.join(dir, file);
    console.log(`${APPLY ? 'HAPUS' : 'AKAN HAPUS'} ${sessionId.slice(0, 8)} -> ${file} (owner ${owner ? owner.slice(0, 8) : '?'})`);
    if (APPLY) await rm(target, { force: true });
    filesRemoved += 1;
  }
}

await client.end();
console.log(
  `\n${APPLY ? 'Selesai' : 'Dry-run'}: ${filesRemoved} file ${APPLY ? 'dihapus' : 'akan dihapus'} di ${dirsChecked} folder plugin/custom.`,
);
if (!APPLY) console.log('Jalankan ulang dengan --apply untuk benar-benar menghapus.');
