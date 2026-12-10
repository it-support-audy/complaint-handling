# DESIGN — Complaint Hub (catatan navigasi)

Dokumen ringkas untuk pekerjaan tampilan. Token & gaya di aplikasi ini **sudah ada**
(`src/app/globals.css`, `@theme inline`) dan **tidak diubah** — perubahan terakhir hanya
memindahkan letak menu utama dari bar atas ke sisi kiri.

## Target pengguna
Staf Patient Relation & kepala cabang Audy Dental. Kerja di meja (desktop, banyak kolom data)
dan hampir separuh waktu memakai HP/tablet saat menerima komplain di klinik.

## Kesan yang dituju
Tenang, klinis, tepercaya (bukan "startup" yang ramai).

## Referensi gaya nyata
- Linear / Height — sidebar kiri tetap, konten sebagai fokus, tanpa dekorasi.
- Admin panel klinis (mis. SimplePractice) — netral, kontras tinggi untuk angka & status SLA.

## Design token (warisan, tidak diubah)
- Warna utama: `--color-brand #0b7f70` (+ `brand-dark #0b6b5d`, `brand-soft #e3f7f1`)
- Aksen/identitas: `--color-navy #1f2f6b`
- Netral: ink #1a2b33 · soft #3d5059 · muted #5b6b73 · canvas #f2f8f9 · line #e2eef0 · line-strong #d5e5e8 · chip #f0f5f6
- Status: mild #1b5e8a · hard #8a3f06 · special #a63a22 · warn #7a5200 · ok #0b6b5d (+ versi `-soft`)
- Font: Plus Jakarta Sans (satu keluarga, variable weight) — heading 800, body 400–600
- Skala teks: 13 / 14 / 15 / 16 / 22 (HP) / 28 px (heading halaman)
- Spasi: kelipatan 4 (px-3/3.5/4, gap-1/2.5/4/5, py-5/6)
- Radius: 10 (input), 12 (chip/nav), 18–20 (kartu/modal), full (tombol & pill)
- Bayangan: 0 1px 3px rgba(16,60,70,.06) untuk kartu; 0 10px 30px rgba(16,60,70,.18) untuk popover

## Keputusan navigasi (perubahan ini)
- ≥1024px (lg): sidebar tetap di kiri, `sticky top-0 h-screen w-[236px]` — sama seperti sebelumnya.
- <1024px: bar atas tipis (tinggi 56px) berisi tombol menu 44×44 + logo/brand; menu utama
  pindah ke **drawer kiri** (`w-[280px]`, max 84vw) dengan latar gelap, tutup lewat tombol ×,
  latar, `Esc`, atau pindah halaman; `body` dikunci saat terbuka; transisi 200 ms dan
  dinonaktifkan saat `prefers-reduced-motion`.
- Alasannya: menu 11 item sebelumnya dipaksa jadi satu baris yang bisa di-scroll ke samping di HP
  (item terakhir tak terlihat, sasaran sentuh tidak nyaman). Drawer = pola menu HP yang benar.
- Semua item tetap satu set ikon SVG (Lucide-style, `src/components/nav.tsx`); tidak ada emoji,
  tidak ada gradasi, warna tetap dari token.
