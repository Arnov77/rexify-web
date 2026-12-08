// AI Plugin Builder: prompt dari form user -> kode plugin -> scan otomatis.
import { scanPluginCode, type ScanResult } from './scanner';

const ROUTERGO_BASE = process.env.ROUTERGO_BASE_URL ?? 'https://routergo.rexapi.my.id/v1';
const ROUTERGO_MODEL =
  process.env.ROUTERGO_MODEL ?? 'bankai/deepseek-v4.1-flash-1017-FREE';
const ROUTERGO_TIMEOUT_MS = 75_000;

const SYSTEM_PROMPT = `Kamu generator plugin untuk bot WhatsApp rexify.
Tulis SATU file JavaScript ES module, tanpa penjelasan, tanpa markdown fence.
Kontrak:

export function plugin(sdk) {
  return {
    async handle(event) {
      // event: { command, args, text, sender, chat, isGroup, isAdmin, isBotAdmin }
      //   isAdmin    -> true kalau PENGIRIM admin grup (cek event.isAdmin, jangan hitung ulang)
      //   isBotAdmin -> true kalau BOT admin grup (wajib untuk kick/promote/demote)
      // event.messageId / event.key -> id pesan untuk hapus
      // sdk.reply(text)   -> balas ke pengirim
      // sdk.send(to, text) -> kirim ke chat lain
      // sdk.storage        -> objek persist per plugin (tersimpan otomatis ke disk)
      // sdk.log(...args)   -> log ke console panel
      // sdk.deleteMessage(chat, messageId, key) -> hapus pesan (butuh bot admin)
      // sdk.http(url)      -> fetch terbatas domain allowlist, balas { status, text, json() }
    },
  };
}

Aturan keras:
- Tidak boleh: require, import, eval, new Function, process, fetch manual, setTimeout.
- Plugin grup yang hanya untuk admin: cek event.isAdmin (contoh: if (!event.isAdmin) return sdk.reply('Khusus admin grup.')).
  JANGAN menebak admin dari nama atau nomor — pakai flag event.isAdmin / event.isBotAdmin.
- Data eksternal hanya lewat sdk.http, dan hanya domain yang user sebutkan.
- Satu plugin satu perintah. Selesaikan dalam 10 detik.
- Jawab fallback dengan pesan ramah kalau data tidak ada.
- Maksimal 120 baris. Jangan tulis daftar data panjang (mis. 50 kota): pakai logika generik atau maksimal 10 contoh.

Contoh output yang benar:

export function plugin(sdk) {
  return {
    async handle(event) {
      if (event.command === 'joke') {
        sdk.reply('Kenapa programmer suka gelap? Karena mereka takut light mode.');
      }
    },
  };
}`;

export interface PluginFormInput {
  command: string;
  description: string;
  fallbackText: string;
  allowDomains: string[];
  exampleInput?: string;
  exampleOutput?: string;
}

function buildUserPrompt(form: PluginFormInput): string {
  const lines = [
    `Command: ${form.command}`,
    `Perilaku: ${form.description}`,
  ];
  if (form.fallbackText) lines.push(`Jawaban fallback kalau data tidak ada: "${form.fallbackText}"`);
  if (form.allowDomains.length > 0) {
    lines.push(`Akses HTTP hanya ke domain: ${form.allowDomains.join(', ')}`);
  } else {
    lines.push('Plugin tidak butuh akses internet — jangan gunakan sdk.http.');
  }
  if (form.exampleInput) lines.push(`Contoh input: ${form.exampleInput}`);
  if (form.exampleOutput) lines.push(`Contoh output yang diharapkan: "${form.exampleOutput}"`);
  return lines.join('\n');
}

// Ekstrak kode dari balasan AI (buang penjelasan/fence markdown).
export function extractCode(raw: string): string {
  const fenced = raw.match(/```(?:javascript|js)?\s*\n([\s\S]*?)\n```/);
  let code: string;
  if (fenced) {
    code = fenced[1];
  } else {
    const firstExport = raw.search(/^export\s/m);
    code = firstExport > 0 ? raw.slice(firstExport) : raw;
  }
  return code.trim();
}

interface ChatCompletion {
  content: string;
  finishReason: string | null;
}

async function callRouterGo(messages: Array<{ role: string; content: string }>): Promise<ChatCompletion> {
  const apiKey = process.env.ROUTERGO_API_KEY;
  if (!apiKey) throw new Error('ROUTERGO_API_KEY tidak diset di .env platform');

  const res = await fetch(`${ROUTERGO_BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: ROUTERGO_MODEL,
      messages,
      max_tokens: 4096,
      temperature: 0.2,
    }),
    signal: AbortSignal.timeout(ROUTERGO_TIMEOUT_MS),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`AI ${res.status}: ${body.slice(0, 200)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
  };
  const content = data.choices?.[0]?.message?.content;
  if (!content) throw new Error('AI tidak mengembalikan konten');
  // finish_reason "length" = balasan dipotong di tengah (penyebab umum
  // "Unterminated string constant" pada kode panjang).
  return { content, finishReason: data.choices?.[0]?.finish_reason ?? null };
}

export interface GenerateResult extends ScanResult {
  code: string;
}

export async function generatePluginCode(form: PluginFormInput): Promise<GenerateResult> {
  const userPrompt = buildUserPrompt(form);
  const messages: Array<{ role: string; content: string }> = [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: userPrompt },
  ];

  // Model kadang menulis kode yang ditolak scanner (mis. setTimeout). Satu percobaan
  // ulang dengan umpan balik error jauh lebih murah daripada menyuruh user ulang manual.
  let last: GenerateResult = { ok: false, code: '', errors: [] };
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const startedAt = Date.now();
    const reply = await callRouterGo(messages);
    const raw = reply.content;
    const code = extractCode(raw);
    const scan = scanPluginCode(code);
    const truncated = reply.finishReason === 'length';
    last = {
      ok: scan.ok && !truncated,
      code,
      errors: truncated
        ? ['Balasan AI terpotong (kode terlalu panjang). Coba deskripsi lebih ringkas.']
        : scan.errors,
    };
    console.info(
      `[plugin-generate] attempt ${attempt + 1} model=${ROUTERGO_MODEL} ${Date.now() - startedAt}ms raw=${raw.length}b code=${code.length}b ok=${last.ok} truncated=${truncated} errors=${JSON.stringify(last.errors).slice(0, 200)}`,
    );
    if (last.ok) return last;
    // Sertakan baris di sekitar posisi parse error supaya AI tahu persis yang rusak.
    let context = '';
    const pos = scan.errors.join(' ').match(/\((\d+):(\d+)\)/);
    if (pos) {
      const lineNo = Number(pos[1]);
      const lines = code.split('\n');
      const from = Math.max(0, lineNo - 3);
      const to = Math.min(lines.length, lineNo + 2);
      context = `\nBaris ${from + 1}-${to} (baris error ditandai >>>):\n` +
        lines.slice(from, to).map((l, i) => `${from + i + 1 === lineNo ? '>>> ' : '    '}${l}`).join('\n');
    }
    messages.push({ role: 'assistant', content: code });
    messages.push({
      role: 'user',
      content: truncated
        ? 'Balasan tadi terpotong di tengah. Tulis ulang LEBIH RINGKAS: maksimal 120 baris, jangan sertakan daftar panjang (mis. puluhan kota) — cukup logika generik. Tetap satu file ES module valid dengan export function plugin(sdk).'
        : `Kode itu ditolak validator: ${last.errors.join('; ')}.${context}\nTulis ulang SELURUH file yang valid. Hati-hati tanda kutip, backtick, dan escape di dalam string. Tetap satu file ES module dengan export function plugin(sdk).`,
    });
  }
  return last;
}

// Scan ulang setelah user edit kode manual di step 2.
export function rescan(code: string): ScanResult {
  return scanPluginCode(code);
}
