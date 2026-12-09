// Audit folder instance yang tidak terdaftar di DB (yatim).
// Hanya membaca, tidak menghapus apa pun.
//
// Pemakaian: node scripts/audit-orphan-instances.mjs

import pg from 'pg'
import { readFileSync, readdirSync, statSync, lstatSync, existsSync } from 'node:fs'
import path from 'node:path'

const ENV_PATH = '/root/rexify-web/platform/.env'
const ROOT = '/root/rexify-bot/instances'

const env = Object.fromEntries(
    readFileSync(ENV_PATH, 'utf8')
        .split('\n')
        .filter(l => l.includes('=') && !l.trim().startsWith('#'))
        .map(l => {
            const i = l.indexOf('=')
            return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^["']|["']$/g, '')]
        })
)

// Ukuran folder tanpa mengikuti symlink. Instance mem-symlink lib/main.js/
// node_modules ke core, jadi kalau symlink diikuti seluruh isi core ikut
// terhitung dan angkanya membengkak palsu.
const size = dir => {
    let total = 0

    const walk = p => {
        let st
        try {
            st = lstatSync(p)
        } catch {
            return
        }

        if (st.isSymbolicLink()) return

        if (st.isDirectory()) {
            try {
                for (const f of readdirSync(p)) walk(path.join(p, f))
            } catch {
                // folder tanpa izin; lewati
            }
        } else {
            total += st.size
        }
    }

    walk(dir)
    return total
}

const client = new pg.Client({ connectionString: env.DATABASE_URL })
await client.connect()

const { rows } = await client.query('SELECT id, status FROM sessions')
const inDb = new Map(rows.map(r => [r.id, r.status]))

const dirs = readdirSync(ROOT).filter(d => {
    try {
        return statSync(path.join(ROOT, d)).isDirectory()
    } catch {
        return false
    }
})

const orphans = []

for (const d of dirs) {
    if (inDb.has(d)) continue

    const p = path.join(ROOT, d)
    const bytes = size(p)

    orphans.push({
        id: d,
        mb: bytes / 1048576,
        creds: existsSync(path.join(p, 'session', 'creds.json')),
        connected: existsSync(path.join(p, 'connected.txt')),
        mtime: statSync(p).mtime
    })
}

console.log(`Folder instance       : ${dirs.length}`)
console.log(`Terdaftar di DB       : ${dirs.length - orphans.length}`)
console.log(`Yatim (tidak ada di DB): ${orphans.length}`)
console.log(`Total ukuran yatim    : ${orphans.reduce((a, o) => a + o.mb, 0).toFixed(1)} MB`)
console.log('')

if (!orphans.length) {
    console.log('Tidak ada folder yatim.')
} else {
    console.log('id       | MB      | creds | connected | terakhir diubah')
    console.log('---------|---------|-------|-----------|----------------')
    for (const o of orphans.sort((a, b) => b.mb - a.mb)) {
        console.log(
            `${o.id.slice(0, 8)} | ${o.mb.toFixed(1).padStart(7)} | ${(o.creds ? 'ada' : '-').padEnd(5)} | ` +
            `${(o.connected ? 'ya' : '-').padEnd(9)} | ${o.mtime.toISOString().slice(0, 10)}`
        )
    }
}

await client.end()
