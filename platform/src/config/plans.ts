export const PLAN_LIMITS = {
  free: { sessions: 1, trial_days: 7 },
  pro: { sessions: 2, duration_days: 30 },
  enterprise: { sessions: 5, duration_days: 30 },
} as const;

export type PlanName = keyof typeof PLAN_LIMITS;

export interface PlanSubject {
  plan: string;
  trial_ends_at: Date | string | null;
  plan_expires_at: Date | string | null;
}

function toTime(value: Date | string | null): number | null {
  if (!value) return null;
  const time = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

// free hidup selama trial_ends_at, pro/enterprise selama plan_expires_at (SPEC § Plan & Limits).
export function isAccessActive(user: PlanSubject): boolean {
  const now = Date.now();

  if (user.plan === 'free') {
    const trialEnds = toTime(user.trial_ends_at);
    return trialEnds !== null && trialEnds > now;
  }

  if (user.plan === 'pro' || user.plan === 'enterprise') {
    const planExpires = toTime(user.plan_expires_at);
    return planExpires !== null && planExpires > now;
  }

  return false;
}

export function sessionQuotaFor(plan: string): number {
  const limits = PLAN_LIMITS[plan as PlanName];
  return limits ? limits.sessions : 0;
}

// ===== Gating command: satu sumber kebenaran =====
// Setiap kategori & file punya plan minimum. Kategori tak dikenal default 'pro'
// (fail-closed: kategori baru tidak otomatis terbuka buat free — daftarkan di sini
// kalau memang gratis). Plan tak dikenal = free (fail closed juga).
export const PLAN_RANK: Record<PlanName, number> = {
  free: 0,
  pro: 1,
  enterprise: 2,
};

export function planRank(plan: string): number {
  return PLAN_RANK[plan as PlanName] ?? PLAN_RANK.free;
}

const CATEGORY_MIN_PLAN: Record<string, PlanName> = {
  // Gratis.
  group: 'free',
  info: 'free',
  tools: 'free',
  search: 'free',
  sticker: 'free',
  downloader: 'free',
  // Plugin jerexd premium.js/redeem.js gratis; fitur premiumnya digate per-file
  // lewat FILE_MIN_PLAN (plugin jerexd lain tinggal di kategori ai/tools/generator).
  premium: 'free',
  games: 'free',
  game: 'free',
  rpg: 'free',
  'mini-app': 'free',
  fun: 'free',
  generator: 'free',
  // Berbayar.
  ai: 'pro',
  manga: 'pro',
  sewa: 'pro',
  // Khusus paket tertinggi (behavior lama: hanya enterprise yang membuka ini).
  rpg2: 'enterprise',
  lainnya: 'enterprise',
  // Plugin owner dikunci flag `locked`, bukan lewat plan; enterprise saja demi aman.
  owner: 'enterprise',
};

// File → plan minimum: fitur premium di dalam kategori gratis (jerexd & lainnya).
export const FILE_MIN_PLAN: Record<string, PlanName> = {
  // Render preset Alight Motion lewat worker GPU sewaan: setiap job memakai
  // saldo BTC Clore, jadi tidak boleh terbuka untuk free/trial.
  'plugins/tools/render.js': 'pro',
  'plugins/ai/img2video.js': 'pro',
  'plugins/ai/suno.js': 'pro',
  'plugins/ai/vclone.js': 'pro',
  'plugins/generator/viuprem.js': 'pro',
  'plugins/tools/ambulk.js': 'pro',
  'plugins/tools/amgen.js': 'pro',
  'plugins/tools/cekevo.js': 'pro',
  'plugins/tools/cekmb.js': 'pro',
  'plugins/tools/cekprime.js': 'pro',
  'plugins/tools/gemini-plus.js': 'pro',
  'plugins/tools/reactch.js': 'pro',
};

export function categoryMinPlanFor(category: string): PlanName {
  return CATEGORY_MIN_PLAN[category] ?? 'pro';
}

export function minPlanForEntry(entry: { category: string; file: string }): PlanName {
  return FILE_MIN_PLAN[entry.file] ?? categoryMinPlanFor(entry.category);
}

export function isEntryAvailableForPlan(plan: string, entry: { category: string; file: string }): boolean {
  return planRank(plan) >= planRank(minPlanForEntry(entry));
}