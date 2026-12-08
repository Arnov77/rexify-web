// Deploy plugin custom ke instance bot milik user.
//
// Plugin AI menghasilkan kode berformat sandbox (`export function plugin(sdk)`).
// Runtime bot memakai kontrak plugin berbeda (default export fn(m, extra) + rex.command).
// Jembatannya: file wrapper per plugin per instance — embed kode user sebagai base64
// data-URL ESM, SDK reply diarahkan ke m.reply. Loader bot punya chokidar, jadi
// menulis file = plugin langsung aktif tanpa restart.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { INSTANCES_DIR } from '../paths';
import { normalizeDomains } from './limits';

export interface DeployTarget {
  command: string;
  code: string;
  allowDomains: string[];
  fallbackText: string;
}

function wrapperSource(plugin: DeployTarget): string {
  const code = Buffer.from(plugin.code, 'utf8').toString('base64');
  const domains = JSON.stringify(normalizeDomains(plugin.allowDomains));
  const fallback = JSON.stringify(plugin.fallbackText ?? '');
  return `// AUTO-GENERATED — Rexify AI Plugin Builder. Jangan edit manual; ubah lewat dashboard.
const __CODE = ${JSON.stringify(code)};
const __DOMAINS = ${domains};
const __FALLBACK = ${fallback};

let __instance = null;
let __replyTo = null;
let __currentRexu = null;

function __normHost(raw) {
    let s = String(raw || '').trim().toLowerCase();
    if (s.startsWith('*.')) s = s.slice(2);
    if (!s) return '';
    try {
        return new URL(s.includes('://') ? s : 'https://' + s).hostname.toLowerCase().replace(/\\.$/, '');
    } catch {
        return s.split('/')[0].split(':')[0];
    }
}

function __domainAllowed(url) {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return __DOMAINS.some((raw) => {
            const d = __normHost(raw);
            return d && (host === d || host.endsWith('.' + d));
        });
    } catch {
        return false;
    }
}

// Storage persist: satu file JSON per plugin, di dalam folder instance bot.
// Wrapper ini ES module (paket instans bot "type": "module"), jadi pakai import —
// bukan require, yang undefined di scope ESM.
const __fs = await import('node:fs');
const __path = await import('node:path');
// process.cwd() = folder instance bot (bot dijalankan dari sana). import.meta.url tidak
// dipakai karena loader bisa meng-import lewat path berbeda (query cache-buster).
const __storePath = __path.join(process.cwd(), 'storage', ${JSON.stringify(plugin.command)} + '.json');

let __store = (() => {
    try {
        const raw = __fs.readFileSync(__storePath, 'utf8');
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
})();
let __storeTimer = null;
function __persist() {
    if (__storeTimer) return;
    __storeTimer = setTimeout(() => {
        __storeTimer = null;
        try {
            __fs.mkdirSync(__path.dirname(__storePath), { recursive: true });
            __fs.writeFileSync(__storePath, JSON.stringify(__store), 'utf8');
        } catch (e) {
            console.error('[custom-plugin] gagal simpan storage:', e && e.message);
        }
    }, 300);
    if (typeof __storeTimer.unref === 'function') __storeTimer.unref();
}

// Proxy supaya setiap set/delete otomatis ditulis ke disk.
const __storage = new Proxy(__store, {
    set(target, key, value) {
        target[key] = value;
        __persist();
        return true;
    },
    deleteProperty(target, key) {
        delete target[key];
        __persist();
        return true;
    },
});

const __sdk = {
    storage: __storage,
    // Hapus pesan: pakai API core (rexu.sendMessage dengan delete key).
    deleteMessage: async (chat, messageId, key) => {
        const rexu = __currentRexu;
        if (!rexu) return false;
        const id = messageId && typeof messageId === 'object' ? messageId : { id: messageId, remoteJid: chat };
        try {
            await rexu.sendMessage(chat, { delete: key || id });
            return true;
        } catch (e) {
            console.error('[custom-plugin] hapus pesan gagal:', e && e.message);
            return false;
        }
    },
    delete: async (chat, messageId, key) => __sdk.deleteMessage(chat, messageId, key),
    reply: (text) => {
        if (__replyTo && text != null) __replyTo(String(text));
    },
    log: (...args) => console.log('[custom-plugin]', ...args),
    http: async (url, init) => {
        if (!__domainAllowed(String(url))) {
            throw new Error('domain tidak diizinkan: ' + url);
        }
        const res = await fetch(String(url), {
            signal: AbortSignal.timeout(10000),
            ...(init || {}),
        });
        const text = await res.text();
        return {
            status: res.status,
            ok: res.ok,
            text,
            json: () => JSON.parse(text),
        };
    },
};

// Fallback cek admin: baca metadata grup langsung kalau handler tidak mengirim flag.
async function __checkAdmin(m) {
    try {
        if (!m.isGroup) return false;
        const meta = await m.rexu?.groupMetadata?.(m.chat);
        if (!meta || !Array.isArray(meta.participants)) return false;
        const norm = (v) => String(v || '').split(':')[0].split('@')[0];
        const me = norm(m.sender);
        if (!me) return false;
        const found = meta.participants.find((p) =>
            [p.id, p.lid, p.phoneNumber, p.jid].some((v) => v && norm(v) === me),
        );
        return Boolean(found && found.admin);
    } catch {
        return false;
    }
}

async function __load() {
    if (__instance) return __instance;
    const mod = await import('data:text/javascript;base64,' + __CODE);
    const factory = mod.plugin ?? mod.default;
    if (typeof factory !== 'function') throw new Error('plugin factory tidak ditemukan');
    __instance = factory(__sdk);
    if (!__instance || typeof __instance.handle !== 'function') {
        throw new Error('plugin tidak mengembalikan { handle }');
    }
    return __instance;
}

const rex = async (m, extra) => {
    try {
        __replyTo = (text) => m.reply(text);
        __currentRexu = m.rexu || null;
        const instance = await __load();
        // Status admin dibaca dari extra handler core (extra.isAdmin / extra.isBotAdmin),
        // lalu diverifikasi ulang dari metadata grup supaya plugin custom tidak pernah
        // percaya klaim mentah dari pesan.
        const isAdmin = Boolean(extra && extra.isAdmin) || await __checkAdmin(m);
        await instance.handle({
            command: extra?.command || ${JSON.stringify(plugin.command)},
            args: extra?.args || [],
            text: extra?.text || '',
            sender: m.sender,
            chat: m.chat,
            messageId: m.key?.id || m.id || null,
            key: m.key || null,
            isGroup: Boolean(m.isGroup),
            isAdmin,
            isBotAdmin: Boolean(extra && extra.isBotAdmin),
            // Alias gaya core: plugin lama yang tulis event.admin / event.isGroupAdmin tetap jalan.
            admin: isAdmin,
            isGroupAdmin: isAdmin,
            participants: (extra && extra.participants) || [],
        });
    } catch (e) {
        console.error('[custom-plugin]', e);
        if (__FALLBACK) {
            try {
                m.reply(__FALLBACK);
            } catch {
                // jangan sampai error fallback menjatuhkan handler
            }
        }
    } finally {
        __replyTo = null;
        __currentRexu = null;
    }
};

rex.help = [${JSON.stringify(plugin.command)}];
rex.command = [${JSON.stringify(plugin.command)}];
rex.tags = ['custom'];

export default rex;
`;

}

// PENTING: <instance>/plugins adalah symlink ke core/plugins (satu folder untuk semua bot).
// Agar plugin satu user tidak terpasang di bot user lain, wrapper disimpan per instance
// di subfolder bernama sessionId, dan loader hanya mengaktifkan folder instance-nya sendiri
// lewat penanda `.active` (lihat bot-runner). Path tetap di bawah symlink supaya hot-reload
// chokidar core tetap mendeteksinya.
function pluginDir(sessionId: string): string {
  return path.join(INSTANCES_DIR, sessionId, 'plugins', 'custom', sessionId);
}

function pluginFile(sessionId: string, command: string): string {
  return path.join(pluginDir(sessionId), `${command}.js`);
}

// Tulis wrapper ke satu instance. Aman kalau instance belum ada (skip).
export async function deployToInstance(sessionId: string, plugin: DeployTarget): Promise<void> {
  const dir = pluginDir(sessionId);
  await mkdir(dir, { recursive: true });
  await writeFile(pluginFile(sessionId, plugin.command), wrapperSource(plugin), 'utf8');
}

// Deploy untuk plugin milik *userId* — instance disaring ulang di sini (bukan hanya
// dipercaya dari pemanggil), supaya plugin satu user tidak pernah menyentuh bot user lain.
export async function deployForUser(
  userId: string,
  plugin: DeployTarget,
): Promise<{ deployed: string[] }> {
  const { pool } = await import('../db');
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM sessions WHERE user_id = $1',
    [userId],
  );
  const ids = rows.map((r) => r.id);
  await deployToInstances(ids, plugin);
  return { deployed: ids };
}

// Hapus hanya dari instance milik userId (dipakai saat deactivate/delete).
export async function undeployForUser(userId: string, command: string): Promise<void> {
  const { pool } = await import('../db');
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM sessions WHERE user_id = $1',
    [userId],
  );
  await undeployFromInstances(rows.map((r) => r.id), command);
}

export async function undeployFromInstance(sessionId: string, command: string): Promise<void> {
  await rm(pluginFile(sessionId, command), { force: true });
}

// Terapkan ke semua instance user (dipanggil setelah activate/ubah kode).
export async function deployToInstances(sessionIds: string[], plugin: DeployTarget): Promise<void> {
  await Promise.all(
    sessionIds.map((id) =>
      deployToInstance(id, plugin).catch((err) => {
        console.error(`[custom-plugin] gagal deploy ke ${id}:`, (err as Error).message);
      }),
    ),
  );
}

// Pasang semua plugin custom aktif milik user ke satu instance baru.
export async function deployActiveForUser(sessionId: string, userId: string): Promise<void> {
  const { pool } = await import('../db');
  // Verifikasi dulu: sessionId harus benar-benar milik userId. Tanpa cek ini satu bug
  // pemanggil bisa menanam plugin ke bot user lain.
  const { rows: owned } = await pool.query<{ id: string }>(
    'SELECT id FROM sessions WHERE id = $1 AND user_id = $2',
    [sessionId, userId],
  );
  if (!owned[0]) {
    console.warn(`[custom-plugin] skip deploy: session ${sessionId} bukan milik user ${userId}`);
    return;
  }
  const { rows } = await pool.query<{
    command: string;
    code: string;
    allow_domains: string[];
    fallback_text: string;
  }>(
    `SELECT command, code, allow_domains, fallback_text
     FROM custom_plugins WHERE user_id = $1 AND status = 'active'`,
    [userId],
  );
  for (const row of rows) {
    await deployToInstance(sessionId, {
      command: row.command,
      code: row.code,
      allowDomains: row.allow_domains,
      fallbackText: row.fallback_text,
    }).catch((err) => {
      console.error(`[custom-plugin] gagal deploy ${row.command} ke ${sessionId}:`, (err as Error).message);
    });
  }
}

export async function undeployFromInstances(sessionIds: string[], command: string): Promise<void> {
  await Promise.all(
    sessionIds.map((id) =>
      undeployFromInstance(id, command).catch(() => {
        // file mungkin sudah tidak ada
      }),
    ),
  );
}
