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

> **Docker + PGlite:** container berjalan sebagai user `node` (uid 1000) dan memakai bind mount `./.pglite`.
> Jalankan migrasi/seed dalam keadaan container berhenti, lalu pastikan pemiliknya tetap uid 1000:
> `docker compose stop && npm run db:migrate && chown -R 1000:1000 .pglite && docker compose up -d`.
> Kalau `.pglite` berisi file milik root (mis. `pg_logical/replorigin_checkpoint`), PGlite gagal start
> dan semua query gagal (`Permission denied` / `Aborted()`).

## Deploy ke Vercel + Neon

1. Push repo ini ke GitHub, lalu impor sebagai project di Vercel.
2. Di project Vercel: Storage → Create Database → Neon (region Singapore). Vercel mengisi `DATABASE_URL` secara otomatis.
3. Tambahkan environment variable `AUTH_SECRET` (hasil `npx auth secret`).
4. Deploy. Script `vercel-build` menjalankan migrasi database lalu build.
5. Opsional: `ANTHROPIC_API_KEY` (ringkasan AI), `CRON_SECRET` (pengingat SLA, isi string acak panjang), `LOGIN_IP_HEADER=cf-connecting-ip` bila di belakang Cloudflare, dan `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` / `APP_URL` untuk email ke anggota kasus. Lihat `.env.example`.
6. Isi data awal sekali saja dari komputer lokal: salin `DATABASE_URL` Neon ke `.env.local`, isi `SEED_ADMIN_EMAIL` dan `SEED_PASSWORD`, lalu `npm run db:seed`. Setelah itu hapus lagi `DATABASE_URL` dari `.env.local` agar lokal kembali memakai PGlite.
7. Cloudflare: arahkan domain ke Vercel dengan proxy aktif dan SSL mode Full (strict).

### Email lewat Amazon SES

1. Di konsol Amazon SES (pilih satu region, mis. `ap-southeast-1`), verifikasi **domain** pengirim (Verified identities › Create identity › Domain) dan aktifkan Easy DKIM; tambahkan record DNS yang diberikan (CNAME DKIM). Tambahkan juga SPF/DMARC domain bila belum ada.
2. Ajukan **production access** (Account dashboard › Request production access). Selama masih di sandbox, SES hanya mau mengirim ke alamat yang juga sudah diverifikasi dan maksimal 1 email/detik.
3. Buat **SMTP credentials** (SMTP settings › Create SMTP credentials). Ini berbeda dari access key IAM; simpan username dan password-nya.
4. Isi environment variable di Vercel: `SMTP_HOST=email-smtp.<region>.amazonaws.com`, `SMTP_PORT=587`, `SMTP_USER` dan `SMTP_PASS` dari langkah 3, `SMTP_FROM="Patient Complaint Hub <noreply@domain-anda>"` (alamat di domain yang diverifikasi), dan `APP_URL` (alamat publik aplikasi). Redeploy.
5. Uji: catat komplain dan tambahkan satu orang; bila email tidak sampai, lihat log fungsi di Vercel (`[mail] ... failed`).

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
src/app/(app)/        halaman setelah login: dashboard, my-cases, complaints, master,
                      history, surveys, reviews, raport, insights, performance, kb, profile
src/app/login/        halaman login
src/server/actions/   server actions (app, master data, komplain)
src/server/           sesi + hak akses, query, pembuatan kasus
src/db/               skema Drizzle, koneksi, migrasi, seed
src/lib/              aturan domain (SLA, skor, PSI, survei, review), RBAC, taksonomi, CSV, periode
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
- Skor handling (maks. 100): kecepatan solusi 40 (tanggal solusi ≤ tanggal lapor + Mild 1 / Hard 3 / Special 7 hari), feedback pasien positif 10, kelengkapan 30, selesai tepat waktu 20. Hanya Head of Patrel yang bisa mengubah skor kasus yang sudah ditutup (wajib alasan, tercatat di kasus dan audit log).
- Kanal komplain di form: Patient Relation, Google Review, On The Spot, Media Sosial, Others. Kanal lama (email, survei) tetap tampil di data lama.
- Pasien bisa dicatat "belum teridentifikasi / anonim"; kasusnya diberi tanda dan bisa dilengkapi lewat **Identifikasi pasien** di Detail kasus. **Ubah info kasus** (nama/telepon/No. MR pasien, cabang, tanggal perawatan, kanal, kategori, prioritas, klasifikasi) tercatat di percakapan dan audit log; batas selesai dihitung ulang bila klasifikasi berubah.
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
- Catat komplain: opsi "Telepon balik hari ini sebelum 17:00" (pengingat di kasus sampai ada respons). Tanggal perawatan tidak boleh lewat hari ini.
- Email (opsional, aktif bila `SMTP_HOST` dan `SMTP_FROM` diisi): orang yang ditambahkan ke kasus baru atau dipanggil ke kasus mendapat email berisi kode kasus, cabang, dan tautan ke kasus (`APP_URL`). Email dikirim setelah respons, satu per orang secara berurutan; kegagalan SMTP hanya dicatat di log (per alamat) dan tidak menggagalkan pembuatan kasus.
- Kompensasi: Refund/deposit (no. invoice diisi manual) atau Voucher (diskon perawatan / kontrol gratis / scaling gratis). Approver menurut total: ≤ Rp 1 jt Area Manager cabang, ≤ Rp 5 jt Head of Patrel, di atasnya Management (CEO). Setelah disetujui diteruskan ke Finance (refund) atau Marketing (voucher), yang menandai selesai. Semua yang terlibat otomatis masuk ke kasus dan mendapat notifikasi.

## Menu data (Fase 2)

- **Riwayat komplain**: semua kasus dengan filter dokter, spesialis, domain, unit, cabang, dan periode; grafik per bulan, kategori, penangan, dan treatment; export .xlsx / .csv sesuai filter.
- **Hasil survei**: jawaban Google Form diimport per bulan dari CSV (Google Sheets › File › Download › CSV; kolom dicocokkan dengan judul pertanyaan, pakai template). Rekap per cabang (merah bila rata-rata < 4,80; Appointment dan Pembayaran hanya untuk klinik Luxury), tag apresiasi/masukan, nama yang disebut, dan **Jadikan komplain** untuk skor ≤ 3 (membuka form Catat komplain yang sudah terisi; jawaban survei ditautkan ke kasus yang dibuat). Google Sheet bisa disambungkan sekali untuk semua cabang (kolom Cabang) atau satu link per cabang. Filter tahun → bulan (bisa banyak) → cabang (bisa banyak). Tim cabang hanya melihat skor dan komentar (tanpa kontak pasien).
- **Google Reviews**: review diimport dari CSV atau dicatat manual (ID yang sama dilewati). Bintang 1–3 dengan ulasan bisa otomatis jadi komplain; **Jadikan komplain** membuka form Catat komplain yang sudah terisi. Target: setiap review buruk diimbangi 10 review baik di bulan yang sama. Balasan disimpan di aplikasi lalu ditempel manual di Google Maps; acknowledge (RCP + nama yang disebut), apresiasi, dan status Unidentified.
- **Raport Clinic**: PSI per cabang = skor link survei (35%) + responden positif (45%) + skor handling (20%), lalu poin 40 / 30 / 20 / 0. Target link survei diisi di Cabang; responden positif bisa diketik Patrel. Tombol kirim notifikasi ke SPV/PIC/AM, dan papan peringkat SPV.
- **Insight**: tren komplain, SLA, isu berulang + root cause, PSI per spesialis, komplain per treatment, apresiasi & masukan, Source of Awareness, NPS, pelanggaran SOP harga (input / import hanya oleh tim Patrel, di Insight), dan daftar refund/voucher (export). Periode: satu bulan, 3 bulan terakhir, tahun ini, semua waktu, atau rentang bulan.
- **Patrel's Performance**: skor handling per anggota Patrel, catatan SPV, laporan harian siap tempel ke WhatsApp, input jumlah survei per hari, verifikasi taksonomi kasus yang ditutup (tombol **Ubah** untuk memperbaiki unit, taksonomi, dan siapa yang merespons tanpa membuka kasus), dan daftar pelanggaran SOP harga.
- **Basis pengetahuan**: SOP, template balasan, script telepon, kebijakan, dan file; artikel bisa disematkan ke papan pengumuman.
- **Profil**: ganti kata sandi sendiri (kata sandi lama yang salah ikut dihitung di pembatasan login), hari libur mingguan dan cuti per pengguna (dipakai untuk peringatan tidak di kantor) serta kontak darurat yang ditampilkan di peringatan.

Integrasi Google Form dan Google Business Profile **belum tersambung lewat API**; datanya masuk lewat import CSV atau input manual.

## Keamanan & otomasi (Fase 3)

- **Pembatasan percobaan login**: 5 kali gagal untuk satu email dalam 15 menit, atau 30 kali gagal dari satu IP, mengunci login selama 15 menit (dicatat di audit log `login.locked`). Berlaku juga untuk panggilan langsung ke endpoint Auth.js. Login berhasil menghapus hitungan email itu; admin yang mengganti kata sandi pengguna di menu Pengguna juga membuka kuncinya.
- **Ringkasan AI kasus** (opsional, aktif bila `ANTHROPIC_API_KEY` diisi): tombol di Detail kasus meringkas kronologi, percakapan, kompensasi, dan penyelesaian lewat Claude API (model bawaan `claude-opus-5-5`, ganti dengan `ANTHROPIC_MODEL`). Nama, telepon, No. MR, dan email pasien diganti placeholder sebelum dikirim; nama staf tetap dikirim. Hasil disimpan per kasus dan diberi tanda bila ada post baru sesudahnya.
- **Pengingat SLA** (opsional, aktif bila `CRON_SECRET` diisi): Vercel Cron memanggil `/api/cron/sla` tiap hari pukul 08.00 WIB (`vercel.json`). Anggota kasus dan pemilik mendapat notifikasi in-app bila SLA solusi / penyelesaian tinggal < 24 jam atau terlewat, dan bila janji telepon balik terlewat. Tiap jenis pengingat dikirim sekali per kasus. Paket Vercel Hobby hanya boleh cron harian; di Pro jadwalnya bisa dibuat per jam.

## Belum termasuk

Sinkron otomatis Google Form / Google Business Profile dan CIS (sengaja dilewati; data masuk lewat import CSV atau input manual).
