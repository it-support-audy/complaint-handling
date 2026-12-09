# Complaint Hub

Aplikasi penanganan komplain pasien: catat komplain dari semua channel, tindak lanjuti bersama tim, pantau SLA, dan tutup kasus dengan data yang lengkap.

Topologi sistem: [docs/topology.png](docs/topology.png).

## Teknologi

- Next.js 16 (App Router, Server Actions), React 19, Tailwind CSS 4
- Auth.js v5: login email + kata sandi (bcrypt), sesi JWT
- Drizzle ORM dengan Postgres: Neon di Vercel, PGlite (Postgres tertanam) di lokal
- TipTap untuk editor kronologi

## Menjalankan di lokal

Tanpa `DATABASE_URL`, aplikasi memakai database tertanam di folder `.pglite`, jadi tidak perlu memasang apa pun.

```bash
cp .env.example .env.local   # isi AUTH_SECRET (npx auth secret) dan SEED_PASSWORD
npm install
npm run db:migrate           # membuat tabel
npm run db:seed:demo         # master data, admin, 10 pengguna demo, 12 komplain contoh
npm run dev                  # http://localhost:3000
```

Login memakai `SEED_ADMIN_EMAIL` dan `SEED_PASSWORD` dari `.env.local`. Pengguna demo (`annisa`, `theola`, `dewi`, `sari`, `septi`, `dio`, `hana`, `nadia`, `rina`, `rudi` `@complainthub.test`) memakai kata sandi yang sama. Untuk data awal tanpa contoh, pakai `npm run db:seed`.

Untuk mengulang dari nol: hentikan server, hapus folder `.pglite`, lalu jalankan lagi migrate dan seed.

## Deploy ke Vercel + Neon

1. Push repo ini ke GitHub, lalu impor sebagai project di Vercel.
2. Di project Vercel: Storage → Create Database → Neon (region Singapore). Vercel mengisi `DATABASE_URL` secara otomatis.
3. Tambahkan environment variable `AUTH_SECRET` (hasil `npx auth secret`).
4. Deploy. Script `vercel-build` menjalankan migrasi database lalu build.
5. Isi data awal sekali saja dari komputer lokal: salin `DATABASE_URL` Neon ke `.env.local`, isi `SEED_ADMIN_EMAIL` dan `SEED_PASSWORD`, lalu `npm run db:seed`. Setelah itu hapus lagi `DATABASE_URL` dari `.env.local` agar lokal kembali memakai PGlite.
6. Cloudflare: arahkan domain ke Vercel dengan proxy aktif dan SSL mode Full (strict).

## Hak akses

Setiap pengguna punya satu role. Role menentukan:

- Hak per menu (Lihat / Buat / Ubah / Hapus / Export / Approve). Approve pada Detail kasus berarti boleh menutup kasus. Export = tombol "Export semua (.xlsx)" di Dashboard, Pengguna, dan Cabang.
- Cakupan data komplain: kasus sendiri, cabang, area, atau semua cabang. Pengguna selalu bisa melihat kasus yang ia buat atau ia ikuti.
- Otomatis masuk ke setiap kasus baru dalam cakupannya (mis. Tim Patrel).
- "Data yang tampil" per menu (Dashboard, Kasus saya, Detail kasus): semua data dalam cakupan, atau data sendiri saja.

Kebijakan perusahaan (bisa dimatikan di Role & hak akses): **komplain terbuka hanya terlihat oleh orang yang di-assign**. Role pengecualian (bawaan: Head of Patrel, SPV Patrel, IT Admin) melihat semua kasus dalam cakupannya; role lain hanya melihat kasus terbuka yang ia ikuti, sedangkan kasus yang sudah ditutup mengikuti cakupan datanya.

Role bisa **diduplikat** (salinan untuk dimodifikasi) dan role bawaan bisa **dikembalikan ke default**.

Semua pemeriksaan dilakukan di server (`src/server/session.ts`); menu yang tidak diizinkan juga tidak ditampilkan.

## Struktur

```
src/app/(app)/        halaman setelah login: dashboard, my-cases, complaints, master
src/app/login/        halaman login
src/server/actions/   server actions (app, master data, komplain)
src/server/           sesi + hak akses, query, pembuatan kasus
src/db/               skema Drizzle, koneksi, migrasi, seed
src/lib/              aturan domain (SLA, skor), RBAC, taksonomi, rich text
src/i18n/             teks Indonesia dan Inggris
drizzle/              berkas migrasi SQL
```

## Perintah

| Perintah | Fungsi |
| --- | --- |
| `npm run dev` | server pengembangan |
| `npm run build` | build produksi |
| `npm run typecheck` / `npm run lint` | pemeriksaan kode |
| `npm run db:generate` | buat migrasi baru setelah mengubah `src/db/schema.ts` |
| `npm run db:migrate` | terapkan migrasi |
| `npm run db:seed` / `npm run db:seed:demo` | data awal / data awal + contoh |

## Aturan bisnis

- SLA (solusi / penyelesaian): Mild 1 / 7 hari, Hard 3 / 30 hari, Special Case 7 / 365 hari.
- Skor handling (maks. 100): kelengkapan 30, solusi tepat waktu 40, selesai tepat waktu 20, respon pasien positif 10.
- Nomor kasus: `CMP-<2 digit tahun>-<urut per tahun>`.
- Progress: Diterima → Direspons → Investigasi → Solusi dikirim → Ditutup. Hanya tim Patrel yang bisa memajukan progress (tidak bisa mundur), lewat kotak percakapan, sampai "Solusi dikirim", dan wajib memilih siapa yang menghubungi pasien. "Ditutup" hanya lewat Selesaikan kasus.
- Call out: undangan dengan pesan. Orang yang dipanggil tampil "dipanggil" dan baru menjadi anggota kasus setelah menekan **Gabung kasus**.
- Catat komplain: bila pasien masih punya kasus terbuka di cabang yang bisa diakses, laporan baru bisa **digabung ke kasus itu** alih-alih membuat kasus kedua.
- Selesaikan kasus: Sub-Treatment wajib bila treatment punya turunan; kategori root cause wajib. Nama dokter bisa dipilih dari nama yang pernah diisi.
- Dashboard: kartu "Komplain per sumber" bisa diatur per pengguna (ganti nama, isi berdasarkan sumber / kategori / tingkat / kata kunci, urutan, hapus, kembalikan default); klik kartu untuk daftar detail.
- Kasus saya: tab Semua tim / Kasus saya / Memanggil saya dengan jumlah komentar, serah terima wajib di "Perlu tindakan Anda", dan **FRT** (waktu balasan pertama) 30 hari: Cabang → Manajemen dan Manajemen → Cabang, per jabatan atau per orang; hanya orang pertama yang membalas yang dihitung.
- Lampiran: JPG/PNG/WEBP/PDF maks. 4 MB per file, 5 file per post, disimpan di database (tabel `attachments`) dan hanya bisa diunduh oleh yang boleh melihat kasusnya.
- +1 pada post (boost), bisa ditarik kembali.
- Peringatan tidak di kantor: pengguna dengan tanggal cuti (diisi di Pengguna) dan tim Patrel di hari Sabtu/Minggu (WIB) ditandai saat menugaskan dan di detail kasus.
- Catat komplain: opsi "Telepon balik hari ini sebelum 17:00" (pengingat di kasus sampai ada respons) dan panduan "Sampaikan sekarang".
- Kompensasi: Refund/deposit (no. invoice diisi manual) atau Voucher (diskon perawatan / kontrol gratis / scaling gratis). Approver menurut total: ≤ Rp 1 jt Area Manager cabang, ≤ Rp 5 jt Head of Patrel, di atasnya Management (CEO). Setelah disetujui diteruskan ke Finance (refund) atau Marketing (voucher), yang menandai selesai. Semua yang terlibat otomatis masuk ke kasus dan mendapat notifikasi.

## Belum termasuk (fase berikutnya)

Survei kepuasan, riwayat, Insights, Raport Clinic, Performance, knowledge base, Google Reviews, ringkasan AI, pembatasan percobaan login.
