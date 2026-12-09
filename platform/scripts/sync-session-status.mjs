// Sinkronisasi status sesi di DB dengan kenyataan pm2/proses.
// Tahap 1: bot yang mati tapi DB masih `connecting` -> `disconnected`.
//
// Pemakaian:
//   node scripts/sync-session-status.mjs           # dry-run (default, tidak menulis)
//   node scripts/sync-session-status.mjs --apply   # benar-benar menulis

import pg from 'pg'
import { readFileSync, readdirSync, readlinkSync } from 'node:fs'
import { execSync } from 'node:child_process'
import path from 'node:path'

const APPLY = process.argv.includes('--apply')
const ENV_PATH = '/root/rexify-web/platform/.env'

const env = Object.fromEntries(
    readFileSync(ENV_PATH, 'utf8')
        .split('\n')
        .filter(l => l.includes('=') && !l.trim().startsWith('#'))
        .map(l => {
            const i = l.indexOf('=')
            return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]
        })
)

// Sesi id -> status pm2
const pm2State = new Map()
for (const p of JSON.parse(execSync('pm2 jlist', { maxBuffer: 1e8 }).toString())) {
    const m = p.name.match(/^rexify-([0-9a-f-]{36})$/)
    if (m) pm2State.set(m[1], p.pm2_env.status)
}

// Sesi yang punya proses node hidup (cwd = instances/<id>)
const prosesHidup = new Set()
for (const pid of readdirSync('/proc').filter(x => /^\d+$/.test(x))) {
    try {
        const cwd = readlinkSync(`/proc/${pid}/cwd`)
        const m = cwd.match(/instances\/([0-9a-f-]{36})/)
        if (m) prosesHidup.add(m[1])
    } catch {
        // proses hilang di tengah pembacaan; abaikan
    }
}

const client = new pg.Client({ connectionString: env.DATABASE_URL })
await client.connect()

// Hanya sesi yang status DB-nya "hidup" tapi kenyataannya mati.
const { rows } = await client.query(
    `SELECT id, status, phone_number, updated_at
       FROM sessions
      WHERE status IN ('connecting', 'connected')`
)

const perluDiubah = []

for (const r of rows) {
    const pm = pm2State.get(r.id) ?? 'TIDAK-ADA'
    const hidup = prosesHidup.has(r.id)

    // Konsisten: pm2 online dan proses benar-benar jalan.
    if (pm === 'online' && hidup) continue

    perluDiubah.push({ ...r, pm, hidup })
}

console.log(`Mode      : ${APPLY ? 'APPLY (menulis)' : 'DRY-RUN (tidak menulis)'}`)
console.log(`Sesi hidup di DB : ${rows.length}`)
console.log(`Perlu disinkron  : ${perluDiubah.length}`)
console.log(`Proses node hidup: ${prosesHidup.size}`)
console.log('')

if (perluDiubah.length) {
    console.log('id         | status lama | pm2        | proses')
    console.log('-----------|-------------|------------|-------')
    for (const s of perluDiubah) {
        console.log(
            `${s.id.slice(0, 8)}   | ${String(s.status).padEnd(11)} | ${s.pm.padEnd(10)} | ${s.hidup ? 'HIDUP' : 'MATI'}`
        )
    }
    console.log('')
}

if (!APPLY) {
    console.log('Jalankan dengan --apply untuk menerapkan perubahan di atas.')
    await client.end()
    process.exit(0)
}

// Update satu per satu supaya bisa dihitung dan dibatalkan kalau ada error.
let berubah = 0
for (const s of perluDiubah) {
    const res = await client.query(
        `UPDATE sessions SET status = 'disconnected', updated_at = now()
          WHERE id = $1 AND status = $2`,
        [s.id, s.status]
    )
    berubah += res.rowCount ?? 0
}

console.log(`✅ ${berubah} sesi diubah ke 'disconnected'.`)
await client.end()
