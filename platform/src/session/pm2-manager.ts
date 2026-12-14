import { existsSync, readFileSync } from 'node:fs';
import { cp, copyFile, mkdir, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
// Type-only: hilang saat compile, jadi tidak ada require('pm2') di runtime cloud.
import type { StartOptions } from 'pm2';
import { createDefaultConfig } from '../config/bot-config';
import { generateConfig } from '../config/generator';
import { sessionQuotaFor } from '../config/plans';
import { pool } from '../db';
import {
  CORE_DIR,
  instanceConnectedPath,
  instanceDataDir,
  instanceDir,
  instancePhonePath,
  instanceQrPath,
  instanceSessionsDir,
} from '../paths';
import {
  deleteCredentialsRemote,
  destroySessionRemote,
  getSessionRuntimeRemote,
  getSessionStatusRemote,
  spawnSessionRemote,
  stopSessionRemote,
} from './bot-runner-client';
import { countRunningSessions, getSessionById, syncStatus } from './store';

type LinkedEntry = { name: string; kind: 'file' | 'dir' };

const LINKED_ENTRIES: LinkedEntry[] = [
  { name: 'index.js', kind: 'file' },
  { name: 'main.js', kind: 'file' },
  { name: 'handler.js', kind: 'file' },
  { name: 'package.json', kind: 'file' },
  { name: 'plugins', kind: 'dir' },
  { name: 'lib', kind: 'dir' },
  { name: 'node_modules', kind: 'dir' },
];

export class SessionQuotaExceededError extends Error {
  readonly code = 'SESSION_QUOTA_EXCEEDED';

  constructor(message = 'Kuota bot untuk paket ini sudah penuh') {
    super(message);
    this.name = 'SessionQuotaExceededError';
  }
}

// Mode 'other' = bot dijalankan Bot Runner Agent (mesin terpisah, lewat HTTP).
// Default 'same' = PM2 langsung di mesin platform.
export function isRemoteMode(): boolean {
  return process.env.BOT_RUNNER_MODE === 'other';
}

let connectPromise: Promise<void> | null = null;

type Pm2Api = typeof import('pm2');

// pm2 di-load lazy: di mode 'other' (cloud tanpa PM2 binary) module ini tidak pernah di-import.
let _pm2: Pm2Api | null = null;

async function getPm2(): Promise<Pm2Api> {
  if (!_pm2) {
    const mod = await import('pm2');
    // pm2 adalah CJS; interop `default` bisa beda antar loader.
    _pm2 = ((mod as unknown as { default?: Pm2Api }).default ?? mod) as Pm2Api;
  }
  return _pm2;
}

async function connectPm2(): Promise<void> {
  if (!connectPromise) {
    const pm2 = await getPm2();
    connectPromise = new Promise<void>((resolve, reject) => {
      pm2.connect((err) => {
        if (err) {
          connectPromise = null;
          reject(err);
          return;
        }
        resolve();
      });
    });
  }
  return connectPromise;
}

async function pm2Start(options: StartOptions): Promise<void> {
  const pm2 = await getPm2();
  return new Promise((resolve, reject) => {
    pm2.start(options, (err) => (err ? reject(err) : resolve()));
  });
}

async function pm2Delete(name: string): Promise<void> {
  const pm2 = await getPm2();
  return new Promise((resolve, reject) => {
    pm2.delete(name, (err) => (err ? reject(err) : resolve()));
  });
}

async function pm2Stop(name: string): Promise<void> {
  const pm2 = await getPm2();
  return new Promise((resolve, reject) => {
    pm2.stop(name, (err) => (err ? reject(err) : resolve()));
  });
}

// pm2.stop hanya mengirim SIGINT: kalau proses bot mengabaikannya (socket WA masih
// menggantung), status pm2 jadi 'stopping' dan bot seolah tidak mau mati. Ini yang
// membuat tombol "Hentikan" dan "hapus session" terlihat tidak berefek.
// Jadi: stop → tunggu → delete kalau masih hidup. Delete memaksa SIGKILL.
async function forceStopProcess(name: string): Promise<void> {
  const before = await pm2Describe(name);
  if (!before) return;

  await pm2Stop(name).catch(() => {});
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 150));
    const now = await pm2Describe(name);
    if (!now || now.status === 'stopped') return;
  }

  console.warn(`[pm2] ${name} tidak berhenti setelah SIGINT, memaksa delete`);
  await pm2Delete(name).catch(() => {});
}

interface Pm2Process {
  status: string;
  // Path log asli yang dipakai PM2; null kalau daemon tidak melaporkannya.
  outLogPath: string | null;
  errLogPath: string | null;
}

async function pm2Describe(name: string): Promise<Pm2Process | null> {
  const pm2 = await getPm2();
  return new Promise((resolve, reject) => {
    pm2.describe(name, (err, list) => {
      if (err) {
        reject(err);
        return;
      }
      const proc = list && list[0];
      if (!proc) {
        resolve(null);
        return;
      }

      const env = proc.pm2_env;
      resolve({
        status: String(env?.status ?? 'unknown'),
        outLogPath: env?.pm_out_log_path ?? null,
        errLogPath: env?.pm_err_log_path ?? null,
      });
    });
  });
}

// Path log menurut PM2, bukan tebakan $PM2_HOME: daemon bisa jalan dengan user atau
// PM2_HOME lain dari proses platform (kalau salah, panel menampilkan file log lama).
export async function getSessionLogPaths(
  sessionId: string,
): Promise<{ out: string | null; err: string | null }> {
  await connectPm2();
  const proc = await pm2Describe(pm2Name(sessionId));
  return { out: proc?.outLogPath ?? null, err: proc?.errLogPath ?? null };
}

export function pm2Name(sessionId: string): string {
  return `rexify-${sessionId}`;
}

async function linkCoreEntries(dir: string): Promise<void> {
  for (const entry of LINKED_ENTRIES) {
    const source = path.join(CORE_DIR, entry.name);
    const target = path.join(dir, entry.name);
    if (existsSync(target)) continue;

    try {
      await symlink(
        source,
        target,
        process.platform === 'win32' ? (entry.kind === 'dir' ? 'junction' : 'file') : entry.kind,
      );
    } catch (err) {
      // Windows tanpa hak symlink: salin supaya dev tetap bisa jalan.
      if (process.platform !== 'win32') throw err;
      if (entry.kind === 'dir') {
        await cp(source, target, { recursive: true });
      } else {
        await copyFile(source, target);
      }
    }
  }
}

async function getUserPlan(userId: string): Promise<string> {
  const { rows } = await pool.query<{ plan: string }>(
    'SELECT plan FROM users WHERE id = $1::uuid',
    [userId],
  );
  const plan = rows[0]?.plan;
  if (!plan) throw new Error(`user ${userId} tidak ditemukan`);
  return plan;
}

export async function spawnSession(userId: string, sessionId: string): Promise<void> {
  // Mode 'other' tidak butuh core/ di mesin platform: Bot Runner yang menyiapkan instance.
  if (!isRemoteMode() && !existsSync(CORE_DIR)) {
    throw new Error(`codebase bot tidak ditemukan di ${CORE_DIR}`);
  }

  const plan = await getUserPlan(userId);
  const running = await countRunningSessions(userId, sessionId);

  if (running >= sessionQuotaFor(plan)) {
    throw new SessionQuotaExceededError();
  }

  // Nomor input dan mode connect dibaca dari DB, bukan dari body request, supaya nilai yang
  // di-inject ke proses bot selalu sama dengan yang tersimpan.
  const session = await getSessionById(sessionId);
  if (!session) {
    throw new Error(`session ${sessionId} tidak ditemukan`);
  }

  // QR_OUTPUT_PATH tidak ikut di mode 'other': bot menulis qr/pairing/connected.txt di cwd
  // instance milik Bot Runner, karena path filesystem mesin platform tidak berlaku di sana.
  const botEnv: Record<string, string> = {
    PHONE_NUMBER: session.phone_number_input ?? '',
    CONNECT_MODE: session.connect_mode ?? 'qr',
    // Watermark aktif untuk plan free, tidak ada untuk pro/enterprise
    REXIFY_WATERMARK:
      plan === 'free' ? 'Bot ini dibuat dengan Rexify. Kunjungi rexify.rexapi.my.id' : '',
  };

  // Kunci versi WhatsApp Web kalau dikonfigurasi. Diperlukan saat versi hasil
  // fetch justru ditolak server (428 Connection Terminated berulang).
  if (process.env.BOT_WA_VERSION) {
    botEnv.WA_VERSION = process.env.BOT_WA_VERSION;
  }

  if (isRemoteMode()) {
    // Folder instance + symlink core dikerjakan Bot Runner; platform tetap pemilik config.json.
    const configFile = await generateConfig(sessionId);
    // Zona waktu proses bot ikut config session (tz), bukan timezone VPS.
    botEnv.TZ = configFile.tz || 'Asia/Jakarta';
    await spawnSessionRemote(userId, sessionId, botEnv, JSON.stringify(configFile));

    await createDefaultConfig(sessionId);
    await syncStatus(sessionId, 'connecting');
    return;
  }

  const dir = instanceDir(sessionId);
  await mkdir(dir, { recursive: true });
  await linkCoreEntries(dir);
  await mkdir(instanceSessionsDir(sessionId), { recursive: true });
  await mkdir(instanceDataDir(sessionId), { recursive: true });

  // Zona waktu proses bot ikut config session (tz), bukan timezone VPS: timestamp log
  // (lib/logger.js) dan format tanggal lokal jadi sesuai setelan user.
  const configFile = await generateConfig(sessionId);
  botEnv.TZ = configFile.tz || 'Asia/Jakarta';

  const name = pm2Name(sessionId);
  await connectPm2();

  if (await pm2Describe(name)) {
    await pm2Delete(name);
  }

  await pm2Start({
    name,
    script: path.join(dir, 'index.js'),
    cwd: dir,
    interpreter: 'node',
    env: {
      SESSION_ID: sessionId,
      USER_ID: userId,
      QR_OUTPUT_PATH: instanceQrPath(sessionId),
      ...botEnv,
    },
  });

  // Row config default dibuat setelah proses PM2 hidup; di atas generateConfig memakai
  // default in-memory kalau row-nya belum ada.
  await createDefaultConfig(sessionId);
  await syncStatus(sessionId, 'connecting');
}

export async function stopSession(sessionId: string): Promise<void> {
  if (isRemoteMode()) {
    await stopSessionRemote(sessionId);
    await syncStatus(sessionId, 'disconnected');
    return;
  }

  const name = pm2Name(sessionId);
  await connectPm2();
  await forceStopProcess(name);

  // Bot sudah mati: penanda "terhubung" harus ikut hilang, kalau tidak
  // reconcileStatus akan menaikkan status DB ke 'active' lagi di request berikutnya.
  await rm(instanceConnectedPath(sessionId), { force: true }).catch(() => {});

  await syncStatus(sessionId, 'disconnected');
}

// Restart = stop lalu spawn ulang, bukan `pm2 restart`: config.json dan env
// (CONNECT_MODE, PHONE_NUMBER, watermark) harus di-generate ulang.
export async function restartSession(sessionId: string): Promise<void> {
  const session = await getSessionById(sessionId);
  if (!session) {
    throw new Error(`session ${sessionId} tidak ditemukan`);
  }

  await stopSession(sessionId);
  await spawnSession(session.user_id, sessionId);
}

export async function destroySession(sessionId: string): Promise<void> {
  if (isRemoteMode()) {
    // Bot Runner yang menghapus seluruh folder instance (termasuk sessions/).
    await destroySessionRemote(sessionId);
    await syncStatus(sessionId, 'disconnected');
    return;
  }

  const name = pm2Name(sessionId);
  await connectPm2();
  await forceStopProcess(name);

  // Hapus seluruh folder instance, termasuk sessions/ (auth WhatsApp) — bot dihapus total.
  const dir = instanceDir(sessionId);
  if (existsSync(dir)) {
    await rm(dir, { recursive: true, force: true });
  }

  await syncStatus(sessionId, 'disconnected');
}

export async function getSessionStatus(sessionId: string): Promise<string | null> {
  if (isRemoteMode()) {
    return getSessionStatusRemote(sessionId);
  }

  await connectPm2();
  const proc = await pm2Describe(pm2Name(sessionId));
  return proc ? proc.status : null;
}

export interface SessionRuntime {
  status: string | null;
  // true kalau proses bot online DAN connected.txt ada (WhatsApp benar-benar terhubung).
  connected: boolean;
  // Nomor WhatsApp asli dari bot (phone.txt), null kalau belum pernah terhubung.
  phone: string | null;
  // true kalau sessions/auth.db sudah ada → reconnect tidak perlu QR/pairing.
  credentials: boolean;
}

// Credentials Baileys disimpan core di ./sessions/auth.db (lihat core/lib/useSQLite.js).
// Kalau file ini ada, bot bisa reconnect sendiri tanpa scan QR / pairing code.
export async function hasSessionCredentials(sessionId: string): Promise<boolean> {
  if (isRemoteMode()) {
    try {
      return (await getSessionRuntimeRemote(sessionId)).credentials;
    } catch {
      // Bot Runner tidak terjangkau: anggap belum ada supaya user tetap dapat QR.
      return false;
    }
  }

  return existsSync(path.join(instanceSessionsDir(sessionId), 'auth.db'));
}

// Hapus credentials Baileys (folder sessions/ instance) supaya bot minta pairing/QR lagi.
export async function removeSessionCredentials(sessionId: string): Promise<void> {
  if (isRemoteMode()) {
    await deleteCredentialsRemote(sessionId);
    return;
  }

  const dir = instanceSessionsDir(sessionId);
  if (existsSync(dir)) {
    await rm(dir, { recursive: true, force: true });
  }
}

function readPhoneFile(sessionId: string): string | null {
  const file = instancePhonePath(sessionId);
  if (!existsSync(file)) return null;

  try {
    const text = readFileSync(file, 'utf8').trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

// Dipakai untuk menyelaraskan status DB: status 'active' hanya bisa dipastikan lewat
// connected.txt, bukan sekadar proses PM2 hidup.
export async function getSessionRuntime(sessionId: string): Promise<SessionRuntime> {
  if (isRemoteMode()) {
    return getSessionRuntimeRemote(sessionId);
  }

  await connectPm2();
  const proc = await pm2Describe(pm2Name(sessionId));
  // connected.txt adalah berkas penanda yang TIDAK dihapus saat bot dihentikan.
  // Kalau dipakai apa adanya, sesi yang sudah dimatikan tetap dilaporkan
  // "connected" dan reconcileStatus menaikkannya balik ke 'active' — panel
  // menampilkan "Aktif" padahal prosesnya mati, dan pairing ulang ditolak.
  const running = !!proc && proc.status === 'online';
  return {
    status: proc ? proc.status : null,
    connected: running && existsSync(instanceConnectedPath(sessionId)),
    phone: readPhoneFile(sessionId),
    credentials: existsSync(path.join(instanceSessionsDir(sessionId), 'auth.db')),
  };
}