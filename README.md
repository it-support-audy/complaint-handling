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
| `CRON_SECRET` | Disarankan | String acak panjang (mis. `openssl rand -hex 32`). Tanpa ini pengingat SLA harian dan sinkron harian Google Reviews tidak jalan. |
| `ANTHROPIC_API_KEY` | Opsional | Untuk ringkasan kasus AI. Kosong = fitur disembunyikan. |
| `ANTHROPIC_MODEL` | Opsional | Model untuk ringkasan (default `claude-opus-5-5`). |
| `LOGIN_IP_HEADER` | Opsional | Isi `cf-connecting-ip` bila domain lewat proxy Cloudflare. Kosong = memakai `x-forwarded-for` dari Vercel. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Opsional | Email ke anggota kasus (kasus baru / ditambahkan ke kasus). Untuk Amazon SES: host `email-smtp.<region>.amazonaws.com`, port 587, kredensial dari *SES → SMTP settings* (bukan IAM access key), pengirim dari identitas yang sudah diverifikasi. Kosongkan `SMTP_HOST` = tanpa email. |
| `GOOGLE_CHAT_WEBHOOK_URL` | Opsional | Ping juga dikirim ke satu Space Google Chat lewat incoming webhook (Space › Apps & integrations › Webhooks). Isi `APP_URL` agar pesannya bertautan. Kosong = ping hanya di Pings aplikasi. |
| `AUDY_INTAKE_API_KEY` | Opsional | Kunci untuk API tiket dari Audy AI Medical (`POST /api/tickets/intake`). Kosong = API mati (503). Lihat bagian [API tiket dari Audy AI Medical](#api-tiket-dari-audy-ai-medical). |
| `AUDY_INTAKE_FALLBACK_BRANCH` | Opsional | Kode cabang (Master data → Cabang) untuk tiket Audy yang `clinic_code`-nya tidak dikenal. Kosong = tiket seperti itu ditolak 422. |
| `APP_URL` | Ya bila email aktif atau akun Google disambungkan | Alamat publik aplikasi (mis. `https://complaints.example.com`) untuk tautan di email dan alamat redirect Google OAuth (ulasan, Drive, Sheets). Kosong = tombol penyambungan akun Google nonaktif. |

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
- Cakupan data komplain: kasus sendiri, cabang, area, atau semua cabang. Cakupan “Kasus sendiri” dan “Cabang” memakai cabang yang diisi di Pengguna; tanpa cabang, pengguna tidak punya akses cabang mana pun (ditandai “Belum ada cabang”). Pengguna selalu bisa melihat kasus yang ia buat atau ia ikuti.
- Otomatis masuk ke setiap kasus baru dalam cakupannya (mis. SPV Patrel), dengan dua pengecualian: role **Patrel** hanya masuk ke kasus cabang yang ditugaskan kepadanya (Pengguna › Cabang), dan **Head of Patrel** serta **Asisten Manajer** hanya masuk ke kasus Hard / Special atau prioritas Critical / High.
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
| `npm test` | tes otomatis (database PGlite di memori, tidak menyentuh `.pglite` atau Neon) |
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
- Catat komplain: peringatan tepat di bawah data pasien bila orang itu **sudah punya kasus, berjalan maupun selesai**, juga bila ia tercatat sebagai pasien lain dengan No. MR, no. HP (0812… = +62812…), atau nama yang sama (`src/server/patient-cases.ts`). Berlaku untuk pasien terdaftar, pasien baru, belum teridentifikasi, dan komplain dari survei / Google Review. Nama sama dengan No. MR berbeda dianggap orang lain. Yang ditampilkan hanya nomor kasus, cabang, tanggal, status, dan nama pasien. Kasus yang masih berjalan di cabang yang bisa diakses bisa **digabung** (ringkasan, kronologi, lampiran, dan tautan survei/review ikut); tidak ada yang diblokir.
- Selesaikan kasus: Sub-Treatment wajib bila treatment punya turunan; kategori root cause wajib. Nama dokter bisa dipilih dari nama yang pernah diisi.
- Dashboard: kartu "Komplain per sumber" bisa diatur per pengguna (ganti nama, isi berdasarkan sumber / kategori / tingkat / kata kunci, urutan, hapus, kembalikan default); klik kartu untuk daftar detail.
- Kasus saya: tab Semua tim / Kasus saya / Memanggil saya dengan jumlah komentar, serah terima wajib di "Perlu tindakan Anda", dan **FRT** (waktu balasan pertama) 30 hari: Cabang → Manajemen dan Manajemen → Cabang, per jabatan atau per orang; hanya orang pertama yang membalas yang dihitung. Di Kasus saya, dua kartu arah itu hanya tampil untuk IT Admin, Patrel, Asisten Manajer, Head of Patrel, dan SPV Patrel (`canSeeReplyFlows` di `src/lib/rbac.ts`); role lain dan role baru tidak melihatnya.
- Lampiran: JPG/PNG/WEBP/PDF maks. 4 MB per file, 5 file per post, disimpan di database (tabel `attachments`), atau di **Google Drive** bila tersambung (lihat di bawah), dan hanya bisa diunduh oleh yang boleh melihat kasusnya.
- Video: MP4/WEBM/MOV maks. 50 MB per file, dikirim bertahap (potongan 3 MB lewat `/api/attachments/video`) ke Google Drive, jadi perlu Drive tersambung — tanpa Drive, upload video dinonaktifkan. Diputar langsung di kasus lewat pemutar bawaan (`/api/attachments/[id]`, mendukung permintaan Range untuk seek); jenisnya dibaca dari byte awal file.
- Lampiran di Google Drive (`src/server/drive.ts`; Master data › Integrasi Google › Google Drive): file masuk ke database dulu, lalu dipindah ke folder *PEQM-Portal - Lampiran komplain* di akun yang tersambung setelah kasusnya tersimpan; salinan di database dihapus hanya bila checksum dari Google cocok. Yang gagal dicoba lagi saat upload berikutnya dan lewat cron harian `/api/cron/sla`. File yang diunggah sebelum Drive tersambung dipindah lewat tombol **Pindahkan**. File dibuka lewat aplikasi (`/api/attachments/[id]`) dengan pemeriksaan akses yang sama; tidak ada tautan publik. Menghapus kasus juga menghapus filenya di Drive (yang gagal dicatat di audit log, `drive_delete_failed`). Memakai OAuth client yang sama dengan Google Business Profile dan scope `drive.file`, jadi aplikasi hanya melihat file buatannya sendiri dan folder yang dipilihkan untuknya. **Shared Drive:** tombol *Simpan di Shared Drive* membuka pemilih folder Google (`trigger_onepick` di layar izin, tanpa API key; butuh *Google Picker API* aktif). Portal mencoba menulis dan menghapus satu file tes sebelum memakai folder itu; file baru langsung ke sana, dan file di folder lama dipindah lewat *Pindahkan file lama* atau cron harian (ID file tidak berubah, jadi tetap bisa dibuka). Folder portal yang diseret sendiri ke Shared Drive juga dikenali setelah *Tes koneksi*. Bila folder di Shared Drive tidak bisa dibuka, file menunggu di database dan tidak pernah dialihkan ke My Drive. Hapus permanen di Shared Drive butuh peran Pengelola; tanpa itu file masuk ke sampah Shared Drive (kosong otomatis setelah 30 hari). Jangan menghapus atau mengganti OAuth client itu, dan jangan menghapus file langsung di Drive: aplikasi tidak bisa membukanya lagi.
- +1 pada post (boost), bisa ditarik kembali.
- Peringatan tidak di kantor: pengguna dengan tanggal cuti (diisi di Pengguna) dan tim Patrel di hari Sabtu/Minggu (WIB) ditandai saat menugaskan dan di detail kasus.
- Catat komplain: isian bebas "Janji telepon balik ke pasien" (tampil di kasus sampai ada respons; tanpa pengingat terlambat otomatis). Tanggal perawatan tidak boleh lewat hari ini.
- Email (opsional, aktif bila `SMTP_HOST` dan `SMTP_FROM` diisi): orang yang ditambahkan ke kasus baru atau dipanggil ke kasus mendapat email berisi kode kasus, cabang, dan tautan ke kasus (`APP_URL`). Email dikirim setelah respons, satu per orang secara berurutan; kegagalan SMTP hanya dicatat di log (per alamat) dan tidak menggagalkan pembuatan kasus.
- **Integrasi Google** (Master data, menu dan kartunya punya hak akses sendiri, bawaan IT Admin): tempel kredensial, tes koneksi, lalu sambungkan untuk Google Chat (webhook ping; dipakai lebih dulu daripada `GOOGLE_CHAT_WEBHOOK_URL`), Places API (API key; tes mencari Place ID) dan Business Profile API (OAuth client + tombol *Hubungkan dengan Google* di domain HTTPS, atau refresh token dari OAuth Playground di alamat IP). Kredensial disimpan terenkripsi (AES-GCM, kunci dari `AUTH_SECRET`; bila `AUTH_SECRET` diganti, kredensial harus ditempel ulang), hanya 4 karakter terakhir yang ditampilkan, dan setiap perubahan dicatat di audit log. Di bagian **Lokasi Google → Cabang**, lokasi yang namanya sama persis dengan cabang (atau *store code*-nya = kode cabang) dipasangkan otomatis; sisanya dipilih dan disimpan admin.
- **Ping seseorang**: dari popover Pings (avatar pilihan cepat + tombol Ping) atau dari Detail kasus. Ping boleh tanpa kasus (pesan wajib) atau tentang kasus (yang belum di kasus diajak bergabung). Semua ping masuk ke Pings penerima; halaman `/pings` berisi semua notifikasi dan ping terkirim (sudah/belum dilihat). Bila `GOOGLE_CHAT_WEBHOOK_URL` diisi, ping juga diposting ke Space Google Chat (ping per kasus dalam satu thread). Webhook hanya bisa @mention dengan **ID numerik Google Chat** (bukan email), jadi isi *Google Chat user ID* di menu Pengguna; tanpa ID nama ditulis tebal tanpa mention. Teks `<…>` dari pengguna dinetralkan agar tidak bisa mem-mention semua orang.
- Kompensasi: Refund/deposit (no. invoice diisi manual) atau Voucher (diskon perawatan / kontrol gratis / scaling gratis). Approver menurut total: ≤ Rp 1 jt Area Manager cabang, ≤ Rp 5 jt Head of Patrel, di atasnya Management (CEO); level lebih tinggi boleh, level lebih rendah ditolak server, dan pengaju tidak bisa menyetujui pengajuannya sendiri. Setelah disetujui diteruskan ke Finance (refund) atau Marketing (voucher), yang menandai selesai. Semua yang terlibat otomatis masuk ke kasus dan mendapat notifikasi.

## Menu data (Fase 2)

- **Riwayat komplain**: kasus yang sudah selesai **dan** diverifikasi SPV Patrel, dengan filter tanggal, dokter, spesialis, kategori, unit, dan cabang; kolom **Klasifikasi komplain** (Mild / Hard / Special Case / Unobjective / Unidentified). Komplain unobjective ada di daftar terpisah dan tidak dihitung di grafik, Dashboard, Insight, Raport Clinic, dan jumlah komplain di laporan harian. Tombol **Hapus** (hanya role IT Admin) menghapus kasus permanen beserta isinya; nomornya tidak dipakai lagi dan penghapusan dicatat di audit log; grafik per bulan, kategori, penangan, dan treatment; export .xlsx / .csv sesuai filter.
- **Hasil survei**: jawaban Google Form dari spreadsheet yang tersambung (lihat di bawah) atau CSV (Google Sheets › File › Download › CSV; kolom dicocokkan dengan judul pertanyaan, pakai template). **Bulan setiap jawaban mengikuti Timestamp-nya (WIB)**, bukan nama sheet atau file, jadi satu file boleh berisi setahun (`/api/surveys/import`, dikirim terkompresi, maks. 100.000 baris). Jawaban yang sudah ada dikenali dari cabang + waktu dan tidak masuk dua kali; baris tanpa Timestamp dilewati. Format tanggal Amerika (12/28/2026) dikenali dari seluruh kolom. Rekap per cabang (merah bila rata-rata < 4,80; Appointment dan Pembayaran hanya untuk klinik Luxury), tag apresiasi/masukan, nama yang disebut, dan **Jadikan komplain** untuk skor ≤ 3 (membuka form Catat komplain yang sudah terisi; jawaban survei ditautkan ke kasus yang dibuat). Rata-rata tidak menghitung skor Patient Relation (sama seperti Summary di spreadsheet). Filter tanggal, dokter, spesialis, user handling, dan cabang (bisa banyak). Tim cabang hanya melihat skor dan komentar (tanpa kontak pasien).
- **Spreadsheet survei** (`src/server/survey-workbook.ts`, `src/lib/survey-tabs.ts`): satu spreadsheet berisi satu sheet per cabang untuk satu bulan, misalnya *Kuningan (Desember 2026)*, atau untuk setahun, misalnya *Kuningan* atau *Kuningan 2026*; boleh beberapa spreadsheet sekaligus. Dibaca dengan akun Google dari Master data › Integrasi Google › Google Sheets (scope `spreadsheets.readonly`, OAuth client yang sama dengan Google Business Profile), jadi tidak perlu dibagikan ke publik. Bulan mengikuti Timestamp tiap jawaban, jadi bisa sedikit berbeda dari Summary, yang menghitung per sheet; bulan di nama sheet hanya menentukan sheet mana yang masih perlu dibaca ulang. Sheet setahun dibaca setiap kali, tetapi setelah semuanya tersimpan hanya jawaban sejak bulan lalu yang dibandingkan; *Sinkron sekarang* membandingkan semuanya. Cabang dicocokkan lewat nama, bukan kode (`KRW` di sheet adalah Karawang, di aplikasi Karawaci); nama lama sudah dikenali, sisanya dipilih sekali di halaman Hasil survei. Jawaban dikenali dari cabang + waktu isi, jadi tidak pernah masuk dua kali, termasuk yang dulu diimport dari CSV. **Jawaban yang sudah masuk tidak pernah dihapus oleh sinkron**: memutus koneksi, menghapus spreadsheet, atau menghapus baris hanya menghentikan pengambilan. Label dari sheet mengisi yang masih kosong; label dari aplikasi tidak ditimpa. Otomatis membaca bulan ini dan bulan lalu (halaman dibuka, atau cron harian `/api/cron/sla`); **Sinkron sekarang** membaca ulang semua bulan.
- Google Sheet tunggal lewat link publik masih bisa: satu untuk semua cabang (kolom Cabang) atau satu link per cabang.
- **Google Reviews**: review diimport dari CSV atau dicatat manual (ID yang sama dilewati). Bintang 1–3 dengan ulasan bisa otomatis jadi komplain; **Jadikan komplain** membuka form Catat komplain yang sudah terisi. Target: setiap review buruk diimbangi 10 review baik di bulan yang sama. **Kirim ke Google** (setelah konfirmasi) menampilkan balasan di Google Maps atas nama cabang; untuk cabang yang belum tersambung, balasan disimpan di aplikasi lalu ditempel manual; acknowledge (RCP + nama yang disebut), apresiasi, dan status Unidentified.
- **Sinkron Google Reviews** (`src/server/review-sync.ts`, aktif setelah Google Business Profile tersambung): ulasan tiap lokasi yang sudah dipasangkan ke cabang masuk otomatis saat halaman Google Reviews dibuka (bila sinkron terakhir > 30 menit), lewat tombol **Sinkron sekarang**, dan tiap hari sekitar pukul 05.00 WIB lewat Vercel Cron (`/api/cron/reviews`, butuh `CRON_SECRET`). Sinkron pertama membaca sampai 1 Januari tahun lalu; berikutnya hanya 60 hari terakhir, termasuk ulasan yang diubah dan balasan yang dibuat di Google Maps. Jumlah ulasan dan rating di Google per cabang ikut diperbarui. Sinkron tidak mengirim apa pun ke Google dan tidak membuat komplain otomatis. Ulasan yang pernah diimport dari CSV dikenali (nama, bintang, awal teks, tanggal ± 1 hari) dan tidak digandakan; import CSV melewati cabang yang sudah tersinkron. Di Google Cloud harus aktif: *My Business Account Management API*, *My Business Business Information API*, dan *Google My Business API* (yang terakhir untuk membaca dan membalas ulasan; tidak ikut diperiksa oleh Tes koneksi).
- **Balasan ke Google** (`src/server/review-reply.ts`): sebelum mengirim, ulasannya dibaca dulu; kalau di Google sudah ada balasan lain, balasan itu dimuat dan tidak ditimpa. Status *Sudah dibalas* baru muncul setelah Google menerima balasannya. Balasan yang ditolak moderasi Google ditandai saat sinkron berikutnya dan bisa dikirim ulang; balasan yang hanya tersimpan di aplikasi ditandai *Belum terkirim ke Google* dan tidak pernah dikirim otomatis. Setiap pengiriman dicatat di audit log. Yang boleh membalas: role dengan hak *Ubah* di kartu Daftar review. Lokasinya harus terverifikasi di Google Business Profile.
- **Raport Clinic**: PSI per cabang = skor link survei (35%) + kepuasan pasien (45%) + skor handling (20%), lalu poin 40 / 30 / 20 / 0. Target link survei diisi di Cabang; **kepuasan pasien = (respon − komplain) ÷ respon**. Patrel mengisi respon (pasien yang merespons) per bulan: diketik, atau diimport dari Excel/CSV perhitungan kepuasan pasien (`src/lib/raport-file.ts`: kolom Cabang dan Respon, nama cabang di file dicocokkan dengan nama di portal; komplain di file hanya dibandingkan, yang dihitung tetap dari portal). Tombol kirim notifikasi ke SPV/PIC/AM, dan papan peringkat SPV.
- **Insight**: tren komplain, SLA, isu berulang + root cause, PSI per spesialis, komplain per treatment, apresiasi & masukan, Source of Awareness, NPS, pelanggaran SOP harga (input / import hanya oleh tim Patrel, di Insight), dan daftar refund/voucher (export). Filter tanggal (sama di Dashboard, Hasil survei, Google Reviews, Riwayat komplain, Patrel's Performance; di Raport Clinic per bulan penuh): hari ini, kemarin, minggu lalu, 7 / 30 hari terakhir, bulan ini, bulan lalu, 3 / 12 bulan sebelumnya, tahun ini, semua waktu, rentang tanggal, rentang relatif, dan pengecualian hari / bulan (ikut ke export).
- **Patrel's Performance**: skor handling per anggota Patrel, catatan SPV, laporan harian siap tempel ke WhatsApp, input jumlah survei per hari, verifikasi kasus yang ditutup: setelah tim menekan **Selesaikan kasus**, kasus menunggu di sini (atau di halaman kasusnya) sampai diverifikasi, lalu masuk ke Riwayat komplain. Tombol **Ubah** memperbaiki laporan penutupan tanpa membuka kasus. Yang boleh memverifikasi: role dengan hak *Ubah* di kartu ini (bawaan: SPV Patrel, Head of Patrel, Asisten Manajer).
- **Basis pengetahuan**: SOP, template balasan, script telepon, kebijakan, dan file; artikel bisa disematkan ke papan pengumuman.
- **Profil**: ganti kata sandi sendiri (kata sandi lama yang salah ikut dihitung di pembatasan login), hari libur mingguan dan cuti per pengguna (dipakai untuk peringatan tidak di kantor) serta kontak darurat yang ditampilkan di peringatan.

Google Form dibaca lewat Google Sheet yang disambungkan atau import CSV. Google Business Profile tersambung lewat API untuk membaca dan membalas ulasan.

## Keamanan & otomasi (Fase 3)

- **Pembatasan percobaan login**: 5 kali gagal untuk satu email dalam 15 menit, atau 30 kali gagal dari satu IP, mengunci login selama 15 menit (dicatat di audit log `login.locked`). Berlaku juga untuk panggilan langsung ke endpoint Auth.js. Login berhasil menghapus hitungan email itu; admin yang mengganti kata sandi pengguna di menu Pengguna juga membuka kuncinya.
- **Keluar otomatis**: 3 jam tanpa aktivitas (mouse, ketikan, sentuhan; dihitung bersama untuk semua tab) mengakhiri sesi, juga bila browser ditutup atau laptop tidur. Batasnya ada di `src/lib/idle.ts`. Setiap login berlaku paling lama 12 jam, seaktif apa pun.
- **Sesi**: terikat pada kata sandi (`src/server/session-stamp.ts`). Kata sandi yang diganti sendiri atau direset admin langsung mengakhiri semua sesi lama; perangkat yang dipakai mengganti kata sandi tetap masuk. Akun yang dinonaktifkan langsung keluar.
- **Lampiran**: jenis file dibaca dari isinya, bukan dari namanya (`src/lib/file-type.ts`). Kebijakan CSP untuk file ada di `next.config.ts`, karena header di sana menggantikan header dari route.
- **Log server**: error ditulis lewat `logError` (`src/server/log.ts`), tanpa nilai data pasien.
- **Ringkasan AI kasus** (opsional, aktif bila `ANTHROPIC_API_KEY` diisi): tombol di Detail kasus meringkas kronologi, percakapan, kompensasi, dan penyelesaian lewat Claude API (model bawaan `claude-opus-5-5`, ganti dengan `ANTHROPIC_MODEL`). Nama, telepon, No. MR, dan email pasien diganti placeholder sebelum dikirim; nama staf tetap dikirim. Hasil disimpan per kasus dan diberi tanda bila ada post baru sesudahnya.
- **Pengingat SLA** (opsional, aktif bila `CRON_SECRET` diisi): Vercel Cron memanggil `/api/cron/sla` tiap hari pukul 08.00 WIB (`vercel.json`). Anggota kasus dan pemilik mendapat notifikasi in-app bila SLA solusi / penyelesaian tinggal < 24 jam atau terlewat, dan bila janji telepon balik terlewat. Tiap jenis pengingat dikirim sekali per kasus. Paket Vercel Hobby hanya boleh cron harian; di Pro jadwalnya bisa dibuat per jam.

## API tiket dari Audy AI Medical

Audy AI Medical (portal AI klinik, voice → SOAP) mengirim keluhan layanan yang terdeteksi saat konsultasi sebagai tiket baru. Kontrak lengkap ada di dokumen Audy `docs/API-COMPLAINT-HUB.md`.

**Data pasien.** Database Complaint Hub ada di AS (Neon us-east-1), sedangkan data pasien wajib tinggal di Indonesia. Karena itu Audy hanya mengirim ringkasan yang sudah dianonimkan: tanpa nama, No. RM, kontak, audio, atau transkrip. Untuk menindaklanjuti, petugas memakai **referensi kunjungan** di kronologi kasus dan menanyakan detailnya ke admin medis cabang.

### Mengaktifkan

1. Buat kunci acak panjang, mis. `openssl rand -hex 32` (atau `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`).
2. Di Vercel: **Settings → Environment Variables** (scope Production), isi `AUDY_INTAKE_API_KEY` dengan kunci itu. Untuk Preview pakai kunci lain. Redeploy.
3. Samakan kode cabang: `clinic_code` dari Audy dicocokkan (tanpa beda huruf besar/kecil) dengan **Kode** di Master data → Cabang. Atur kode cabang di Audy (Pengguna & Akses → Cabang) agar sama. Opsional: isi `AUDY_INTAKE_FALLBACK_BRANCH` dengan kode cabang penampung (mis. kantor pusat) agar tiket dari kode yang belum dikenal tetap masuk; kronologinya diberi catatan untuk dipindah ke cabang yang benar.
4. Berikan ke admin teknis Audy (lewat kanal aman, bukan chat grup): URL `https://<domain>/api/tickets/intake` dan kuncinya. Mereka mengisinya di Audy: **Integrasi CIS → Complaint Hub → Atur koneksi**.
5. Ganti kunci tanpa downtime: isi dua kunci dipisah koma (`kunci-baru,kunci-lama`), perbarui di Audy, lalu hapus kunci lama.

Lokal: isi `AUDY_INTAKE_API_KEY` di `.env.local`, jalankan `npm run dev`, lalu uji:

```bash
curl -i http://localhost:3000/api/tickets/intake \
  -H "Authorization: Bearer $AUDY_INTAKE_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: complaint-145494bb-effe-4af9-bb04-00f85396ed8d" \
  -d '{"reference":"145494bb-effe-4af9-bb04-00f85396ed8d","category":"Waktu tunggu","summary":"Pasien mengeluhkan waktu tunggu hampir satu jam.","quote":"antrenya lama sekali","clinic_code":"KBS","occurred_at":"2027-01-05T10:45:00.000Z","source":"audy-ai-medical"}'
```

### Perilaku

- `POST /api/tickets/intake`, header `Authorization: Bearer <kunci>` (dibandingkan constant-time), `Idempotency-Key` (wajib, maks. 200 karakter `A–Z a–z 0–9 . _ : -`), body JSON ≤ 16 KB:
  `reference` (UUID), `category` (`Waktu tunggu`, `Biaya & pembayaran`, `Pelayanan staf`, `Pelayanan dokter`, `Hasil perawatan`, `Fasilitas & kebersihan`, `Lainnya`), `summary` (≤ 2000), `quote` (≤ 500 atau `null`), `clinic_code`, `occurred_at` (ISO 8601 dengan zona waktu), `source` (`audy-ai-medical`).
- Respon: `201 {"ticket_no":"CMP-27-0123"}` untuk tiket baru; `200` dengan nomor yang sama bila `Idempotency-Key` sudah pernah dipakai (tidak membuat tiket ganda, juga bila dua permintaan datang bersamaan, dan tetap sama walau kasusnya sudah dihapus). Error berupa `{"error":"…"}`: `400` header/JSON salah, `401` kunci salah, `422` field tidak valid atau `clinic_code` tidak dikenal, `503` API belum diaktifkan, `500` gagal sementara (Audy mencoba ulang).
- Tiket masuk ke alur biasa: sumber **Audy AI Medical** (tidak bisa dipilih di form Catat komplain), kategori *Klinis* untuk `Pelayanan dokter` / `Hasil perawatan` dan *Operasional* untuk lainnya, klasifikasi Mild, prioritas Medium, tanggal perawatan = tanggal kunjungan (WIB), pasien **belum teridentifikasi** (dilengkapi lewat *Identifikasi pasien* bila perlu). Judul kasus = baris pertama ringkasan; kronologi berisi kategori Audy, waktu kunjungan, ringkasan, kutipan, dan referensi kunjungan. Anggota otomatis, pemilik (PIC cabang), notifikasi, dan email berjalan seperti kasus biasa.
- Kasus dibuat atas nama pengguna **Audy AI Medical** (`audy-ai-medical@integrasi.invalid`, role *Integrasi sistem* tanpa hak akses, tidak aktif, tidak bisa login), yang dibuat otomatis pada tiket pertama. Jangan dihapus atau diaktifkan.
- Setiap tiket dicatat di tabel `intake_requests` (kunci idempotensi, referensi, nomor tiket) dan di audit log (`intake`).

## Belum termasuk

Sinkron dengan CIS (sengaja dilewati, kecuali API tiket dari Audy AI Medical di atas).
