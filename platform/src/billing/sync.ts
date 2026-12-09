import { pool } from '../db';
import { BILLING_PLANS, type BillingPlan } from './plans';

// Jalur pembayaran sukses dipakai dua tempat: webhook Midtrans dan tombol
// "sinkron" di dashboard admin. Logikanya sengaja ditaruh di satu modul supaya
// keduanya tidak bisa berbeda perilaku (mis. perpanjangan plan dobel).

interface TransactionRow {
  id: string;
  user_id: string;
  plan: string;
  status: string;
}

interface UserPlanRow {
  plan: string;
  plan_expires_at: Date | null;
}

/**
 * Terapkan pembayaran sukses: transaksi jadi `success` dan plan user diperpanjang,
 * dalam satu transaksi DB. Aman dipanggil berkali-kali (idempotent): transaksi yang
 * sudah sukses dilewati tanpa memperpanjang plan lagi.
 *
 * @returns true kalau perubahan benar-benar diterapkan.
 */
export async function applyPaymentSuccessFromMidtrans(
  orderId: string,
  plan: BillingPlan,
  midtransTransactionId: string | null,
  paymentType: string | null,
): Promise<boolean> {
  const durationDays = BILLING_PLANS[plan].duration_days;
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    const txResult = await client.query<TransactionRow>(
      `SELECT id, user_id, plan, status
         FROM transactions WHERE order_id = $1 FOR UPDATE`,
      [orderId],
    );
    const tx = txResult.rows[0];

    // Webhook bisa datang dua kali (settlement + capture); perpanjangan hanya sekali.
    if (!tx || tx.status === 'success') {
      await client.query('ROLLBACK');
      return false;
    }

    await client.query(
      `UPDATE transactions
          SET status = 'success',
              midtrans_transaction_id = COALESCE($2, midtrans_transaction_id),
              payment_type = COALESCE($3, payment_type),
              updated_at = now()
        WHERE order_id = $1`,
      [orderId, midtransTransactionId, paymentType],
    );

    const userResult = await client.query<UserPlanRow>(
      'SELECT plan, plan_expires_at FROM users WHERE id = $1::uuid FOR UPDATE',
      [tx.user_id],
    );
    const user = userResult.rows[0];

    if (user) {
      // Extend: lanjut dari tanggal expired lama kalau masih aktif, kalau sudah lewat mulai sekarang.
      const now = new Date();
      const current =
        user.plan_expires_at && new Date(user.plan_expires_at).getTime() > now.getTime()
          ? new Date(user.plan_expires_at)
          : now;
      const expiresAt = new Date(current.getTime() + durationDays * 86_400_000);

      await client.query(
        `UPDATE users
            SET plan = $2, plan_expires_at = $3, updated_at = now()
          WHERE id = $1::uuid`,
        [tx.user_id, plan, expiresAt],
      );
    }

    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface MidtransStatus {
  transaction_status?: string;
  fraud_status?: string;
  transaction_id?: string;
  payment_type?: string;
  gross_amount?: string;
  status_code?: string;
  [key: string]: unknown;
}

/**
 * Ambil status transaksi langsung dari Midtrans.
 * Dipakai dashboard admin untuk kasus webhook tidak sampai ke server.
 */
export async function fetchMidtransStatus(orderId: string): Promise<MidtransStatus> {
  const serverKey = process.env.MIDTRANS_SERVER_KEY;
  if (!serverKey) throw new Error('MIDTRANS_SERVER_KEY belum diisi');

  const isProduction = String(process.env.MIDTRANS_ENV || '').toLowerCase() === 'production';
  const base = isProduction
    ? 'https://api.midtrans.com'
    : 'https://api.sandbox.midtrans.com';

  const res = await fetch(`${base}/v2/${encodeURIComponent(orderId)}/status`, {
    headers: { Authorization: `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}` },
  });

  if (!res.ok) {
    throw new Error(`Midtrans ${res.status}`);
  }

  return (await res.json()) as MidtransStatus;
}
