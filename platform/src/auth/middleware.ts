import type { FastifyReply, FastifyRequest } from 'fastify';
import { isAccessActive } from '../config/plans';
import { pool } from '../db';
import { isUuid } from '../session/store';
import type { AuthUser, JWTPayload, UserRow } from '../types/auth';

// Endpoint auth (send-otp/verify-email/reset-password) dan /api/me tetap terbuka supaya
// frontend bisa menampilkan halaman verifikasi tanpa data user hilang.
// Allowlist eksplisit: prefix '/api/auth/' juga mencakup /api/auth/password yang terproteksi.
const UNVERIFIED_ALLOWED = new Set([
  '/api/auth/send-otp',
  '/api/auth/verify-email',
  '/api/auth/reset-password',
  '/api/auth/google/callback',
  '/api/me',
]);

// User dibaca ulang dari DB tiap request supaya perubahan plan langsung berlaku.
// Fungsi inti: validasi JWT + ambil user. Return null kalau sudah membalas error.
async function authenticate(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<AuthUser | null> {
  let payload: JWTPayload;

  try {
    payload = await request.jwtVerify<JWTPayload>();
  } catch {
    await reply.code(401).send({
      error: 'UNAUTHORIZED',
      message: 'Sesi kamu tidak valid atau sudah kedaluwarsa. Masuk lagi',
    });
    return null;
  }

  if (!isUuid(payload.userId)) {
    await reply.code(401).send({
      error: 'UNAUTHORIZED',
      message: 'Sesi kamu tidak valid atau sudah kedaluwarsa. Masuk lagi',
    });
    return null;
  }

  const { rows } = await pool.query<UserRow & { google_id: string | null }>(
    `SELECT id, email, password_hash, google_id, plan, trial_ends_at, plan_expires_at, email_verified, token_version, created_at, updated_at, is_active, is_admin
     FROM users WHERE id = $1::uuid`,
    [payload.userId],
  );
  const user = rows[0];

  if (!user) {
    await reply.code(401).send({
      error: 'UNAUTHORIZED',
      message: 'Akun tidak ditemukan',
    });
    return null;
  }

  // Akun dinonaktifkan admin: token lama sudah dicabut lewat token_version, tapi
  // token yang diterbitkan setelah itu (mis. lewat login) tetap harus ditolak.
  if (user.is_active === false) {
    await reply.code(403).send({
      error: 'ACCOUNT_DISABLED',
      message: 'Akun dinonaktifkan. Hubungi admin jika menurutmu ini sebuah kesalahan.',
    });
    return null;
  }

  // Token yang diterbitkan sebelum ganti/reset password langsung ditolak.
  if ((payload.ver ?? 0) !== user.token_version) {
    await reply.code(401).send({
      error: 'UNAUTHORIZED',
      message: 'Sesi kamu sudah berakhir. Masuk lagi untuk melanjutkan',
    });
    return null;
  }

  const authUser: AuthUser = {
    id: user.id,
    email: user.email,
    plan: user.plan,
    trial_ends_at: user.trial_ends_at,
    plan_expires_at: user.plan_expires_at,
    email_verified: user.email_verified,
    has_password: user.password_hash !== null,
    has_google: user.google_id !== null,
    is_admin: user.is_admin === true,
  };

  const allowedWhileUnverified = UNVERIFIED_ALLOWED.has(request.url.split('?')[0]);

  if (!authUser.email_verified && !allowedWhileUnverified) {
    await reply.code(403).send({
      error: 'EMAIL_NOT_VERIFIED',
      message: 'Verifikasi emailmu dulu untuk melanjutkan',
    });
    return null;
  }

  return authUser;
}

// Default: blokir user yang masa aktifnya habis.
export async function authMiddleware(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const authUser = await authenticate(request, reply);
  if (!authUser) return;

  if (!isAccessActive(authUser)) {
    await reply.code(403).send({
      error: 'ACCESS_EXPIRED',
      message: 'Masa aktif paket kamu sudah habis. Perpanjang paket untuk melanjutkan',
    });
    return;
  }

  request.user = authUser;
}

// Varian untuk billing: user expired tetap boleh melihat paket dan membayar
// (charge/status/transaksi) supaya bisa memperpanjang sendiri, tanpa CS.
export async function authMiddlewareAllowExpired(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  const authUser = await authenticate(request, reply);
  if (!authUser) return;

  request.user = authUser;
}