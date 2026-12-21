import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import Button from '../ui/Button';
import type { CommandCatalog, CommandEntry, CommandPreset } from '../../lib/types';

const PAGE_SIZE = 25;

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  pro: 'Pro',
  enterprise: 'Enterprise',
};

interface CommandListProps {
  catalog: CommandCatalog | null;
  loading: boolean;
  disabled: string[];
  plan: string | null;
  savingFile: string | null;
  presetBusy: string | null;
  refreshing: boolean;
  onToggle: (entry: CommandEntry, enabled: boolean) => void;
  onBulkToggle: (entries: CommandEntry[], enabled: boolean) => void;
  onApplyPreset: (preset: CommandPreset) => void;
  onRefresh: () => void;
}

const catalogDateFormat = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function formatGeneratedAt(value: string): string {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 'belum pernah' : catalogDateFormat.format(new Date(parsed));
}

function matchesQuery(entry: CommandEntry, query: string): boolean {
  if (!query) return true;
  const haystack = [entry.file, entry.category, ...entry.commands, ...entry.tags]
    .join(' ')
    .toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((token) => haystack.includes(token));
}

export default function CommandList({
  catalog,
  loading,
  disabled,
  plan,
  savingFile,
  presetBusy,
  refreshing,
  onToggle,
  onBulkToggle,
  onApplyPreset,
  onRefresh,
}: CommandListProps) {
  const searchId = useId();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') ?? '';
  const category = searchParams.get('cat') ?? 'all';
  const [pageParam, setPageParam] = useState(1);
  const page = Number(searchParams.get('page')) || pageParam;

  function updateParams(next: { q?: string; cat?: string; page?: number }) {
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        if (next.q !== undefined) {
          if (next.q) params.set('q', next.q);
          else params.delete('q');
        }
        if (next.cat !== undefined) {
          if (next.cat !== 'all') params.set('cat', next.cat);
          else params.delete('cat');
        }
        if (next.page !== undefined) {
          if (next.page > 1) params.set('page', String(next.page));
          else params.delete('page');
        }
        return params;
      },
      { replace: true },
    );
  }

  function setQuery(value: string): void {
    setPageParam(1);
    updateParams({ q: value, page: 1 });
  }

  function setCategory(value: string): void {
    setPageParam(1);
    updateParams({ cat: value, page: 1 });
  }

  function setPage(value: number): void {
    setPageParam(value);
    updateParams({ page: value });
  }

  const disabledSet = useMemo(() => new Set(disabled), [disabled]);

  const filtered = useMemo(() => {
    const list = catalog?.commands ?? [];
    const byCategory =
      category === 'all' ? list : list.filter((entry) => entry.category === category);
    return byCategory.filter((entry) => matchesQuery(entry, query.trim()));
  }, [catalog, category, query]);

  useEffect(() => {
    setPage(1);
  }, [query, category]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const visible = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const runnable = visible.filter((entry) => !entry.locked && entry.available);
  const allEnabledOnPage =
    runnable.length > 0 && runnable.every((entry) => !disabledSet.has(entry.file));

  const activeTotal = useMemo(() => {
    const list = (catalog?.commands ?? []).filter(
      (entry) => entry.commands.length > 0 && entry.available,
    );
    return list.filter((entry) => !disabledSet.has(entry.file)).length;
  }, [catalog, disabledSet]);

  const availableTotal = useMemo(
    () =>
      (catalog?.commands ?? []).filter(
        (entry) => entry.commands.length > 0 && entry.available,
      ).length,
    [catalog],
  );

  const runnableTotal = (catalog?.commands ?? []).filter((entry) => entry.commands.length > 0).length;
  const gatedTotal = Math.max(0, runnableTotal - availableTotal);

  const lockedCategories = useMemo(() => {
    const locked = new Set<string>();
    const catalogCommands = catalog?.commands ?? [];
    const byCategory = new Map<string, { anyAvailable: boolean }>();
    for (const entry of catalogCommands) {
      if (entry.locked) continue;
      const bucket = byCategory.get(entry.category) ?? { anyAvailable: false };
      if (entry.available) bucket.anyAvailable = true;
      byCategory.set(entry.category, bucket);
    }
    for (const [id, bucket] of byCategory) {
      if (!bucket.anyAvailable) locked.add(id);
    }
    return locked;
  }, [catalog]);

  if (loading) {
    return (
      <p className="caption" role="status">
        Memuat daftar command…
      </p>
    );
  }

  if (!catalog || catalog.commands.length === 0) {
    return (
      <p className="caption">
        Katalog command belum tersedia. Coba muat ulang sebentar lagi atau hubungi admin.
      </p>
    );
  }

  return (
    <div className="command-list">
      {(catalog.presets ?? []).length > 0 && (
        <div className="card command-presets-card">
          <div className="command-presets-card__head">
            <div>
              <p className="command-presets-card__title">Preset cepat</p>
              <p className="caption">
                {activeTotal}/{runnableTotal} command aktif · Katalog {formatGeneratedAt(catalog.generatedAt)}
              </p>
            </div>
            {catalog.canRefresh && (
              <Button variant="ghost" size="sm" loading={refreshing} onClick={onRefresh}>
                Muat ulang katalog
              </Button>
            )}
          </div>
          <div className="command-presets-grid" role="group" aria-label="Preset command">
            {(catalog.presets ?? []).map((preset) => (
              <button
                key={preset.id}
                type="button"
                className="command-preset-card"
                disabled={presetBusy !== null}
                onClick={() => onApplyPreset(preset)}
              >
                <span className="command-preset-card__label">
                  {presetBusy === preset.id ? 'Menerapkan…' : preset.label}
                </span>
                <span className="command-preset-card__desc">{preset.description}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="command-toolbar">
        <div className="command-toolbar__search">
          <label className="sr-only" htmlFor={searchId}>
            Cari command
          </label>
          <input
            id={searchId}
            className="input"
            type="search"
            placeholder="Cari command, file, atau tag…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <p className="command-toolbar__count caption">
          {filtered.length} ditemukan
        </p>
      </div>

      {!catalog.canRefresh && (catalog.presets ?? []).length === 0 && (
        <p className="caption">
          Katalog {formatGeneratedAt(catalog.generatedAt)} · {catalog.total} command. Diperbarui oleh admin.
        </p>
      )}

      {gatedTotal > 0 && (
        <p className="caption command-plan-note">
          Paket {plan ? (PLAN_LABELS[plan] ?? plan) : '-'} membuka {availableTotal} dari{' '}
          {runnableTotal} command.{' '}
          <Link to="/billing">Upgrade</Link> untuk membuka {gatedTotal} command lainnya.
        </p>
      )}

      <div className="command-filters" role="group" aria-label="Filter kategori">
        <button
          type="button"
          className={category === 'all' ? 'command-chip command-chip--active' : 'command-chip'}
          aria-pressed={category === 'all'}
          onClick={() => setCategory('all')}
        >
          Semua
        </button>
        {catalog.categories.map((item) => {
          const isLocked = lockedCategories.has(item.id);
          return (
            <button
              key={item.id}
              type="button"
              className={category === item.id ? 'command-chip command-chip--active' : 'command-chip'}
              aria-pressed={category === item.id}
              title={isLocked ? 'Terkunci — butuh paket lebih tinggi' : undefined}
              onClick={() => setCategory(item.id)}
            >
              {item.label}
              <span className="command-chip__count">{item.total}</span>
              {isLocked && (
                <span className="command-chip__lock" aria-label="terkunci">
                  🔒
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="command-bulk">
        <p className="caption">
          Halaman {safePage} dari {totalPages}
        </p>
        <Button
          variant="ghost"
          size="sm"
          disabled={runnable.length === 0 || presetBusy !== null}
          onClick={() => onBulkToggle(runnable, !allEnabledOnPage)}
        >
          {allEnabledOnPage ? 'Matikan semua di halaman ini' : 'Aktifkan semua di halaman ini'}
        </Button>
      </div>

      {visible.length === 0 ? (
        <div className="card">
          <p className="command-empty caption">Tidak ada command yang cocok.</p>
        </div>
      ) : (
        <div className="command-cards-grid">
          {visible.map((entry) => {
            const enabled = !disabledSet.has(entry.file);
            return (
              <div
                className={enabled ? 'command-card' : 'command-card command-card--off'}
                key={entry.file}
              >
                <div className="command-card__content">
                  <div className="command-card__pills">
                    {entry.commands.length === 0 ? (
                      <span className="command-pill mono">(event)</span>
                    ) : (
                      entry.commands.slice(0, 3).map((cmd) => (
                        <span className="command-pill mono" key={cmd}>
                          .{cmd}
                        </span>
                      ))
                    )}
                    {entry.commands.length > 3 && (
                      <span className="command-pill command-pill--more">
                        +{entry.commands.length - 3}
                      </span>
                    )}
                  </div>
                  <p className="command-card__meta">
                    <span
                      className={entry.available ? 'command-tag' : 'command-tag command-tag--locked'}
                    >
                      {entry.category}
                    </span>
                    {entry.locked && <span className="command-card__lock">🔒 Inti</span>}
                    {!entry.available && <span className="command-card__lock">Upgrade</span>}
                  </p>
                  <p className="command-card__file mono">{entry.file}</p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  aria-label={`${entry.commands[0] ?? entry.file} ${enabled ? 'aktif' : 'mati'}`}
                  className={enabled ? 'toggle toggle--on' : 'toggle'}
                  disabled={
                    entry.locked || !entry.available || savingFile === entry.file || presetBusy !== null
                  }
                  onClick={() => onToggle(entry, !enabled)}
                >
                  <span className="sr-only">{entry.commands[0] ?? entry.file}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="command-pagination">
          <Button
            variant="ghost"
            size="sm"
            disabled={safePage <= 1}
            onClick={() => setPage(Math.max(1, safePage - 1))}
          >
            Sebelumnya
          </Button>
          <span className="caption">
            Halaman {safePage} dari {totalPages}
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={safePage >= totalPages}
            onClick={() => setPage(Math.min(totalPages, safePage + 1))}
          >
            Berikutnya
          </Button>
        </div>
      )}
    </div>
  );
}
