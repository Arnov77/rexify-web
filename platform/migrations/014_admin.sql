-- Penanda admin platform. Dipakai dashboard admin untuk membaca semua user,
-- transaksi, dan memicu sinkron status pembayaran dari Midtrans.
--
-- Admin tidak otomatis berarti plan tertentu: super admin (pemilik platform) tetap
-- memakai akun biasa yang kolom is_admin-nya di-set true secara manual.

ALTER TABLE users ADD COLUMN is_admin BOOLEAN NOT NULL DEFAULT false;

-- Cari admin dengan cepat tanpa memindai seluruh tabel.
CREATE INDEX IF NOT EXISTS idx_users_is_admin ON users (id) WHERE is_admin;
