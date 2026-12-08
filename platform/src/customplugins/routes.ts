// Routes AI Plugin Builder — pro/enterprise only, diaktifkan lewat flag PLUGIN_BUILDER.
// Semua endpoint butuh login; generate/test tidak menulis apa pun sampai user
// menyimpan plugin secara eksplisit.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { pool } from '../db';
import { authMiddleware } from '../auth/middleware';
import { normalizeDomains, pluginBuilderEnabled, pluginQuotaFor } from './limits';
import { planRank } from '../config/plans';
import { isUuid } from '../session/store';
import { PLUGIN_QUOTA } from './limits';
import {
  generatePluginCode,
  rescan,
  type PluginFormInput,
} from './generator';
import { runPluginInSandbox, type PluginEvent } from './sandbox';
import { deployForUser, undeployForUser } from './deploy';

interface CustomPluginRow {
  id: string;
  user_id: string;
  command: string;
  name: string;
  description: string;
  fallback_text: string;
  allow_domains: string[];
  code: string;
  status: string;
  last_test_ok: boolean | null;
  created_at: Date;
  updated_at: Date;
}

function quotaFor(plan: string): number {
  return pluginQuotaFor(plan);
}

function quotaExceededMessage(plan: string, quota: number): string {
  if (plan === 'pro') {
    return `Kuota plugin custom paket Pro penuh (${quota}/${quota}). Upgrade ke Enterprise untuk hingga ${PLUGIN_QUOTA.enterprise} plugin.`;
  }
  return `Kuota plugin custom penuh (${quota}/${quota}). Hapus plugin yang tidak dipakai terlebih dulu.`;
}

// Semua instance bot milik user — plugin custom dipasang ke tiap instance.
async function userSessionIds(userId: string): Promise<string[]> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT id FROM sessions WHERE user_id = $1`,
    [userId],
  );
  return rows.map((row) => row.id);
}

function parseForm(body: unknown): { form: PluginFormInput } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const command = String(b.command ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '');
  const description = String(b.description ?? '').trim();
  const fallbackText = String(b.fallback_text ?? '').trim();
  const allowDomains = normalizeDomains(b.allow_domains);

  if (!command || command.length > 20) {
    return { error: 'Command wajib diisi (1-20 karakter, huruf/angka/-/_)' };
  }
  if (description.length < 10 || description.length > 2000) {
    return { error: 'Deskripsi perilaku wajib diisi (10-2000 karakter)' };
  }
  return { form: { command, description, fallbackText, allowDomains } };
}

type GenerateJobState = 'running' | 'done' | 'failed';

interface GenerateJob {
  id: string;
  userId: string;
  state: GenerateJobState;
  startedAt: number;
  finishedAt?: number;
  result?: { ok: boolean; code: string; errors: string[] };
  message?: string;
}

// Job in-memory: satu proses platform, umur pendek, tidak perlu tabel.
const generateJobs = new Map<string, GenerateJob>();
const JOB_MAX_MS = 5 * 60_000;
const JOB_TTL_MS = 10 * 60_000;

function startGenerateJob(form: PluginFormInput, userId: string): GenerateJob {
  const job: GenerateJob = {
    id: randomUUID(),
    userId,
    state: 'running',
    startedAt: Date.now(),
  };
  generateJobs.set(job.id, job);

  void generatePluginCode(form)
    .then((result) => {
      job.result = result;
      job.state = 'done';
      job.finishedAt = Date.now();
      console.info(
        `[plugin-generate] ${job.id} done ${job.finishedAt - job.startedAt}ms ok=${result.ok} errors=${JSON.stringify(result.errors).slice(0, 300)}`,
      );
    })
    .catch((err) => {
      job.state = 'failed';
      job.message = (err as Error).message;
      job.finishedAt = Date.now();
      // Selalu tulis penyebab ke log server — tanpa ini kegagalan AI tak bisa didiagnosis.
      console.error(`[plugin-generate] ${job.id} failed ${job.finishedAt - job.startedAt}ms:`, err);
    })
    .finally(() => {
      // Bersihkan job lama supaya map tidak tumbuh terus.
      const cutoff = Date.now() - JOB_TTL_MS;
      for (const [id, entry] of generateJobs) {
        if (entry.state !== 'running' && (entry.finishedAt ?? 0) < cutoff) generateJobs.delete(id);
      }
    });

  return job;
}

export default async function customPluginRoutes(app: FastifyInstance): Promise<void> {
  // Semua endpoint di bawah ini diawasi flag: mati = 404 (fitur tidak ada).
  await app.register(async (instance) => {
    instance.addHook('onRequest', async (request, reply) => {
      if (!pluginBuilderEnabled()) {
        return reply.code(404).send({ error: 'NOT_FOUND' });
      }
      return authMiddleware(request, reply);
    });

    // Guard plan berbayar: free mendapat 403 PLUGIN_BUILDER_LOCKED.
    instance.addHook('onRequest', async (request, reply) => {
      if (quotaFor(request.user.plan) === 0) {
        return reply.code(403).send({
          error: 'PLUGIN_BUILDER_LOCKED',
          message: 'Fitur plugin AI tersedia untuk paket Pro dan Enterprise',
        });
      }
      return undefined;
    });

    // Daftar plugin custom milik user + sisa kuota.
    instance.get('/api/plugins', async (request) => {
      const { rows } = await pool.query<CustomPluginRow>(
        `SELECT * FROM custom_plugins WHERE user_id = $1 ORDER BY created_at DESC`,
        [request.user.id],
      );
      return {
        plugins: rows.map((row) => ({
          id: row.id,
          command: row.command,
          name: row.name,
          status: row.status,
          last_test_ok: row.last_test_ok,
          updated_at: row.updated_at,
        })),
        quota: quotaFor(request.user.plan),
        used: rows.length,
      };
    });

    // Step 1 -> 2: generate kode dari form.
    // Generate bisa 1-3 menit (model AI lambat + retry scanner). Request sinkron sepanjang
    // itu dipotong Cloudflare (~100s → 524), jadi pakai job: balas job_id, frontend polling.
    instance.post('/api/plugins/generate', async (request, reply) => {
      const parsed = parseForm(request.body);
      if ('error' in parsed) return reply.code(400).send({ error: 'VALIDATION', message: parsed.error });

      const quota = quotaFor(request.user.plan);
      const { rows } = await pool.query<{ count: string }>(
        `SELECT count(*) FROM custom_plugins WHERE user_id = $1`,
        [request.user.id],
      );
      if (Number(rows[0].count) >= quota) {
        return reply.code(403).send({
          error: 'PLUGIN_QUOTA_EXCEEDED',
          message: quotaExceededMessage(request.user.plan, quota),
        });
      }

      const job = startGenerateJob(parsed.form, request.user.id);
      request.log.info({ jobId: job.id }, 'generate job started');
      return reply.code(202).send({ job_id: job.id });
    });

    instance.get('/api/plugins/generate/:jobId', async (request, reply) => {
      const { jobId } = request.params as { jobId: string };
      const job = generateJobs.get(jobId);
      if (!job || job.userId !== request.user.id) {
        return reply.code(404).send({ error: 'NOT_FOUND', message: 'Job generate tidak ditemukan' });
      }
      if (job.state === 'running') {
        const elapsed = Date.now() - job.startedAt;
        // Watchdog: promise AI bisa menggantung tanpa pernah settle. Tanpa ini frontend
        // polling selamanya dan user hanya melihat spinner.
        if (elapsed > JOB_MAX_MS) {
          job.state = 'failed';
          job.message = 'AI tidak merespons dalam 5 menit. Coba lagi.';
          job.finishedAt = Date.now();
          console.error(`[plugin-generate] ${job.id} watchdog timeout ${elapsed}ms`);
          return { status: 'failed', error: 'AI_TIMEOUT', message: job.message };
        }
        return { status: 'running', elapsed_ms: elapsed };
      }
      if (job.state === 'failed') {
        return {
          status: 'failed',
          error: 'AI_UNAVAILABLE',
          message: job.message ?? 'AI sedang tidak tersedia. Coba lagi.',
        };
      }
      return {
        status: 'done',
        ok: job.result?.ok ?? false,
        code: job.result?.code ?? '',
        errors: job.result?.errors ?? [],
        message: job.result?.ok
          ? undefined
          : `AI menulis kode yang ditolak scanner: ${(job.result?.errors ?? []).join('; ')}`,
      };
    });

    // Scan ulang setelah user edit kode manual.
    instance.post('/api/plugins/scan', async (request, reply) => {
      const code = String((request.body as { code?: string })?.code ?? '');
      const result = rescan(code);
      return reply.code(result.ok ? 200 : 422).send(result);
    });

    // Step 3: tes di sandbox (tidak menyentuh bot; balasan hanya tampil di dashboard).
    instance.post('/api/plugins/:id/test', async (request, reply) => {
      const { id } = request.params as { id: string };
      const body = (request.body ?? {}) as { code?: string; text?: string; domains?: string[] };

      let code: string;
      let domains: string[];

      if (isUuid(id)) {
        const { rows } = await pool.query<CustomPluginRow>(
          `SELECT * FROM custom_plugins WHERE id = $1 AND user_id = $2`,
          [id, request.user.id],
        );
        if (rows[0]) {
          code = body.code?.trim() ? body.code : rows[0].code;
          domains = rows[0].allow_domains;
        } else if (body.code?.trim()) {
          // Draft belum tersimpan: tes langsung dari kode di body.
          code = body.code;
          domains = body.domains ?? [];
        } else {
          return reply.code(404).send({ error: 'NOT_FOUND' });
        }
      } else {
        // Draft belum tersimpan: tes langsung dari kode di body.
        code = body.code ?? '';
        domains = body.domains ?? [];
      }

      const scan = rescan(code);
      if (!scan.ok) return reply.code(422).send(scan);

      // Samakan dengan handler bot: command = kata pertama, args sisanya, text = sisa utuh.
      const raw = (body.text ?? '.test').trim().replace(/^\./, '');
      const [cmd, ...rest] = raw.split(/\s+/).filter(Boolean);
      const event: PluginEvent = {
        command: cmd || 'test',
        args: rest,
        text: rest.join(' '),
        sender: 'Pengguna Uji',
      };
      const run = await runPluginInSandbox(code, event, { httpAllow: normalizeDomains(domains) });

      if (isUuid(id)) {
        await pool.query(`UPDATE custom_plugins SET last_test_ok = $1, updated_at = now() WHERE id = $2`, [
          run.ok && run.replies.length > 0,
          id,
        ]);
      }

      return { ok: run.ok, replies: run.replies, logs: run.logs, error: run.error };
    });

    // Simpan (draft -> tersimpan) dan aktifkan.
    instance.post('/api/plugins/save', async (request, reply) => {
      const parsed = parseForm((request.body as Record<string, unknown>)?.form ?? request.body);
      if ('error' in parsed) return reply.code(400).send({ error: 'VALIDATION', message: parsed.error });

      const code = String((request.body as { code?: string })?.code ?? '');
      const scan = rescan(code);
      if (!scan.ok) return reply.code(422).send(scan);

      const quota = quotaFor(request.user.plan);
      const { rows: countRows } = await pool.query<{ count: string }>(
        `SELECT count(*) FROM custom_plugins WHERE user_id = $1`,
        [request.user.id],
      );
      if (Number(countRows[0].count) >= quota) {
        return reply.code(403).send({
          error: 'PLUGIN_QUOTA_EXCEEDED',
          message: quotaExceededMessage(request.user.plan, quota),
        });
      }

      const { rows: dupRows } = await pool.query<{ id: string }>(
        `SELECT id FROM custom_plugins WHERE user_id = $1 AND command = $2 LIMIT 1`,
        [request.user.id, parsed.form.command],
      );
      if (dupRows[0]) {
        return reply.code(409).send({
          error: 'PLUGIN_COMMAND_EXISTS',
          message: `Command .${parsed.form.command} sudah ada di daftar plugin kamu. Hapus dulu kalau mau ganti.`,
        });
      }

      const { rows } = await pool.query<CustomPluginRow>(
        `INSERT INTO custom_plugins (user_id, command, name, description, fallback_text, allow_domains, code, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'draft')
         RETURNING id`,
        [
          request.user.id,
          parsed.form.command,
          parsed.form.command,
          parsed.form.description,
          parsed.form.fallbackText,
          parsed.form.allowDomains,
          code,
        ],
      );
      return reply.code(201).send({ id: rows[0].id });
    });

    instance.post('/api/plugins/:id/activate', async (request, reply) => {
      const { id } = request.params as { id: string };
      const { rows } = await pool.query<CustomPluginRow>(
        `UPDATE custom_plugins SET status = CASE WHEN status = 'active' THEN 'draft' ELSE 'active' END,
         updated_at = now()
         WHERE id = $1 AND user_id = $2 RETURNING *`,
        [id, request.user.id],
      );
      if (!rows[0]) return reply.code(404).send({ error: 'NOT_FOUND' });
      const row = rows[0];
      const sessions = await userSessionIds(request.user.id);

      if (row.status === 'active') {
        // Deploy hanya ke instance milik user pemilik plugin (difilter ulang di helper).
        await deployForUser(request.user.id, {
          command: row.command,
          code: row.code,
          allowDomains: row.allow_domains,
          fallbackText: row.fallback_text,
        });
      } else {
        await undeployForUser(request.user.id, row.command);
      }

      return { status: row.status };
    });

    instance.delete('/api/plugins/:id', async (request, reply) => {
      const { id } = request.params as { id: string };
      const { rows } = await pool.query<CustomPluginRow>(
        `DELETE FROM custom_plugins WHERE id = $1 AND user_id = $2 RETURNING command`,
        [id, request.user.id],
      );
      if (!rows[0]) return reply.code(404).send({ error: 'NOT_FOUND' });
      await undeployForUser(request.user.id, rows[0].command);
      return reply.code(204).send();
    });
  });
}
