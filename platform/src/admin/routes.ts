import type { FastifyInstance, FastifyRequest } from 'fastify';
import { pool } from '../db';
import { authMiddleware } from '../auth/middleware';
import { applyPaymentSuccessFromMidtrans, fetchMidtransStatus } from '../billing/sync';
import { getSessionRuntime, removeSessionCredentials, stopSession } from '../session/pm2-manager';
import { clearConnectedPhone, syncStatus } from '../session/store';
import type { BillingPlan } from '../billing/plans';
import { isBillingPlan } from '../billing/plans';

// Dashboard admin: ringkasan platform, daftar user, dan daftar transaksi.
// Akses dijaga kolom users.is_admin (lihat migrations/014_admin.sql), bukan plan.

async function requireAdmin(request: FastifyRequest): Promise<boolean> {
  const { rows } = await pool.query<{ is_admin: boolean }>(
    'SELECT is_admin FROM users WHERE id = $1::uuid',
    [request.user.id],
  );
  return rows[0]?.is_admin === true;
}

export default async function adminRoutes(app: FastifyInstance): Promise<void> {
  // Semua endpoint di sini wajib login, lalu wajib admin.
  await app.register(async (instance) => {
    instance.addHook('onRequest', authMiddleware);
    instance.addHook('preHandler', async (request, reply) => {
      if (!(await requireAdmin(request))) {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Hanya admin yang bisa mengakses' });
      }
    });

    // ── Ringkasan ──
    instance.get('/api/admin/summary', async () => {
      const [users, sessions, revenue, plans] = await Promise.all([
        pool.query<{ total: number; baru_7h: number }>(
          `SELECT count(*)::int AS total,
                  count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS baru_7h,
                  count(*) FILTER (WHERE is_active = false)::int AS nonaktif
             FROM users`,
        ),
        // Status DB hanya disegarkan saat panel user dibuka (reconcileStatus),
        // jadi kolom status bisa basi. Angka "aktif" diambil dari PM2 langsung
        // supaya dashboard admin menampilkan kondisi nyata.
        pool.query<{ total: number }>('SELECT count(*)::int AS total FROM sessions'),
        pool.query<{ total: number; bulan_ini: number; jumlah: number }>(
          `SELECT COALESCE(sum(amount), 0)::int AS total,
                  COALESCE(sum(amount) FILTER (WHERE created_at >= date_trunc('month', now())), 0)::int AS bulan_ini,
                  count(*)::int AS jumlah
             FROM transactions WHERE status = 'success'`,
        ),
        pool.query<{ plan: string; n: number }>(
          'SELECT plan, count(*)::int AS n FROM users GROUP BY plan ORDER BY n DESC',
        ),
      ]);

      let aktif = 0;
      try {
        const { execSync } = await import('node:child_process');
        const list = JSON.parse(execSync('pm2 jlist', { maxBuffer: 16 * 1024 * 1024 }).toString());
        aktif = (list as Array<{ name: string; pm2_env: { status: string } }>).filter(
          (p) => /^rexify-[0-9a-f-]{36}$/.test(p.name) && p.pm2_env.status === 'online',
        ).length;
      } catch {
        // pm2 tidak tersedia (mode Bot Runner terpisah): pakai angka DB apa adanya.
        const fallback = await pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM sessions WHERE status = 'active'",
        );
        aktif = fallback.rows[0]?.n ?? 0;
      }

      return {
        users: users.rows[0],
        sessions: { total: sessions.rows[0]?.total ?? 0, aktif },
        revenue: revenue.rows[0],
        plans: plans.rows,
      };
    });

    // ── Daftar user ──
    instance.get('/api/admin/users', async (request) => {
      const { q } = (request.query ?? {}) as { q?: string };
      const search = String(q ?? '').trim();

      const { rows } = await pool.query(
        `SELECT u.id, u.email, u.plan, u.plan_expires_at, u.created_at, u.is_admin,
                COALESCE(u.is_active, true) AS is_active,
                (SELECT count(*)::int FROM sessions s
                  WHERE s.user_id = u.id
                    AND s.status IN ('connecting', 'qr_pending', 'active')) AS sessions_running,
                (SELECT count(*)::int FROM sessions s WHERE s.user_id = u.id) AS sessions
           FROM users u
          WHERE ($1 = '' OR u.email ILIKE '%' || $1 || '%')
          ORDER BY u.created_at DESC
          LIMIT 200`,
        [search],
      );

      return { users: rows };
    });

    // ── Daftar transaksi ──
    instance.get('/api/admin/transactions', async (request) => {
      const { status, q } = (request.query ?? {}) as { status?: string; q?: string };
      const filter = String(status ?? '').trim();
      const search = String(q ?? '').trim();

      const { rows } = await pool.query(
        `SELECT t.order_id, t.plan, t.amount, t.status, t.payment_type,
                t.midtrans_transaction_id, t.created_at, t.updated_at,
                u.email, u.id AS user_id
           FROM transactions t
           JOIN users u ON u.id = t.user_id
          WHERE ($1 = '' OR t.status = $1)
            AND ($2 = '' OR u.email ILIKE '%' || $2 || '%' OR t.order_id ILIKE '%' || $2 || '%')
          ORDER BY t.created_at DESC
          LIMIT 200`,
        [filter, search],
      );

      return { transactions: rows };
    });

    // ── Ubah plan user manual ──
    // Dipakai untuk kompensasi (pembayaran bermasalah), perpanjangan bonus, atau
    // menurunkan plan. Tidak membuat baris transaksi palsu: riwayat pembayaran
    // tetap mencerminkan apa yang benar-benar dibayar user.
    instance.post('/api/admin/users/:userId/plan', async (request, reply) => {
      const { userId } = request.params as { userId: string };
      const body = (request.body ?? {}) as {
        plan?: string;
        duration_days?: number;
        expires_at?: string | null;
      };

      const plan = String(body.plan ?? '').trim();
      const allowed = ['free', 'pro', 'enterprise'];
      if (!allowed.includes(plan)) {
        return reply.code(400).send({ error: 'INVALID_PLAN', message: 'Plan tidak valid' });
      }

      const target = await pool.query<{ id: string; email: string }>(
        'SELECT id, email FROM users WHERE id = $1::uuid',
        [userId],
      );
      if (!target.rows[0]) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'User tidak ditemukan' });
      }

      // Plan gratis tidak punya masa aktif.
      let expiresAt: Date | null = null;

      if (plan !== 'free') {
        if (body.expires_at) {
          const parsed = new Date(body.expires_at);
          if (Number.isNaN(parsed.getTime())) {
            return reply.code(400).send({ error: 'INVALID_DATE', message: 'Tanggal tidak valid' });
          }
          expiresAt = parsed;
        } else {
          const days = Number(body.duration_days ?? 30);
          if (!Number.isFinite(days) || days <= 0 || days > 3650) {
            return reply.code(400).send({ error: 'INVALID_DURATION', message: 'Durasi harus 1-3650 hari' });
          }
          const now = new Date();
          const current = await pool.query<{ plan_expires_at: Date | null }>(
            'SELECT plan_expires_at FROM users WHERE id = $1::uuid',
            [userId],
          );
          const existing = current.rows[0]?.plan_expires_at;
          const base = existing && new Date(existing).getTime() > now.getTime() ? new Date(existing) : now;
          expiresAt = new Date(base.getTime() + days * 86_400_000);
        }
      }

      await pool.query(
        'UPDATE users SET plan = $2, plan_expires_at = $3, updated_at = now() WHERE id = $1::uuid',
        [userId, plan, expiresAt],
      );

      return {
        ok: true,
        email: target.rows[0].email,
        plan,
        plan_expires_at: expiresAt ? expiresAt.toISOString() : null,
      };
    });

    // ── Sinkron massal transaksi pending ──
    // Menanyakan ulang setiap transaksi pending ke Midtrans lalu menerapkan yang
    // ternyata sudah lunas. Jaring pengaman kalau webhook terlewat.
    instance.post('/api/admin/transactions/sync-pending', async (request) => {
      const { rows } = await pool.query<{ order_id: string; plan: string; amount: number }>(
        `SELECT order_id, plan, amount FROM transactions
          WHERE status = 'pending'
          ORDER BY created_at DESC
          LIMIT 100`,
      );

      const hasil = { checked: rows.length, applied: 0, skipped: 0, failed: 0, detail: [] as Array<{ order_id: string; status: string; applied: boolean }> };

      for (const tx of rows) {
        try {
          const midtrans = await fetchMidtransStatus(tx.order_id);
          const status = String(midtrans.transaction_status ?? '');
          const fraud = String(midtrans.fraud_status ?? '');
          const lunas = status === 'settlement' || (status === 'capture' && (fraud === '' || fraud === 'accept'));

          if (lunas && isBillingPlan(tx.plan as BillingPlan)) {
            const applied = await applyPaymentSuccessFromMidtrans(
              tx.order_id,
              tx.plan as BillingPlan,
              String(midtrans.transaction_id ?? '') || null,
              String(midtrans.payment_type ?? '') || null,
            );
            if (applied) hasil.applied += 1;
            else hasil.skipped += 1;
            hasil.detail.push({ order_id: tx.order_id, status, applied });
          } else {
            hasil.skipped += 1;
            hasil.detail.push({ order_id: tx.order_id, status: status || 'unknown', applied: false });
          }
        } catch (err) {
          hasil.failed += 1;
          request.log.warn({ order_id: tx.order_id, err }, '[admin] gagal sinkron transaksi');
          hasil.detail.push({ order_id: tx.order_id, status: 'error', applied: false });
        }
      }

      return hasil;
    });

    // ── Nonaktifkan / aktifkan akun ──
    // Menonaktifkan akun menutup akses login (token_version dinaikkan sehingga semua
    // JWT lama langsung tidak berlaku) dan menghentikan semua bot milik user.
    // Data tidak dihapus: transaksi, sesi, dan config tetap utuh supaya bisa
    // diaktifkan kembali tanpa kehilangan riwayat.
    instance.post('/api/admin/users/:userId/status', async (request, reply) => {
      const { userId } = request.params as { userId: string };
      const body = (request.body ?? {}) as { active?: boolean };

      if (typeof body.active !== 'boolean') {
        return reply.code(400).send({ error: 'INVALID_BODY', message: 'Field active wajib boolean' });
      }

      const target = await pool.query<{ id: string; email: string }>(
        'SELECT id, email FROM users WHERE id = $1::uuid',
        [userId],
      );
      if (!target.rows[0]) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'User tidak ditemukan' });
      }

      if (body.active) {
        // Aktifkan: cukup tandai aktif. Token lama tetap tidak berlaku karena
        // token_version sudah naik; user login ulang.
        await pool.query('UPDATE users SET is_active = true, updated_at = now() WHERE id = $1::uuid', [userId]);
        return { ok: true, email: target.rows[0].email, active: true, bots_stopped: 0 };
      }

      // Nonaktifkan: cabut semua token + hentikan bot.
      await pool.query(
        'UPDATE users SET is_active = false, token_version = token_version + 1, updated_at = now() WHERE id = $1::uuid',
        [userId],
      );

      const { rows: sessions } = await pool.query<{ id: string; status: string }>(
        'SELECT id, status FROM sessions WHERE user_id = $1::uuid',
        [userId],
      );

      let stopped = 0;
      for (const s of sessions) {
        try {
          if (['active', 'connecting', 'qr_pending'].includes(s.status)) {
            await stopSession(s.id);
            stopped += 1;
          }
        } catch (err) {
          request.log.warn({ sessionId: s.id, err }, '[admin] gagal menghentikan bot saat nonaktif');
        }
      }

      return { ok: true, email: target.rows[0].email, active: false, bots_stopped: stopped };
    });

    // ── Reset credential bot milik user ──
    // Memaksa bot pairing ulang (mis. sesi rusak / perangkat tertaut dicabut).
    // Bot dihentikan dulu: file auth SQLite tidak boleh dihapus saat masih dibuka.
    instance.post('/api/admin/sessions/:sessionId/reset-credentials', async (request, reply) => {
      const { sessionId } = request.params as { sessionId: string };

      const { rows } = await pool.query<{ id: string; status: string; email: string }>(
        `SELECT s.id, s.status, u.email
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.id = $1::uuid`,
        [sessionId],
      );
      const session = rows[0];
      if (!session) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Bot tidak ditemukan' });
      }

      try {
        // Sama seperti hapus credential di sisi user: status DB bisa 'disconnected'
        // padahal proses bot masih hidup (mis. sedang pairing). Hentikan berdasarkan
        // kondisi proses sebenarnya, bukan label status.
        const runtime = await getSessionRuntime(sessionId);
        if (runtime.status || ['active', 'connecting', 'qr_pending'].includes(session.status)) {
          await stopSession(sessionId);
        }
        await removeSessionCredentials(sessionId);
        await clearConnectedPhone(sessionId);
        await syncStatus(sessionId, 'disconnected');
      } catch (err) {
        request.log.error(err, '[admin] gagal reset credential');
        return reply.code(500).send({ error: 'RESET_FAILED', message: 'Gagal mereset credential bot' });
      }

      return { ok: true, email: session.email, session_id: sessionId };
    });

    // ── Daftar bot milik satu user (untuk reset credential) ──
    instance.get('/api/admin/users/:userId/sessions', async (request) => {
      const { userId } = request.params as { userId: string };
      const { rows } = await pool.query(
        `SELECT id, label, status, phone_number, created_at
           FROM sessions
          WHERE user_id = $1::uuid
          ORDER BY created_at DESC`,
        [userId],
      );
      return { sessions: rows };
    });

    // ── Sinkron satu transaksi dari Midtrans ──
    // Memakai jalur yang sama dengan webhook, jadi hasilnya identik dengan
    // notifikasi Midtrans yang masuk normal. Berguna kalau webhook terlewat.
    instance.post('/api/admin/transactions/:orderId/sync', async (request, reply) => {
      const { orderId } = request.params as { orderId: string };

      const { rows } = await pool.query<{ plan: string; status: string; amount: number }>(
        'SELECT plan, status, amount FROM transactions WHERE order_id = $1',
        [orderId],
      );
      const tx = rows[0];

      if (!tx) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Transaksi tidak ditemukan' });
      }

      let midtrans;
      try {
        midtrans = await fetchMidtransStatus(orderId);
      } catch (err) {
        request.log.error(err);
        return reply.code(502).send({
          error: 'MIDTRANS_UNREACHABLE',
          message: 'Gagal mengambil status dari Midtrans',
        });
      }

      const transactionStatus = String(midtrans.transaction_status ?? '');

      // Sudah lunas di Midtrans tapi DB masih pending: terapkan sekarang.
      if (isBillingPlan(tx.plan as BillingPlan) && ['settlement', 'capture'].includes(transactionStatus)) {
        const fraud = String(midtrans.fraud_status ?? '');
        if (transactionStatus === 'settlement' || fraud === '' || fraud === 'accept') {
          const applied = await applyPaymentSuccessFromMidtrans(
            orderId,
            tx.plan as BillingPlan,
            String(midtrans.transaction_id ?? '') || null,
            String(midtrans.payment_type ?? '') || null,
          );
          return { ok: true, midtrans_status: transactionStatus, applied };
        }
      }

      return { ok: true, midtrans_status: transactionStatus, applied: false };
    });
  });
}
