// Jalankan plugin custom di worker thread terpisah (port dari rexify-lab).
// Worker dibuat via { eval: true }: tidak perlu file .js terpisah di dist.
// Lapisan ke-2 di samping scanner: worker tidak punya require/globals node,
// dan parent meng-kill worker kalau melewati timeout.
import { Worker } from 'node:worker_threads';

export const DEFAULT_TIMEOUT_MS = 10_000;

export interface PluginEvent {
  command: string;
  args?: string[];
  text?: string;
  sender?: string;
  chat?: string;
  isGroup?: boolean;
}

export interface PluginRunResult {
  ok: boolean;
  replies: string[];
  sends: Array<{ to: string; text: string }>;
  logs: string[];
  error: string | null;
  storage?: Record<string, unknown>;
}

// Kode worker: evaluasi kode plugin dengan Function terhadap scope SDK terbatas.
const WORKER_SOURCE = `
const { workerData, parentPort } = require('node:worker_threads');
const { code, event, storage, httpAllow } = workerData;

function normHost(raw) {
  let s = String(raw ?? '').trim().toLowerCase();
  if (s.startsWith('*.')) s = s.slice(2);
  if (!s) return '';
  try {
    const u = new URL(s.includes('://') ? s : 'https://' + s);
    return u.hostname.toLowerCase().replace(/\\.$/, '');
  } catch {
    return s.split('/')[0].split(':')[0];
  }
}

const HTTP_ALLOW = (httpAllow ?? []).map(normHost).filter(Boolean);

function domainAllowed(hostname) {
  const h = String(hostname ?? '').toLowerCase();
  return HTTP_ALLOW.some((d) => h === d || h.endsWith('.' + d));
}

if (!Array.isArray(event.args)) {
  const words = String(event.text ?? event.body ?? '').trim().split(/\\s+/);
  event.args = words.slice(1).filter((w) => w.length > 0);
}

const pluginStorage = { ...storage };

const sdk = {
  event,
  storage: pluginStorage,
  reply: (text) => parentPort.postMessage({ type: 'reply', text: String(text) }),
  send: (to, text) => parentPort.postMessage({ type: 'send', to, text: String(text) }),
  log: (...args) => parentPort.postMessage({ type: 'log', text: args.map(String).join(' ') }),
  // HTTP terbatas: hanya domain di allowlist; balas { status, text, json }.
  http: async (url) => {
    let parsed;
    try { parsed = new URL(String(url)); } catch { throw new Error('URL tidak valid'); }
    if (!domainAllowed(parsed.hostname)) {
      throw new Error('Domain tidak diizinkan: ' + parsed.hostname);
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('Protocol harus http/https');
    }
    const res = await fetch(parsed, { signal: AbortSignal.timeout(10000) });
    const text = await res.text();
    return { status: res.status, text, json: () => JSON.parse(text) };
  },
};

// Strip 'export' (kode plugin ditulis sebagai ES module; Function body bukan module).
const plain = code
  .replace(/^export\\s+default\\s+/m, 'const __pluginDefault = ')
  .replace(/^export\\s+/m, '');

try {
  const handler = new Function(
    'sdk',
    '"use strict";\\n' + plain + '\\n;return (typeof __pluginDefault !== \\'undefined\\' ? __pluginDefault : (typeof plugin !== \\'undefined\\' ? plugin : undefined));',
  );
  const plugin = handler(sdk);

  // Kontrak plugin (3 gaya): factory, handler langsung, objek { handle }.
  let handle = null;
  if (typeof plugin === 'function') {
    const made = plugin(sdk);
    if (made && typeof made.handle === 'function') handle = made.handle;
    else if (typeof made === 'function') handle = made;
    else handle = plugin;
  } else if (plugin && typeof plugin.handle === 'function') {
    handle = plugin.handle;
  }

  if (!handle) {
    parentPort.postMessage({ type: 'error', message: 'Plugin tidak punya handler (export default / plugin.handle / plugin function)' });
    process.exit(0);
  }

  const result = handle(sdk.event, sdk);
  if (result && typeof result.then === 'function') {
    result.then(
      () => parentPort.postMessage({ type: 'done', storage: pluginStorage }),
      (err) => parentPort.postMessage({ type: 'error', message: (err && err.message) || String(err) }),
    );
  } else {
    parentPort.postMessage({ type: 'done', storage: pluginStorage });
  }
} catch (err) {
  parentPort.postMessage({ type: 'error', message: (err && err.message) || String(err) });
  process.exit(0);
}
`;

export function runPluginInSandbox(
  code: string,
  event: PluginEvent,
  options: { timeoutMs?: number; storage?: Record<string, unknown>; httpAllow?: string[] } = {},
): Promise<PluginRunResult> {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, storage = {}, httpAllow = [] } = options;

  return new Promise((resolve) => {
    const result: PluginRunResult = { ok: false, replies: [], sends: [], logs: [], error: null };

    let worker: Worker;
    try {
      worker = new Worker(WORKER_SOURCE, {
        eval: true,
        workerData: { code, event: { ...event }, storage, httpAllow },
      });
    } catch (err) {
      result.error = `Worker gagal start: ${(err as Error).message}`;
      resolve(result);
      return;
    }

    const timer = setTimeout(() => {
      result.error = `Plugin melewati batas waktu ${timeoutMs}ms`;
      worker.terminate();
    }, timeoutMs);

    worker.on('message', (msg: { type: string; text?: string; to?: string; message?: string; storage?: Record<string, unknown> }) => {
      switch (msg.type) {
        case 'reply':
          result.replies.push(String(msg.text));
          break;
        case 'send':
          result.sends.push({ to: String(msg.to), text: String(msg.text) });
          break;
        case 'log':
          result.logs.push(String(msg.text));
          break;
        case 'error':
          result.error = msg.message ?? 'Plugin error';
          break;
        case 'done':
          result.ok = result.error === null;
          result.storage = msg.storage ?? {};
          break;
        default:
          break;
      }
    });

    worker.on('error', (err) => {
      result.error = result.error ?? err.message;
    });

    worker.on('exit', () => {
      clearTimeout(timer);
      if (!result.ok && !result.error) {
        result.error = 'Worker berhenti tanpa menyelesaikan eksekusi';
      }
      result.ok = result.error === null;
      resolve(result);
    });
  });
}
