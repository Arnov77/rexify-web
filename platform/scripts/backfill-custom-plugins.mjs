// Backfill: pasang semua plugin custom aktif ke instance bot pemiliknya.
// Jalankan sekali setelah fitur deploy aktif: node --env-file=.env scripts/backfill-custom-plugins.mjs
import { Client } from 'pg';
import { deployActiveForUser } from '../dist/customplugins/deploy.js';

const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const { rows } = await client.query(
  `SELECT DISTINCT p.user_id, s.id AS session_id
   FROM custom_plugins p
   JOIN sessions s ON s.user_id = p.user_id
   WHERE p.status = 'active'`,
);

const seen = new Set();
for (const row of rows) {
  const key = `${row.user_id}:${row.session_id}`;
  if (seen.has(key)) continue;
  seen.add(key);
  await deployActiveForUser(row.session_id, row.user_id);
  console.log('deploy ok', row.session_id);
}

await client.end();
console.log(`selesai: ${seen.size} instance`);
