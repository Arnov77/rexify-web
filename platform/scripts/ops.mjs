#!/usr/bin/env node
// CLI operasional Rexify untuk cek user, transaksi, dan session bot tanpa buka SQL manual.
// Read-only secara default. Satu-satunya perintah yang menulis ke DB adalah `activate`,
// dan itu wajib `--yes` (lihat `--help`).
//
// Jalankan di server platform (butuh DATABASE_URL dari .env):
//   node scripts/ops.mjs user budi@example.com
//   node scripts/ops.mjs tx rexify-xxxxxxxx
//   node scripts/ops.mjs pending
//   node scripts/ops.mjs activate rexify-xxxxxxxx --dry-run
//   node scripts/ops.mjs bot <session-id>

import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { hostname } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLATFORM_DIR = path.join(SCRIPT_DIR, '..')
const ENV_PATH = path.join(PLATFORM_DIR, '.env')
const AUDIT_PATH = path.join(PLATFORM_DIR, '.ops-audit.log')

// Samakan dengan src/billing/plans.ts. Kalau durasi plan berubah, ubah juga di sini.
const PLAN_DURATION_DAYS = { pro: 30, enterprise: 30 }
const DEFAULT_PENDING_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// ── Util ────────────────────────────────────────────────────────────────────

function loadEnv(file) {
    if (!existsSync(file)) return
    for (const raw of readFileSync(file, 'utf8').split('\n')) {
        const line = raw.trim()
        if (!line || line.startsWith('#')) continue

        const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
        if (!match) continue

        const [, key, rawValue] = match
        if (process.env[key] !== undefined) continue

        let value = rawValue
        if (
            (value.startsWith('"') && value.endsWith('"')) ||
            (value.startsWith("'") && value.endsWith("'"))
        ) {
            value = value.slice(1, -1)
        }
        process.env[key] = value
    }
}

function fail(message, code = 1) {
    const error = new Error(message)
    error.exitCode = code
    throw error
}

function formatDate(value) {
    if (!value) return '-'
    const date = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(date.getTime())) return '-'

    const formatted = new Intl.DateTimeFormat('sv-SE', {
        timeZone: process.env.OPS_TZ || 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
    }).format(date)

    return `${formatted} ${process.env.OPS_TZ || 'Asia/Jakarta'}`
}

function relativeTime(value) {
    if (!value) return '-'
    const date = value instanceof Date ? value : new Date(value)
    const diff = Date.now() - date.getTime()
    if (Number.isNaN(diff)) return '-'

    const abs = Math.abs(diff)
    const suffix = diff >= 0 ? 'lalu' : 'lagi'
    if (abs < 60_000) return `${Math.round(abs / 1000)} detik ${suffix}`
    if (abs < 3_600_000) return `${Math.round(abs / 60_000)} menit ${suffix}`
    if (abs < DAY_MS) return `${Math.round(abs / 3_600_000)} jam ${suffix}`
    return `${Math.round(abs / DAY_MS)} hari ${suffix}`
}

function pad(value, width, alignRight = false) {
    const text = String(value ?? '')
    return alignRight ? text.padStart(width) : text.padEnd(width)
}

function printTable(rows, columns) {
    if (rows.length === 0) {
        console.log('(kosong)')
        return
    }

    const widths = columns.map((column) =>
        Math.max(column.header.length, ...rows.map((row) => String(row[column.key] ?? '').length)),
    )

    const header = columns.map((column, index) => pad(column.header, widths[index])).join('  ')
    console.log(header)
    console.log(widths.map((width) => '-'.repeat(width)).join('  '))

    for (const row of rows) {
        const line = columns
            .map((column, index) => pad(row[column.key] ?? '-', widths[index], column.right))
            .join('  ')
        console.log(line)
    }
}

function printUser(user) {
    console.log(`Email       : ${user.email}`)
    console.log(`User ID     : ${user.id}`)
    console.log(`Plan        : ${user.plan}${user.active ? '' : ' (TIDAK AKTIF)'}`)
    if (user.plan === 'free') {
        console.log(`Trial s/d   : ${formatDate(user.trial_ends_at)}`)
    } else {
        console.log(`Expired     : ${formatDate(user.plan_expires_at)} (${relativeTime(user.plan_expires_at)})`)
    }
    console.log(`Email verif : ${user.email_verified ? 'ya' : 'belum'}`)
    console.log(`Dibuat      : ${formatDate(user.created_at)}`)
}

// Catatan diagnosis supaya tidak perlu menebak dari kolom mentah.
function diagnoseSubscription(user, transactions) {
    const notes = []
    const latest = transactions[0]

    if (user.plan === 'free') {
        if (!user.active) notes.push('Trial sudah habis; user tidak bisa memakai API sampai upgrade.')
        return notes
    }

    if (!user.active) {
        notes.push(`Plan ${user.plan} sudah expired. Nama plan masih tersimpan, tapi akses tetap ditolak.`)
    }

    if (latest?.status === 'pending') {
        notes.push(
            `Transaksi terakhir masih pending (${relativeTime(latest.created_at)}): ${latest.order_id}. ` +
                'Cek status Midtrans dengan: ops tx <order_id> --midtrans',
        )
        if (user.active) {
            notes.push('Plan aktif saat ini berasal dari transaksi lama, bukan dari pembayaran pending tersebut.')
        }
    }

    return notes
}

// ── DB ──────────────────────────────────────────────────────────────────────

function connectionString() {
    const url = process.env.DATABASE_URL
    if (!url) {
        fail(
            'DATABASE_URL belum di-set. Jalankan di server platform yang punya .env, ' +
                'atau set DATABASE_URL di environment.',
        )
    }
    return url
}

async function withDb(fn) {
    const pool = new pg.Pool({
        connectionString: connectionString(),
        max: 1,
        idleTimeoutMillis: 5_000,
        connectionTimeoutMillis: 10_000,
    })
    // Error koneksi idle tidak perlu menjatuhkan CLI.
    pool.on('error', () => undefined)

    try {
        await pool.query("SET statement_timeout = '15s'")
        return await fn(pool)
    } finally {
        await pool.end().catch(() => undefined)
    }
}

async function withTransaction(fn) {
    return withDb(async (pool) => {
        const client = await pool.connect()
        try {
            await client.query('BEGIN')
            const result = await fn(client)
            await client.query('COMMIT')
            return result
        } catch (error) {
            await client.query('ROLLBACK').catch(() => undefined)
            throw error
        } finally {
            client.release()
        }
    })
}

// ── Query ───────────────────────────────────────────────────────────────────

const USER_COLUMNS = `
    id, email, plan, plan_expires_at, trial_ends_at, email_verified, created_at,
    CASE
        WHEN plan = 'free' THEN trial_ends_at > now()
        ELSE plan_expires_at > now()
    END AS active
`

function escapeLike(text) {
    // ESCAPE '!' supaya email yang mengandung _ atau % tidak jadi wildcard.
    return String(text).replace(/[!%_]/g, '!$&')
}

async function findUser(db, query) {
    if (UUID_RE.test(query)) {
        const byId = await db.query(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1::uuid LIMIT 1`, [query])
        if (byId.rows[0]) return byId.rows[0]
    }

    const exact = await db.query(
        `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = lower($1) LIMIT 1`,
        [query],
    )
    if (exact.rows[0]) return exact.rows[0]

    const candidates = await db.query(
        `SELECT ${USER_COLUMNS} FROM users
         WHERE email ILIKE '%' || $1 || '%' ESCAPE '!'
         ORDER BY email LIMIT 10`,
        [escapeLike(query)],
    )
    return { candidates: candidates.rows }
}

async function userTransactions(db, userId, limit = 10) {
    const { rows } = await db.query(
        `SELECT order_id, plan, amount, status, payment_type,
                midtrans_transaction_id, created_at, updated_at
         FROM transactions
         WHERE user_id = $1::uuid
         ORDER BY created_at DESC
         LIMIT $2`,
        [userId, limit],
    )
    return rows
}

function printTransactions(transactions) {
    printTable(
        transactions.map((row) => ({
            order_id: row.order_id,
            plan: row.plan,
            amount: row.amount,
            status: row.status,
            payment: row.payment_type ?? '-',
            dibuat: formatDate(row.created_at),
            umur: relativeTime(row.created_at),
        })),
        [
            { key: 'order_id', header: 'ORDER ID' },
            { key: 'plan', header: 'PLAN' },
            { key: 'amount', header: 'AMOUNT', right: true },
            { key: 'status', header: 'STATUS' },
            { key: 'payment', header: 'PAYMENT' },
            { key: 'dibuat', header: 'DIBUAT' },
            { key: 'umur', header: 'UMUR' },
        ],
    )
}

// ── Perintah ────────────────────────────────────────────────────────────────

async function cmdUser(args) {
    const query = args.positionals[0]
    if (!query) fail('Pemakaian: ops user <email>')

    await withDb(async (db) => {
        const result = await findUser(db, query)

        if (result.candidates) {
            if (result.candidates.length === 0) {
                console.log(`User dengan email mengandung "${query}" tidak ditemukan.`)
                return
            }
            console.log(`Tidak ada exact match. Kandidat (${result.candidates.length}):`)
            printTable(
                result.candidates.map((user) => ({
                    email: user.email,
                    plan: user.plan,
                    aktif: user.active ? 'ya' : 'tidak',
                    expired: formatDate(user.plan_expires_at || user.trial_ends_at),
                })),
                [
                    { key: 'email', header: 'EMAIL' },
                    { key: 'plan', header: 'PLAN' },
                    { key: 'aktif', header: 'AKTIF' },
                    { key: 'expired', header: 'EXPIRED / TRIAL' },
                ],
            )
            return
        }

        const user = result
        const transactions = await userTransactions(db, user.id)

        if (args.json) {
            console.log(JSON.stringify({ user, transactions }, null, 2))
            return
        }

        console.log('')
        printUser(user)
        console.log('')

        const notes = diagnoseSubscription(user, transactions)
        if (notes.length > 0) {
            console.log('Catatan:')
            for (const note of notes) console.log(`  ⚠ ${note}`)
            console.log('')
        }

        console.log(`Transaksi terakhir (${transactions.length}):`)
        printTransactions(transactions)
    })
}

async function midtransStatus(orderId) {
    const key = process.env.MIDTRANS_SERVER_KEY
    if (!key) return { error: 'MIDTRANS_SERVER_KEY tidak di-set di .env' }

    const base =
        process.env.MIDTRANS_ENV === 'production'
            ? 'https://api.midtrans.com'
            : 'https://api.sandbox.midtrans.com'
    const auth = Buffer.from(`${key}:`).toString('base64')

    const response = await fetch(`${base}/v2/${encodeURIComponent(orderId)}/status`, {
        headers: { Accept: 'application/json', Authorization: `Basic ${auth}` },
        signal: AbortSignal.timeout(15_000),
    })

    const body = await response.json().catch(() => ({}))
    if (!response.ok) {
        return { error: `Midtrans HTTP ${response.status}`, body }
    }
    return { base, body }
}

async function cmdTx(args) {
    const orderId = args.positionals[0]
    if (!orderId) fail('Pemakaian: ops tx <order_id> [--midtrans]')

    await withDb(async (db) => {
        const { rows } = await db.query(
            `SELECT t.order_id, t.plan, t.amount, t.status, t.payment_type,
                    t.midtrans_transaction_id, t.created_at, t.updated_at,
                    t.user_id, u.email, u.plan AS user_plan, u.plan_expires_at,
                    u.trial_ends_at,
                    CASE
                        WHEN u.plan = 'free' THEN u.trial_ends_at > now()
                        ELSE u.plan_expires_at > now()
                    END AS user_active
             FROM transactions t
             JOIN users u ON u.id = t.user_id
             WHERE t.order_id = $1`,
            [orderId],
        )

        const transaction = rows[0]
        if (!transaction) fail(`Transaksi "${orderId}" tidak ditemukan.`)

        let midtrans = null
        if (args.midtrans) {
            midtrans = await midtransStatus(orderId)
        }

        if (args.json) {
            console.log(JSON.stringify({ transaction, midtrans }, null, 2))
            return
        }

        console.log('')
        console.log(`Order ID    : ${transaction.order_id}`)
        console.log(`User        : ${transaction.email} (${transaction.user_id})`)
        console.log(`Plan        : ${transaction.user_plan}${transaction.user_active ? '' : ' (TIDAK AKTIF)'}`)
        console.log(`Expired     : ${formatDate(transaction.plan_expires_at || transaction.trial_ends_at)}`)
        console.log('')
        console.log(`Plan bayar  : ${transaction.plan}`)
        console.log(`Nominal     : ${transaction.amount}`)
        console.log(`Status DB   : ${transaction.status}`)
        console.log(`Payment     : ${transaction.payment_type ?? '-'}`)
        console.log(`Midtrans ID : ${transaction.midtrans_transaction_id ?? '-'}`)
        console.log(`Dibuat      : ${formatDate(transaction.created_at)} (${relativeTime(transaction.created_at)})`)
        console.log(`Diubah      : ${formatDate(transaction.updated_at)} (${relativeTime(transaction.updated_at)})`)

        if (args.midtrans) {
            console.log('')
            if (midtrans?.error) {
                console.log(`Midtrans    : GAGAL — ${midtrans.error}`)
                if (midtrans.body) console.log(JSON.stringify(midtrans.body).slice(0, 300))
            } else {
                const body = midtrans.body
                console.log(`Midtrans    : ${body.transaction_status ?? '-'} (${midtrans.base})`)
                console.log(`Nominal     : ${body.gross_amount ?? '-'}`)
                console.log(`Fraud       : ${body.fraud_status ?? '-'}`)
                console.log(`Settlement  : ${body.settlement_time ?? '-'}`)
                if (body.transaction_status === 'settlement' && transaction.status === 'pending') {
                    console.log('')
                    console.log('⚠ Midtrans sudah settlement tapi DB masih pending.')
                    console.log('  Coba Resend notification dari dashboard Midtrans dulu.')
                    console.log(`  Kalau tetap gagal: ops activate ${orderId} --dry-run`)
                }
            }
        }
    })
}

function parseDays(args) {
    const raw = args.days
    if (raw === undefined) return DEFAULT_PENDING_DAYS
    const value = Number(raw)
    if (!Number.isFinite(value) || value <= 0) fail('--days harus angka > 0')
    return value
}

async function cmdPending(args) {
    const days = args.all ? null : parseDays(args)

    await withDb(async (db) => {
        const params = []
        let where = "t.status = 'pending'"
        if (days !== null) {
            params.push(days)
            where += ` AND t.created_at > now() - ($1::int * interval '1 day')`
        }

        const { rows } = await db.query(
            `SELECT t.order_id, u.email, t.plan, t.amount, t.created_at
             FROM transactions t
             JOIN users u ON u.id = t.user_id
             WHERE ${where}
             ORDER BY t.created_at ASC
             LIMIT 200`,
            params,
        )

        if (args.json) {
            console.log(JSON.stringify(rows, null, 2))
            return
        }

        console.log(`Transaksi pending${days === null ? ' (semua)' : ` ${days} hari terakhir`}: ${rows.length}`)
        printTable(
            rows.map((row) => ({
                order_id: row.order_id,
                email: row.email,
                plan: row.plan,
                amount: row.amount,
                dibuat: formatDate(row.created_at),
                umur: relativeTime(row.created_at),
            })),
            [
                { key: 'order_id', header: 'ORDER ID' },
                { key: 'email', header: 'EMAIL' },
                { key: 'plan', header: 'PLAN' },
                { key: 'amount', header: 'AMOUNT', right: true },
                { key: 'dibuat', header: 'DIBUAT' },
                { key: 'umur', header: 'UMUR' },
            ],
        )
        console.log('')
        console.log('Cek satu transaksi: ops tx <order_id> --midtrans')
    })
}

function computeExtension(plan, currentExpiry, now, days) {
    const knownDays = PLAN_DURATION_DAYS[plan]
    if (days === undefined && !knownDays) {
        fail(`Durasi untuk plan "${plan}" tidak dikenal.`)
    }

    const durationDays = days === undefined ? knownDays : Number(days)
    if (!Number.isFinite(durationDays) || durationDays <= 0) {
        fail(`Durasi untuk plan "${plan}" tidak valid.`)
    }

    const current = currentExpiry instanceof Date ? currentExpiry : currentExpiry ? new Date(currentExpiry) : null
    const base =
        current && !Number.isNaN(current.getTime()) && current.getTime() > now.getTime()
            ? current
            : now

    return {
        durationDays,
        base,
        expiresAt: new Date(base.getTime() + durationDays * DAY_MS),
    }
}

function writeAudit(entry) {
    const record = {
        at: new Date().toISOString(),
        actor: process.env.SUDO_USER || process.env.USER || 'unknown',
        host: hostname(),
        ...entry,
    }
    try {
        appendFileSync(AUDIT_PATH, `${JSON.stringify(record)}\n`, { mode: 0o600 })
    } catch {
        // Audit lokal best-effort; jangan gagalkan aksi yang sudah commit.
    }
}

async function cmdActivate(args) {
    const orderId = args.positionals[0]
    if (!orderId) fail('Pemakaian: ops activate <order_id> [--days N] [--dry-run] [--yes]')

    await withTransaction(async (db) => {
        const { rows } = await db.query(
            `SELECT t.order_id, t.plan, t.amount, t.status, t.payment_type, t.user_id,
                    u.email, u.plan AS user_plan, u.plan_expires_at
             FROM transactions t
             JOIN users u ON u.id = t.user_id
             WHERE t.order_id = $1
             FOR UPDATE OF t, u`,
            [orderId],
        )

        const transaction = rows[0]
        if (!transaction) fail(`Transaksi "${orderId}" tidak ditemukan.`)

        if (transaction.status === 'success') {
            console.log(`Transaksi ${orderId} sudah success. Plan: ${transaction.user_plan}, expired ${formatDate(transaction.plan_expires_at)}.`)
            console.log('Tidak ada perubahan. Kalau perlu menambah hari, perpanjang manual dengan hati-hati.')
            return
        }

        if (transaction.status !== 'pending') {
            fail(
                `Transaksi berstatus "${transaction.status}", bukan pending. ` +
                    'Verifikasi dulu di Midtrans; aktivasi otomatis hanya untuk pending.',
            )
        }

        const now = new Date()
        const extension = computeExtension(
            transaction.plan,
            transaction.plan_expires_at,
            now,
            args.days,
        )

        console.log('')
        console.log(`Order ID    : ${orderId}`)
        console.log(`User        : ${transaction.email}`)
        console.log(`Plan        : ${transaction.plan} (+${extension.durationDays} hari)`)
        console.log(`Status      : ${transaction.status} -> success`)
        console.log(`Expired     : ${formatDate(transaction.plan_expires_at)} -> ${formatDate(extension.expiresAt)}`)
        console.log('')

        if (args.dryRun) {
            console.log('DRY RUN: tidak ada perubahan yang disimpan.')
            return
        }

        if (!args.yes) {
            fail('Tambahkan --yes untuk benar-benar menyimpan, atau --dry-run untuk pratinjau.', 2)
        }

        await db.query(
            `UPDATE transactions
             SET status = 'success', updated_at = now()
             WHERE order_id = $1`,
            [orderId],
        )

        await db.query(
            `UPDATE users
             SET plan = $2, plan_expires_at = $3, updated_at = now()
             WHERE id = $1::uuid`,
            [transaction.user_id, transaction.plan, extension.expiresAt],
        )

        writeAudit({
            action: 'activate_plan',
            order_id: orderId,
            user_id: transaction.user_id,
            email: transaction.email,
            plan: transaction.plan,
            days: extension.durationDays,
            before_expires_at: transaction.plan_expires_at,
            after_expires_at: extension.expiresAt,
        })

        console.log('✔ Transaksi ditandai success dan plan diperpanjang.')
        console.log(`Audit lokal: ${AUDIT_PATH}`)
    })
}

async function cmdBot(args) {
    const sessionId = args.positionals[0]
    if (!sessionId) fail('Pemakaian: ops bot <session_id>')
    if (!UUID_RE.test(sessionId)) fail('session_id harus berupa UUID.')

    await withDb(async (db) => {
        const { rows } = await db.query(
            `SELECT s.id, s.user_id, u.email, u.plan, s.label, s.phone_number,
                    s.status, s.connected_at, s.created_at, s.updated_at
             FROM sessions s
             JOIN users u ON u.id = s.user_id
             WHERE s.id = $1::uuid`,
            [sessionId],
        )

        const session = rows[0]
        if (!session) fail(`Session "${sessionId}" tidak ditemukan.`)

        const count = await db.query('SELECT count(*)::int AS total FROM sessions WHERE user_id = $1::uuid', [
            session.user_id,
        ])

        if (args.json) {
            console.log(JSON.stringify({ session, total_sessions: count.rows[0].total }, null, 2))
            return
        }

        console.log('')
        console.log(`Session ID  : ${session.id}`)
        console.log(`User        : ${session.email} (${session.user_id})`)
        console.log(`Plan        : ${session.plan}`)
        console.log(`Label       : ${session.label ?? '-'}`)
        console.log(`Nomor       : ${session.phone_number ?? '-'}`)
        console.log(`Status DB   : ${session.status}`)
        console.log(`Connected   : ${formatDate(session.connected_at)}`)
        console.log(`Dibuat      : ${formatDate(session.created_at)}`)
        console.log(`Diubah      : ${formatDate(session.updated_at)}`)
        console.log(`Total sesi  : ${count.rows[0].total}`)
        console.log('')
        console.log(`Kalau bot jalan di mesin ini: pm2 describe rexify-${session.id}`)
    })
}

// ── Parser & help ───────────────────────────────────────────────────────────

const COMMANDS = {
    user: cmdUser,
    tx: cmdTx,
    pending: cmdPending,
    activate: cmdActivate,
    bot: cmdBot,
}

const HELP = `Rexify ops CLI — cek user, transaksi, dan session bot.

Pemakaian:
  node scripts/ops.mjs <command> [argumen] [opsi]

Perintah:
  user <email>                 Cari user + plan + transaksi terakhir.
  tx <order_id> [--midtrans]   Detail transaksi; --midtrans cek status asli.
  pending [--days N|--all]     Transaksi pending (default 7 hari terakhir).
  bot <session_id>             Detail session bot dan pemiliknya.
  activate <order_id>          Tandai lunas + perpanjang plan (KLIEN MENULIS DB).
      --dry-run                Tampilkan rencana tanpa menyimpan.
      --yes                    Wajib untuk menyimpan.
      --days N                 Override durasi (default sesuai plan).

Opsi global:
  --json                       Output JSON (untuk scripting).
  -h, --help                   Bantuan ini.

Contoh:
  node scripts/ops.mjs user budi@example.com
  node scripts/ops.mjs tx rexify-1234 --midtrans
  node scripts/ops.mjs activate rexify-1234 --dry-run
  node scripts/ops.mjs activate rexify-1234 --yes

Catatan: DATABASE_URL dibaca dari environment atau platform/.env.
Aksi activate dicatat ke platform/.ops-audit.log (mode 600).`

export function parseArgs(argv) {
    const args = {
        positionals: [],
        json: false,
        midtrans: false,
        dryRun: false,
        yes: false,
        all: false,
        days: undefined,
        help: false,
    }

    for (let i = 0; i < argv.length; i += 1) {
        const token = argv[i]
        if (token === '--json') args.json = true
        else if (token === '--midtrans') args.midtrans = true
        else if (token === '--dry-run') args.dryRun = true
        else if (token === '--yes' || token === '-y') args.yes = true
        else if (token === '--all') args.all = true
        else if (token === '--help' || token === '-h') args.help = true
        else if (token === '--days') {
            i += 1
            if (argv[i] === undefined) fail('--days butuh nilai, mis. --days 30')
            args.days = argv[i]
        } else if (token.startsWith('--days=')) {
            args.days = token.slice('--days='.length)
        } else if (token.startsWith('-')) {
            fail(`Opsi tidak dikenal: ${token}`)
        } else {
            args.positionals.push(token)
        }
    }

    return args
}

export { computeExtension }

async function main() {
    loadEnv(ENV_PATH)

    const args = parseArgs(process.argv.slice(2))
    const commandName = args.positionals.shift()

    if (!commandName || commandName === 'help' || args.help) {
        console.log(HELP)
        return
    }

    const command = COMMANDS[commandName]
    if (!command) fail(`Perintah tidak dikenal: ${commandName}. Lihat --help.`)

    await command(args)
}

const isDirectRun =
    process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))

if (isDirectRun) {
    main().catch((error) => {
        console.error(`✖ ${error.message}`)
        if (process.env.OPS_DEBUG === '1' && error.stack) console.error(error.stack)
        process.exitCode = error.exitCode ?? 1
    })
}