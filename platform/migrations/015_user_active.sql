-- Penanda akun aktif/nonaktif. Akun nonaktif tidak bisa login (token_version
-- dinaikkan saat dinonaktifkan, sehingga semua JWT lama langsung tidak berlaku)
-- dan semua bot miliknya dihentikan. Data tetap utuh agar bisa diaktifkan kembali.

ALTER TABLE users ADD COLUMN is_active BOOLEAN NOT NULL DEFAULT true;
