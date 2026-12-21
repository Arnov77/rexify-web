import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconCheck, IconClose, IconCopy, IconTerminalOutline } from '../icons';
import { getToken } from '../../lib/api';
import { parseAnsi, sliceSpans, stripAnsi, type AnsiSpan } from '../../lib/ansi';

const MAX_LINES = 500;
const TRIM_COUNT = 100;
// Ambang longgar (36px) agar touch scroll di mobile tidak gampang memutus sticky-bottom.
const BOTTOM_THRESHOLD_PX = 36;

interface ConsolePanelProps {
  sessionId: string;
  onClose: () => void;
}

type LogLevel = 'ALL' | 'INFO' | 'OK' | 'GRUP' | 'ERROR';

interface LogEntry {
  key: number;
  isError: boolean;
  level: Exclude<LogLevel, 'ALL'>;
  time: string | null;
  spans: AnsiSpan[];
  plainText: string;
}

type ConnectionState = 'connecting' | 'open' | 'closed';

const sessionCache = new Map<string, LogEntry[]>();

const TIME_RE =
  /^(?:\[ERR\]\s*)?(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?|\d{2}:\d{2}:\d{2})\s*[:\-|]?\s*/;

const FILTER_OPTIONS: { key: LogLevel; label: string }[] = [
  { key: 'ALL', label: 'Semua' },
  { key: 'INFO', label: 'INFO' },
  { key: 'OK', label: 'OK' },
  { key: 'GRUP', label: 'GRUP' },
  { key: 'ERROR', label: 'ERROR' },
];

function detectLevel(plain: string, isError: boolean): Exclude<LogLevel, 'ALL'> {
  if (isError) return 'ERROR';
  const upper = plain.toUpperCase();
  if (upper.includes(' ERROR ') || upper.includes('[ERROR]') || upper.includes('FAIL')) return 'ERROR';
  if (upper.includes('GRUP') || upper.includes('GROUP')) return 'GRUP';
  if (upper.includes(' OK ') || upper.includes('[OK]') || upper.includes('TERHUBUNG')) return 'OK';
  return 'INFO';
}

function buildEntry(key: number, line: string): LogEntry {
  const plain = stripAnsi(line);
  const match = TIME_RE.exec(plain);
  const offset = match ? match[0].length : 0;
  const isError = plain.trimStart().startsWith('[ERR]');

  return {
    key,
    isError,
    level: detectLevel(plain, isError),
    time: match?.[1] ?? null,
    spans: sliceSpans(parseAnsi(line), offset),
    plainText: plain,
  };
}

export default function ConsolePanel({ sessionId, onClose }: ConsolePanelProps) {
  const [entries, setEntries] = useState<LogEntry[]>(() => sessionCache.get(sessionId) ?? []);
  const [status, setStatus] = useState<ConnectionState>('connecting');
  const [levelFilter, setLevelFilter] = useState<LogLevel>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [unseenCount, setUnseenCount] = useState(0);
  const [copied, setCopied] = useState(false);

  const historyUsed = useRef(sessionCache.has(sessionId));
  const bodyRef = useRef<HTMLDivElement>(null);
  const nextKey = useRef(1);
  // false ketika user scroll ke atas membaca log lama: posisi scroll JANGAN dipaksa lompat.
  const stickToBottom = useRef(true);
  const prevLengthRef = useRef(entries.length);

  const pushLines = useCallback((lines: string[], replace = false) => {
    setEntries((current) => {
      const added = lines.map((line) => buildEntry(nextKey.current++, line));
      const next = replace ? added : [...current, ...added];

      if (next.length <= MAX_LINES) return next;
      return next.slice(next.length - (MAX_LINES - TRIM_COUNT));
    });
  }, []);

  const clear = useCallback(() => {
    setEntries([]);
    setUnseenCount(0);
    stickToBottom.current = true;
    prevLengthRef.current = 0;
  }, []);

  const scrollToBottom = useCallback((smooth = true) => {
    const body = bodyRef.current;
    if (!body) return;
    body.scrollTo({
      top: body.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
    stickToBottom.current = true;
    setUnseenCount(0);
  }, []);

  const copyLogs = useCallback(() => {
    const text = entries.map((e) => e.plainText).join('\n');
    const markCopied = () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(markCopied).catch(() => fallbackCopy(text, markCopied));
    } else {
      fallbackCopy(text, markCopied);
    }
  }, [entries]);

  function fallbackCopy(text: string, done: () => void): void {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      done();
    } catch {
      // ignore
    }
    ta.remove();
  }

  function handleScroll(): void {
    const body = bodyRef.current;
    if (!body) return;
    const isAtBottom =
      body.scrollTop + body.clientHeight >= body.scrollHeight - BOTTOM_THRESHOLD_PX;
    stickToBottom.current = isAtBottom;
    if (isAtBottom && unseenCount > 0) {
      setUnseenCount(0);
    }
  }

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setStatus('closed');
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const socket = new WebSocket(
      `${protocol}://${window.location.host}/api/ws/logs/${sessionId}`,
      [`bearer.${token}`],
    );

    socket.onopen = () => setStatus('open');
    socket.onclose = () => setStatus('closed');
    socket.onerror = () => setStatus('closed');

    socket.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as {
          type?: string;
          lines?: string[];
          data?: string;
        };

        if (payload.type === 'history' && Array.isArray(payload.lines)) {
          if (historyUsed.current) return;
          historyUsed.current = true;
          pushLines(payload.lines, true);
          return;
        }
        if (payload.type === 'line' && typeof payload.data === 'string') {
          pushLines([payload.data]);
        }
      } catch {
        // abaikan frame non-JSON
      }
    };

    return () => socket.close();
  }, [sessionId, pushLines]);

  useEffect(() => {
    const body = bodyRef.current;
    const added = entries.length - prevLengthRef.current;
    prevLengthRef.current = entries.length;

    if (!body) return;
    if (stickToBottom.current) {
      body.scrollTop = body.scrollHeight;
      if (unseenCount !== 0) setUnseenCount(0);
    } else if (added > 0) {
      setUnseenCount((count) => count + added);
    }
  }, [entries, unseenCount]);

  useEffect(() => {
    sessionCache.set(sessionId, entries);
  }, [entries, sessionId]);

  const filteredEntries = useMemo(() => {
    const needle = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (levelFilter !== 'ALL' && entry.level !== levelFilter) return false;
      if (needle && !entry.plainText.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [entries, levelFilter, searchQuery]);

  const errorCount = entries.reduce(
    (count, entry) => (entry.isError && entry.time ? count + 1 : count),
    0,
  );

  return (
    <section className="console-panel" aria-label="Console log bot">
      <div className="console-panel__accent" aria-hidden="true" />
      <header className="console-panel__header">
        <div className="console-panel__title-group">
          <span className="console-panel__title">
            <IconTerminalOutline size={14} />
            Console
          </span>
          <span
            className={
              status === 'open'
                ? 'console-status console-status--on'
                : 'console-status console-status--off'
            }
          >
            <span className="console-status__dot" aria-hidden="true" />
            {status === 'open' ? 'Terhubung' : status === 'connecting' ? 'Menghubungkan…' : 'Terputus'}
          </span>
        </div>

        <div className="console-panel__actions">
          {entries.length > 0 && (
            <button type="button" className="console-panel__btn" onClick={copyLogs}>
              {copied ? <IconCheck size={12} /> : <IconCopy size={12} />}
              {copied ? 'Disalin' : 'Salin'}
            </button>
          )}
          <button type="button" className="console-panel__btn" onClick={clear}>
            Bersihkan
          </button>
          <button
            type="button"
            className="console-panel__btn console-panel__btn--icon"
            onClick={onClose}
            aria-label="Tutup console"
          >
            <IconClose size={14} />
          </button>
        </div>
      </header>

      <div className="console-panel__filterbar">
        <div className="console-panel__chips" role="group" aria-label="Filter level log">
          {FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.key}
              type="button"
              className={
                levelFilter === opt.key
                  ? 'console-chip console-chip--active'
                  : 'console-chip'
              }
              aria-pressed={levelFilter === opt.key}
              onClick={() => setLevelFilter(opt.key)}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <input
          type="search"
          className="console-panel__search"
          placeholder="Cari log…"
          aria-label="Cari log"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
        />
      </div>

      <div className="console-panel__viewport">
        <div className="console-panel__body" ref={bodyRef} onScroll={handleScroll}>
          {filteredEntries.length === 0 ? (
            <p className="console-panel__empty">
              {entries.length === 0 ? 'Belum ada log.' : 'Tidak ada log yang cocok dengan filter.'}
            </p>
          ) : (
            filteredEntries.map((entry) => (
              <span
                key={entry.key}
                className={entry.isError ? 'console-line console-line--error' : 'console-line'}
              >
                {entry.isError && <span className="console-line__badge">ERR</span>}
                {entry.time && <span className="console-line__time">{entry.time}</span>}
                {entry.spans.map((span, index) => (
                  <span
                    key={index}
                    className={span.className || undefined}
                    style={
                      span.color || span.background
                        ? { color: span.color ?? undefined, background: span.background ?? undefined }
                        : undefined
                    }
                  >
                    {span.text}
                  </span>
                ))}
              </span>
            ))
          )}
        </div>

        {unseenCount > 0 && (
          <button
            type="button"
            className="console-jump-btn"
            onClick={() => scrollToBottom(true)}
            aria-label={`Lihat ${unseenCount} log baru di bawah`}
          >
            ↓ {unseenCount} log baru
          </button>
        )}
      </div>

      <footer className="console-panel__footer">
        <span>{entries.length} baris</span>
        {errorCount > 0 && (
          <>
            <span aria-hidden="true">·</span>
            <span className="console-panel__error-count">{errorCount} error</span>
          </>
        )}
        <span className="console-panel__scroll-hint">
          {unseenCount > 0 ? 'Scroll terkunci' : 'Auto-scroll aktif'}
        </span>
      </footer>
    </section>
  );
}
