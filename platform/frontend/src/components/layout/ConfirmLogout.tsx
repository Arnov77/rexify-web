import { useState, type ReactNode } from 'react';
import ConfirmDialog from '../ui/ConfirmDialog';

interface ConfirmLogoutProps {
  onLogout: () => void;
  className: string;
  title?: string;
  'aria-label'?: string;
  children: ReactNode;
}

// Tombol logout dengan konfirmasi: satu tap di bottom nav tidak langsung mengakhiri sesi.
export default function ConfirmLogout({
  onLogout,
  className,
  title,
  'aria-label': ariaLabel,
  children,
}: ConfirmLogoutProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => setOpen(true)}
        title={title}
        aria-label={ariaLabel}
      >
        {children}
      </button>

      <ConfirmDialog
        open={open}
        title="Keluar dari Rexify?"
        description="Sesi login di perangkat ini diakhiri. Kamu perlu masuk lagi untuk mengelola bot."
        confirmLabel="Keluar"
        onConfirm={() => {
          setOpen(false);
          onLogout();
        }}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
