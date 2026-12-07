import type { CommandCatalog, CommandEntry } from '../types/config';
import { getCommandCatalog } from './catalog';
import { isEntryAvailableForPlan, minPlanForEntry, planRank } from './plans';

// Sumber kebenaran gating command: config/plans.ts (minPlan per kategori + per file).
// Entry katalog boleh dipakai plan ini? Plugin `locked` (owner/rowner) dikunci flag sendiri.
export { isEntryAvailableForPlan };

// Set file per plan dihitung sekali per katalog; katalog baru = cache baru.
const fileSetCache = new WeakMap<CommandCatalog, Map<string, Set<string>>>();

// Dipakai saat menyaring `commands_disabled` dari client (anti-bypass request manual).
export function allowedFileSetForPlan(plan: string): Set<string> {
  const catalog = getCommandCatalog();
  let perPlan = fileSetCache.get(catalog);
  if (!perPlan) {
    perPlan = new Map();
    fileSetCache.set(catalog, perPlan);
  }

  const cached = perPlan.get(plan);
  if (cached) return cached;

  const files = new Set(
    catalog.commands
      .filter((entry: CommandEntry) => isEntryAvailableForPlan(plan, entry))
      .map((entry: CommandEntry) => entry.file),
  );
  perPlan.set(plan, files);
  return files;
}

// File yang wajib dimatikan untuk plan ini walau user tidak mematikannya:
// entry yang minPlan-nya di atas plan user. `locked` dikecualikan: mematikan plugin
// owner akan mengunci pemilik bot dari command-nya sendiri, dan core sudah
// menggating-nya lewat plugin.owner.
export function forcedDisabledFilesForPlan(plan: string): string[] {
  const rank = planRank(plan);
  return getCommandCatalog()
    .commands.filter(
      (entry: CommandEntry) => !entry.locked && rank < planRank(minPlanForEntry(entry)),
    )
    .map((entry: CommandEntry) => entry.file);
}
