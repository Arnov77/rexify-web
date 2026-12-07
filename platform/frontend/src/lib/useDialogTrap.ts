import { useEffect, useRef, type Ref } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

interface UseDialogTrapOptions {
  // Ref objek (bukan callback): elemen yang difokuskan saat dialog terbuka.
  initialFocus?: { current: HTMLElement | null };
}

// Focus trap + Escape + scroll-lock untuk dialog. Pasang ref hasilnya di elemen
// dialog (bukan overlay). Fokus awal: initialFocus, kalau tidak ada fokuskan
// container-nya sendiri (beri tabIndex={-1}).
export function useDialogTrap<T extends HTMLElement = HTMLDivElement>(
  onClose: () => void,
  options: UseDialogTrapOptions = {},
): Ref<T> {
  const containerRef = useRef<T | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const initialFocusRef = useRef(options.initialFocus);
  initialFocusRef.current = options.initialFocus;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const initial = initialFocusRef.current?.current;
    (initial ?? container).focus();

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function handleKey(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !container) return;

      const items = Array.from(
        container.querySelectorAll<HTMLElement>(FOCUSABLE),
      ).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;
      const inside = active !== null && container.contains(active);

      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', handleKey);
    };
  }, []);

  // React 18 typings: cast MutableRefObject → Ref<T> agar langsung bisa dipakai ref JSX.
  return containerRef as Ref<T>;
}

// Tutup dialog saat overlay (area di luar kartu) diklik.
export function overlayClose(event: React.MouseEvent, onClose: () => void): void {
  if (event.target === event.currentTarget) onClose();
}
