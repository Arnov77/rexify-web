// Flag + kuota AI Plugin Builder — satu sumber untuk routes & /api/me.
export const PLUGIN_QUOTA: Record<string, number> = { free: 0, pro: 3, enterprise: 15 };

export function pluginBuilderEnabled(): boolean {
  return (process.env.PLUGIN_BUILDER ?? 'off') === 'on';
}

export function pluginQuotaFor(plan: string): number {
  return PLUGIN_QUOTA[plan] ?? 0;
}

// Ekstrak hostname murni dari input user (bisa "data.bmkg.go.id",
// "https://data.bmkg.go.id/DataMKG/...", atau "*.bmkg.go.id").
export function normalizeDomain(raw: string): string {
  const trimmed = String(raw ?? '').trim().toLowerCase().replace(/^\*\./, '');
  if (!trimmed) return '';
  try {
    const withProto = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
    return new URL(withProto).hostname.toLowerCase().replace(/\.$/, '');
  } catch {
    return trimmed.split('/')[0].split(':')[0].replace(/\.$/, '');
  }
}

export function normalizeDomains(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  for (const item of list) {
    const host = normalizeDomain(String(item ?? ''));
    if (host && !seen.has(host)) {
      seen.add(host);
      if (seen.size >= 5) break;
    }
  }
  return [...seen];
}
