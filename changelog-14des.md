# Update Rexify — 14 Desember 2026

Ringkasan perubahan yang barusan masuk. Command baru ditandai `baru`, yang diperbaiki ditandai `fix`.

---

## `baru` .mlbb — kartu Mobile Legends

Generator kartu ala highlight MLBB. Nggak perlu hafal nama item atau hero — nama panjang, singkat, atau typo ringan tetap dikenali.

```
.mlbb hero=khufra kda=12/2/8 level=15 medal=gold mode=RANKED
```

Tanpa argumen bakal munculin cara pakai lengkap. Beberapa hal yang perlu diketahui:

- **Item selalu 6 slot.** Kalau lu isi kurang dari 6, sisanya dilengkapi otomatis. Lebih dari 6 dipotong. Item gak diisi = ambil build komunitas hero itu.
- **KDA kosong = acak** yang masuk akal. Template kosong juga acak dari 3 pilihan.
- **Gak perlu hafal slug.** `Wan Wan`, `wanwan`, `berserker` — semuanya diterima.

```
.mlbb hero=wanwan
.mlbb hero=fanny items="Tough Boots,Malefic Roar"
.mlbb list hero
.mlbb cari item boot
```

Opsi: `template` `level` `mode` `medal` `title` `highlight` `skin` `timestamp`.

---

## `baru` .autotiktok — download otomatis

Nyalain/tidur mode auto-download di grup. Begitu ada yang nempel link TikTok, video langsung dikirim **tanpa perlu prefix `.tt`**.

```
.autotiktok
```

Per grup, bukan per chat pribadi. Nggak ada argumen on/off — command yang sama buat menyalakan dan mematikan.

---

## `fix` mute sekarang ada durasi

Sebelumnya mute cuma bisa permanen tanpa keterangan. Sekarang:

```
.mute @Jamal 2d
.mute @Jamal 12h spam link
.mute @Jamal lifetime
.unmute @Jamal
```

- **Durasi:** `30d` `12h` `45m` `1d12h` `lifetime`
- **Alasan opsional** — boleh diisi, boleh nggak. Ditulis setelah durasi.
- **Auto-unmute** pas durasi habis. Pesan user yang di-mute dihapus otomatis bot di grup itu.
- `.mute list` buat lihat siapa aja yang lagi di-mute.

Catatan: kalau bot belum jadi admin grup, pesan belum bisa dihapus. Reply-nya bakal ngasih tahu itu.

---

## `fix` sticker & uploader

Uploader gambar sempat bermasalah karena layanan temp-hosting yang kita pakai (catbox, tmpfiles, uguu) mati bersamaan. Sekarang rantainya sudah diperbaiki dan ada jalur cadangan, jadi `.smeme`, `.brat`, `.qc`, `.vclone`, `.img2video` kembali normal.

---

## Masih dikerjakan

- **View-once (`.rvo`)** — belum bisa. WhatsApp cuma mengirim placeholder kosong ke sesi Web, dan isinya nggak pernah sampai ke bot. Ini batasan dari sisi WhatsApp, bukan bug yang bisa ditambal cepat. Nanti dicoba lagi kalau library-nya update.

---

Kalau ada yang error, kirim screenshot + nama command-nya. Log pesan masuk sekarang tercatat lengkap, jadi lebih cepat dilacak.
