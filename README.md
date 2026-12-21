# PEQM-Portal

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

### 1. Persiapan (sekali saja)

1. Pastikan `main` di GitHub sudah berisi versi yang mau dirilis. Vercel men-deploy production dari branch `main`.
2. Di Vercel: **Add New → Project → Import** repo `complaint-handling`. Framework terdeteksi otomatis (Next.js); build command biarkan default (Vercel memakai script `vercel-build`).
3. Di project Vercel: **Storage → Create Database → Neon**, lalu catat region-nya (database production saat ini di **us-east-1**), lalu hubungkan ke environment Production (dan Preview bila perlu). Vercel mengisi `DATABASE_URL` secara otomatis.
4. Region fungsi (`"regions"` di `vercel.json`) harus sama dengan region database: sekarang `iad1` untuk Neon us-east-1. Bila database dipindah ke Singapura, ganti ke `sin1`.

### 2. Environment variable (Settings → Environment Variables, scope Production)

| Nama | Wajib | Isi |
| --- | --- | --- |
| `DATABASE_URL` | Ya | Diisi otomatis oleh integrasi Neon (connection string *pooled*). |
| `AUTH_SECRET` | Ya | String acak dari `npx auth secret`. Bedakan antara Preview dan Production. Mengganti nilai ini membuat semua user harus login ulang. |
| `CRON_SECRET` | Disarankan | String acak panjang (mis. `openssl rand -hex 32`). Tanpa ini pengingat SLA harian tidak jalan. |
| `ANTHROPIC_API_KEY` | Opsional | Untuk ringkasan kasus AI. Kosong = fitur disembunyikan. |
| `ANTHROPIC_MODEL` | Opsional | Model untuk ringkasan (default `claude-opus-5-5`). |
| `LOGIN_IP_HEADER` | Opsional | Isi `cf-connecting-ip` bila domain lewat proxy Cloudflare. Kosong = memakai `x-forwarded-for` dari Vercel. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Opsional | Email ke anggota kasus (kasus baru / ditambahkan ke kasus). Untuk Amazon SES: host `email-smtp.<region>.amazonaws.com`, port 587, kredensial dari *SES → SMTP settings* (bukan IAM access key), pengirim dari identitas yang sudah diverifikasi. Kosongkan `SMTP_HOST` = tanpa email. |
| `GOOGLE_CHAT_WEBHOOK_URL` | Opsional | Ping juga dikirim ke satu Space Google Chat lewat incoming webhook (Space › Apps & integrations › Webhooks). Isi `APP_URL` agar pesannya bertautan. Kosong = ping hanya di Pings aplikasi. |
| `APP_URL` | Ya bila email aktif | Alamat publik aplikasi (mis. `https://complaints.example.com`) untuk tautan di email. |

Jangan isi `SEED_PASSWORD`, `SEED_ADMIN_EMAIL`, `ALLOW_DEMO_SEED`, atau `PGLITE_DIR` di Vercel: semuanya hanya untuk lokal.

### 3. Deploy pertama

1. Klik **Deploy** (atau push ke `main`). Script `vercel-build` menjalankan `npm run db:migrate` lalu `next build`, jadi tabel dan index dibuat otomatis di Neon.
2. Isi data awal **sekali saja** dari komputer lokal:
   - Salin `DATABASE_URL` Production dari Vercel ke `.env.local`, lalu isi `SEED_ADMIN_EMAIL` (email admin sungguhan) dan `SEED_PASSWORD` (kata sandi kuat, sementara).
   - Jalankan `npm run db:seed` (**tanpa** `--demo`; seed demo sengaja ditolak bila `DATABASE_URL` terisi karena semua user demo berbagi satu kata sandi).
   - Hapus lagi `DATABASE_URL` dan `SEED_PASSWORD` dari `.env.local` agar lokal kembali memakai PGlite.
3. Login sebagai admin, **ganti kata sandi** lewat menu profil, lalu buat user, cabang, dan taksonomi lewat menu Master data.

### 4. Cek setelah deploy

- Buka `/login` dan login sebagai admin; buka Dashboard, Kasus saya, Riwayat, Insight, dan coba satu **Export (.xlsx)**.
- Catat satu komplain uji, unggah satu lampiran (JPG/PNG/PDF ≤ 4 MB), lalu tutup atau hapus kasus uji itu.
- Cek header keamanan: `curl -sI https://<domain>/login` harus memuat `content-security-policy`, `strict-transport-security`, dan `x-frame-options: DENY`.
- **Settings → Cron Jobs**: job `/api/cron/sla` (setiap hari 01.00 UTC = 08.00 WIB) terdaftar. Tombol *Run* bisa dipakai untuk uji; tanpa `CRON_SECRET` job menjawab 401.
- **Logs** di Vercel: tidak ada error 500 berulang.

### 5. Domain (Cloudflare)

Tambahkan domain di **Settings → Domains**, lalu di Cloudflare arahkan DNS ke Vercel. Bila proxy (awan oranye) aktif, pakai SSL mode **Full (strict)** dan isi `LOGIN_IP_HEADER=cf-connecting-ip`, agar batas percobaan login dihitung per IP pengunjung, bukan per IP Cloudflare.

### 6. Update dan rollback

- Setiap push ke `main` = deploy production baru; migrasi baru di `drizzle/` ikut dijalankan otomatis. Branch lain mendapat Preview deployment (pakai database Preview/branch Neon, bukan Production).
- Rollback kode: **Deployments → pilih deploy sebelumnya → Promote to Production**. Catatan: migrasi database tidak ikut di-rollback, jadi buat migrasi yang aman untuk kode lama (menambah kolom/index, bukan menghapus).
- Backup: Neon menyimpan riwayat (point-in-time restore) sesuai paket; untuk salinan manual gunakan `pg_dump` dengan connection string *unpooled* (`DATABASE_URL_UNPOOLED`).

### Email lewat Amazon SES

1. Di konsol Amazon SES (pilih satu region, mis. `ap-southeast-1`), verifikasi **domain** pengirim (Verified identities › Create identity › Domain) dan aktifkan Easy DKIM; tambahkan record DNS yang diberikan (CNAME DKIM). Tambahkan juga SPF/DMARC domain bila belum ada.
2. Ajukan **production access** (Account dashboard › Request production access). Selama masih di sandbox, SES hanya mau mengirim ke alamat yang juga sudah diverifikasi dan maksimal 1 email/detik.
3. Buat **SMTP credentials** (SMTP settings › Create SMTP credentials). Ini berbeda dari access key IAM; simpan username dan password-nya.
4. Isi environment variable di Vercel: `SMTP_HOST=email-smtp.<region>.amazonaws.com`, `SMTP_PORT=587`, `SMTP_USER` dan `SMTP_PASS` dari langkah 3, `SMTP_FROM="PEQM-Portal <noreply@domain-anda>"` (alamat di domain yang diverifikasi), dan `APP_URL` (alamat publik aplikasi). Redeploy.
5. Uji: catat komplain dan tambahkan satu orang; bila email tidak sampai, lihat log fungsi di Vercel (`[mail] ... failed`).

## Hak akses

Setiap pengguna punya satu role. Role menentukan:

- Hak per menu (Lihat / Buat / Ubah / Hapus / Export / Approve). Approve pada Detail kasus berarti boleh menutup kasus. Export = tombol "Export semua (.xlsx)" di Dashboard, Pengguna, dan Cabang.
- Hak per kartu di dalam menu: klik "kartu" di samping nama menu untuk mengatur tiap kartunya (baris └). Kartu hanya berlaku kalau menunya boleh dilihat. Daftar menu dan kartu ada di `MODULES` (`src/lib/rbac.ts`). Catat komplain, Pengguna, dan Cabang tidak dipecah karena isinya satu form / satu tabel.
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
- **Integrasi Google** (Master data, menu dan kartunya punya hak akses sendiri, bawaan IT Admin): tempel kredensial, tes koneksi, lalu sambungkan untuk Google Chat (webhook ping; dipakai lebih dulu daripada `GOOGLE_CHAT_WEBHOOK_URL`), Places API (API key; tes mencari Place ID) dan Business Profile API (OAuth client + tombol *Hubungkan dengan Google* di domain HTTPS, atau refresh token dari OAuth Playground di alamat IP). Kredensial disimpan terenkripsi (AES-GCM, kunci dari `AUTH_SECRET`; bila `AUTH_SECRET` diganti, kredensial harus ditempel ulang), hanya 4 karakter terakhir yang ditampilkan, dan setiap perubahan dicatat di audit log. Sinkron ulasan / rating belum dibuat; halaman ini baru menyiapkan sambungannya.
- **Ping seseorang**: dari popover Pings (avatar pilihan cepat + tombol Ping) atau dari Detail kasus. Ping boleh tanpa kasus (pesan wajib) atau tentang kasus (yang belum di kasus diajak bergabung). Semua ping masuk ke Pings penerima; halaman `/pings` berisi semua notifikasi dan ping terkirim (sudah/belum dilihat). Bila `GOOGLE_CHAT_WEBHOOK_URL` diisi, ping juga diposting ke Space Google Chat (ping per kasus dalam satu thread). Webhook hanya bisa @mention dengan **ID numerik Google Chat** (bukan email), jadi isi *Google Chat user ID* di menu Pengguna; tanpa ID nama ditulis tebal tanpa mention. Teks `<…>` dari pengguna dinetralkan agar tidak bisa mem-mention semua orang.
- Kompensasi: Refund/deposit (no. invoice diisi manual) atau Voucher (diskon perawatan / kontrol gratis / scaling gratis). Approver menurut total: ≤ Rp 1 jt Area Manager cabang, ≤ Rp 5 jt Head of Patrel, di atasnya Management (CEO). Setelah disetujui diteruskan ke Finance (refund) atau Marketing (voucher), yang menandai selesai. Semua yang terlibat otomatis masuk ke kasus dan mendapat notifikasi.

## Menu data (Fase 2)

- **Riwayat komplain**: semua kasus dengan filter dokter, spesialis, domain, unit, cabang, dan periode; grafik per bulan, kategori, penangan, dan treatment; export .xlsx / .csv sesuai filter.
- **Hasil survei**: jawaban Google Form diimport per bulan dari CSV (Google Sheets › File › Download › CSV; kolom dicocokkan dengan judul pertanyaan, pakai template). Rekap per cabang (merah bila rata-rata < 4,80; Appointment dan Pembayaran hanya untuk klinik Luxury), tag apresiasi/masukan, nama yang disebut, dan **Jadikan komplain** untuk skor ≤ 3 (membuka form Catat komplain yang sudah terisi; jawaban survei ditautkan ke kasus yang dibuat). Google Sheet bisa disambungkan sekali untuk semua cabang (kolom Cabang) atau satu link per cabang. Filter tahun → bulan (bisa banyak) → cabang (bisa banyak). Tim cabang hanya melihat skor dan komentar (tanpa kontak pasien).
- **Google Reviews**: review diimport dari CSV atau dicatat manual (ID yang sama dilewati). Bintang 1–3 dengan ulasan bisa otomatis jadi komplain; **Jadikan komplain** membuka form Catat komplain yang sudah terisi. Target: setiap review buruk diimbangi 10 review baik di bulan yang sama. Balasan disimpan di aplikasi lalu ditempel manual di Google Maps; acknowledge (RCP + nama yang disebut), apresiasi, dan status Unidentified.
- **Raport Clinic**: PSI per cabang = skor link survei (35%) + responden positif (45%) + skor handling (20%), lalu poin 40 / 30 / 20 / 0. Target link survei diisi di Cabang; Patrel mengisi (ketik atau import) jumlah pasien yang merespons, dan responden positif = (jumlah pasien − total komplain cabang) ÷ jumlah pasien. Tombol kirim notifikasi ke SPV/PIC/AM, dan papan peringkat SPV.
- **Insight**: tren komplain, SLA, isu berulang + root cause, PSI per spesialis, komplain per treatment, apresiasi & masukan, Source of Awareness, NPS, pelanggaran SOP harga (input / import hanya oleh tim Patrel, di Insight), dan daftar refund/voucher (export). Filter tanggal: hari ini, kemarin, minggu lalu, 7 / 30 hari terakhir, bulan ini, bulan lalu, 3 / 12 bulan sebelumnya, tahun ini, semua waktu, rentang tanggal, rentang relatif, dan pengecualian hari / bulan (ikut ke export).
- **Patrel's Performance**: skor handling per anggota Patrel, catatan SPV, laporan harian siap tempel ke WhatsApp, input jumlah survei per hari, verifikasi taksonomi kasus yang ditutup (tombol **Ubah** untuk memperbaiki unit, taksonomi, dan siapa yang merespons tanpa membuka kasus).
- **Basis pengetahuan**: SOP, template balasan, script telepon, kebijakan, dan file; artikel bisa disematkan ke papan pengumuman.
- **Profil**: ganti kata sandi sendiri (kata sandi lama yang salah ikut dihitung di pembatasan login), hari libur mingguan dan cuti per pengguna (dipakai untuk peringatan tidak di kantor) serta kontak darurat yang ditampilkan di peringatan.

Integrasi Google Form dan Google Business Profile **belum tersambung lewat API**; datanya masuk lewat import CSV atau input manual.

## Keamanan & otomasi (Fase 3)

- **Pembatasan percobaan login**: 5 kali gagal untuk satu email dalam 15 menit, atau 30 kali gagal dari satu IP, mengunci login selama 15 menit (dicatat di audit log `login.locked`). Berlaku juga untuk panggilan langsung ke endpoint Auth.js. Login berhasil menghapus hitungan email itu; admin yang mengganti kata sandi pengguna di menu Pengguna juga membuka kuncinya.
- **Ringkasan AI kasus** (opsional, aktif bila `ANTHROPIC_API_KEY` diisi): tombol di Detail kasus meringkas kronologi, percakapan, kompensasi, dan penyelesaian lewat Claude API (model bawaan `claude-opus-5-5`, ganti dengan `ANTHROPIC_MODEL`). Nama, telepon, No. MR, dan email pasien diganti placeholder sebelum dikirim; nama staf tetap dikirim. Hasil disimpan per kasus dan diberi tanda bila ada post baru sesudahnya.
- **Pengingat SLA** (opsional, aktif bila `CRON_SECRET` diisi): Vercel Cron memanggil `/api/cron/sla` tiap hari pukul 08.00 WIB (`vercel.json`). Anggota kasus dan pemilik mendapat notifikasi in-app bila SLA solusi / penyelesaian tinggal < 24 jam atau terlewat, dan bila janji telepon balik terlewat. Tiap jenis pengingat dikirim sekali per kasus. Paket Vercel Hobby hanya boleh cron harian; di Pro jadwalnya bisa dibuat per jam.

## Belum termasuk

Sinkron otomatis Google Form / Google Business Profile dan CIS (sengaja dilewati; data masuk lewat import CSV atau input manual).
