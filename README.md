# PUBLIC HTML PHD — Cloudflare Worker v2.8.0

Public HTML untuk pencetakan Nota Dinas berdasarkan Nomor Register ADMIN PHD. Paket menggunakan JavaScript Cloudflare Workers dan Cloudflare Static Assets. Tidak membutuhkan XAMPP, PHP, atau server lokal.

## Referensi SKPD dan jabatan pimpinan v2.8.0

Di Pengaturan, buka Referensi SKPD. Cari instansi lalu pilih **Atur**, atau ketik nama baru beserta jabatan lengkap. **Uji** membuka Pemetaan Jabatan. Gunakan **Ubah** untuk mengoreksi jabatan. **Hapus** menghapus aturan khusus dan mengembalikan perilaku bawaan. Nama tambahan tidak lagi muncul dalam saran setelah aturannya dihapus.

Aturan bersifat publik dan berlaku setelah register dimuat ulang. Masukkan hanya nama instansi dan jabatan resmi. Perbedaan kapitalisasi dan spasi diabaikan. Jika admin lain sudah menyimpan perubahan, perbarui daftar dan periksa kembali sebelum menyimpan.

Worker memakai binding TITLE_REQUESTS dengan ID objek terpisah public-html-skpd-v1. Tidak perlu migrasi spreadsheet atau binding baru pada instalasi v2.7.0 yang sudah memiliki binding tersebut. Tanpa binding, modul hanya dapat dibaca. Jika referensi gagal dimuat, formulir menampilkan peringatan agar tujuan diperiksa manual. Pengujian lokal menggunakan node --test tests/*.test.js.

## Perubahan v2.7.0 — pengajuan judul permanen
- Semua pengguna dapat mengajukan judul baru dan alasan tanpa login; cetak dengan judul sementara tetap tersedia.
- Administrator meninjau pengajuan dari menu Pengajuan Judul, lalu menyetujui atau menolak.
- Antrean disimpan dalam Durable Object SQLite TITLE_REQUESTS; satu pengajuan aktif per register, dengan pembatasan 5 pengajuan per 60 detik per IP.
- Persetujuan hanya saat ALLOW_TITLE_WRITE=true. Endpoint penyimpanan langsung lama dinonaktifkan.
- Persetujuan memvalidasi ulang struktur dan snapshot, memperbarui G pada PERMOHONAN KOREKSI, D pada SK SELESAI jika ada, E pada BOOKING TANGGAL terkait, serta menambahkan catatan pada RIWAYAT PERUBAHAN JUDUL SK dalam satu batch atomik.
- Data ambigu (register duplikat, identitas booking berbeda, atau data berubah) tidak ditulis. Bila hasil batch tidak pasti, administrator harus memeriksa Spreadsheet secara manual dan mencatat penyelesaian sebelum register dapat diajukan kembali.
- Migrasi Durable Object berjalan saat deploy; pastikan akun memiliki izin yang diperlukan. Konfigurasi versi ini mengaktifkan persetujuan, tetapi akun layanan tetap harus memiliki izin Editor.
- Uji produksi hanya dengan register uji yang diizinkan. Jangan menyunting atau mengurutkan sheet dari aplikasi lain saat persetujuan dijalankan; Google Sheets tidak menyediakan compare-and-swap pada batch ini.
- Antrean internal ditinjau 100 pengajuan tertua dan 50 keputusan terakhir. Riwayat judul master tetap tersimpan di spreadsheet.

## Perubahan v2.6.0

- Menambahkan Dashboard Administrator setelah login.
- Menambahkan ringkasan status Google Sheets, pembacaan register, penguncian simpan judul, dan template RTF.
- Menambahkan pemeriksaan template RTF aktif dan validasi file kandidat tanpa mengubah template produksi.
- Menambahkan tampilan aturan referensi SKPD serta uji pemetaan jabatan.
- Seluruh endpoint dashboard memerlukan sesi administrator; operasi tulis Spreadsheet tetap mengikuti penguncian yang ada.
- Penyimpanan template versi dan perubahan referensi belum diaktifkan; memerlukan penyimpanan Cloudflare pada tahap berikutnya.

## Perbaikan v2.4.1

- Memperbaiki redirect loop pada halaman `/pengaturan/`.
- Halaman Pengaturan disajikan langsung oleh Cloudflare Static Assets dengan canonical trailing slash.
- Worker dijalankan lebih dahulu hanya untuk endpoint `/api/*`; tidak ada lagi rewrite `/pengaturan/` ke `/pengaturan/index.html`.
- `assets.html_handling` ditetapkan secara eksplisit ke `auto-trailing-slash`.

## Perubahan utama v2.4.0

- Menambahkan halaman Pengaturan administrator dengan login password-only; username tidak diperlukan.
- Password Pengaturan memakai nilai Secret `ADMIN_PASSWORD` yang sama dengan Worker `portal-umum-phd`.
- Halaman Cetak Nota Dinas tetap terbuka tanpa login; sesi hanya digunakan untuk fungsi administrator.
- Perubahan judul dapat dipakai sementara untuk mencetak RTF; penyimpanan permanen membutuhkan sesi administrator dan `ALLOW_TITLE_WRITE=true`.
- Sesi administrator berlaku 8 jam, menggunakan cookie `HttpOnly`, `Secure`, `SameSite=Strict`, dan pembatasan 5 percobaan per 60 detik.

## Perubahan utama v2.3.1

- ID Spreadsheet produksi yang diberikan pengguna sudah dipasang pada `wrangler.jsonc`.
- Validasi struktur sumber hanya memeriksa header A:G pada tab `PERMOHONAN KOREKSI`, sesuai header aktual yang dibaca dari Spreadsheet.
- `BOOKING TANGGAL` tetap diverifikasi keberadaannya, tetapi tidak digunakan untuk mencari register atau menyimpan judul.
- Penulisan judul tetap terkunci (`ALLOW_TITLE_WRITE=false`) sampai akses service account diuji.

## Fitur yang dipertahankan dari v2.3.0

- Pembacaan data dilakukan langsung melalui Google Sheets API.
- Penulisan perubahan judul dilakukan langsung melalui Google Sheets API.
- Operasi simpan judul hanya mengirim satu sel: `PERMOHONAN KOREKSI!G{baris}`.
- Tidak memanggil aksi Apps Script `editDataRegister`.
- Tidak mengubah source code, deployment, atau struktur ADMIN PHD.
- Sebelum menulis, Worker membaca ulang kolom A:G untuk memeriksa register unik, posisi baris, dan judul lama.
- Penulisan judul tetap terkunci secara default (`ALLOW_TITLE_WRITE=false`) sampai kredensial dan koneksi diuji.
- Snapshot sesi hanya menyimpan nomor baris dan judul awal; token QR, kontak peneliti, dan data privat lain tidak disimpan di token sesi.
- Endpoint ping memeriksa akses Google, keberadaan tab, dan header permohonan tanpa menulis data.

## Pengujian v2.6.0

- 26 pengujian otomatis PASS, 0 FAIL.
- Pemeriksaan sintaks JavaScript dan `npx wrangler deploy --dry-run` berhasil.
- Termasuk pengujian akses dashboard, validasi RTF, dan preview pemetaan SKPD.
- Laporan: `TEST_REPORT_v2.6.0.txt`.

## Pengujian v2.4.1

- 21 pengujian otomatis lulus, 0 gagal.
- Pemeriksaan sintaks JavaScript dan `npx wrangler deploy --dry-run` berhasil.
- Laporan perbaikan redirect: `TEST_REPORT_v2.4.1.txt`.
- GitHub Actions menjalankan pengujian dan validasi konfigurasi setiap ada push ke `main`.
- Pengujian produksi dilakukan setelah deployment Cloudflare versi terbaru selesai.

## Arsitektur

- Cloudflare Worker: `src/index.js`
- Halaman publik: `public/index.html`
- CSS dan JavaScript: `public/assets/`
- Template RTF: `public/templates/NOTA_DINAS.rtf`
- Referensi SKPD: `public/skpd.json`
- Database tetap: Google Spreadsheet ADMIN PHD yang sudah ada.
- Akses database: Google Sheets API menggunakan Google Cloud service account.

Worker Public HTML terpisah dari Worker ADMIN PHD. Paket ini tidak mengubah repository, Worker, Apps Script, maupun Spreadsheet ADMIN PHD.

## Endpoint

- `GET /api/health` — status konfigurasi tanpa menghubungi Google.
- `POST /api/ping` — memeriksa autentikasi Google, akses Spreadsheet, keberadaan tab, dan header `PERMOHONAN KOREKSI`; tidak menulis data.
- `POST /api/register/lookup` — membaca `PERMOHONAN KOREKSI!A2:G` dan memilih satu register di sisi Worker.
- `GET /api/admin/session` — memeriksa sesi administrator.
- `POST /api/admin/login` — login Pengaturan hanya dengan password.
- `POST /api/admin/logout` — mengakhiri sesi administrator.
- `POST /api/register/title` — dinonaktifkan (403).
- `POST /api/register/title-request` — mengajukan perubahan tanpa menulis Spreadsheet.
- `GET /api/admin/title-requests` — antrean pengajuan (administrator).
- `POST /api/admin/title-requests/decide` — setujui atau tolak (administrator).
- `POST /api/admin/title-requests/resolve` — catat pemeriksaan manual dan lepaskan pengunci tanpa menulis Spreadsheet.
- `POST /api/document/rtf` — membuat RTF dari snapshot register; judul sementara boleh dicetak tanpa disimpan ke Spreadsheet.
- `GET /pengaturan/` — halaman login Pengaturan administrator.

## Persiapan Google Cloud dan Spreadsheet

### 1. Buat service account

1. Buka Google Cloud Console.
2. Pilih atau buat project khusus integrasi Public HTML.
3. Aktifkan **Google Sheets API** pada project tersebut.
4. Buat satu **Service Account**.
5. Buat key JSON bertipe RSA untuk service account.
6. Simpan file JSON tersebut secara aman. Jangan unggah file JSON ke GitHub dan jangan kirim private key melalui chat.

### 2. Berikan akses Spreadsheet

1. Buka Spreadsheet ADMIN PHD produksi yang benar, bukan file backup atau file simulasi.
2. Klik Bagikan.
3. Tambahkan alamat `client_email` dari file JSON service account.
4. Untuk uji baca awal, berikan izin **Viewer** terlebih dahulu.
5. Setelah pembacaan berhasil dan sebelum uji simpan judul yang disetujui, ubah izin service account menjadi **Editor**. Izin Editor berlaku pada tingkat file, sedangkan kode Worker membatasi operasi aplikasi ke kolom judul pada tiga tab serta append riwayat.
6. Jangan ubah nama tab, header, urutan kolom, formula, atau data lain.

Catatan keamanan: kode Worker hanya melakukan batch perubahan sel judul terkait dan penambahan riwayat setelah persetujuan. Namun, izin Editor Google pada tingkat file memberikan service account hak edit yang lebih luas jika kredensial disalahgunakan. Jaga private key sebagai Cloudflare Secret dan jangan pernah memasukkannya ke source code atau GitHub.

### 3. Ambil ID Spreadsheet produksi

ID adalah bagian di antara `/d/` dan `/edit` pada URL Google Sheets. Jangan gunakan ID file bernama `BACKUP DATABASE ADMIN PHD`, `BACKUP TESTING PHD`, atau file simulasi.

### 4. Konfigurasi Cloudflare Worker

Pada Worker `public-html-phd`, buka Settings → Variables and Secrets.

Tambahkan Variables:

- `ADMIN_PHD_SPREADSHEET_ID` — sudah diisi dengan ID Spreadsheet produksi yang diberikan pengguna.
- `GOOGLE_SERVICE_ACCOUNT_EMAIL` — nilai `client_email` dari JSON service account.
- `ALLOW_DATA_REGISTER_READ` — `true`.
- `ALLOW_TITLE_WRITE` — aktifkan untuk persetujuan administrator; ubah ke `false` untuk mengunci persetujuan tanpa menghalangi pengajuan.
- `APP_TIME_ZONE` — `Asia/Makassar`.

Tambahkan Secrets:

- `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` — nilai `private_key` dari JSON service account, termasuk baris BEGIN/END. Jika ditempel sebagai satu baris, gunakan karakter `\\n` untuk baris baru.
- `SESSION_SIGNING_SECRET` — string acak panjang minimal 32 karakter, khusus Public HTML.
- `ADMIN_PASSWORD` — Secret password/PIN ADMIN 4 digit yang harus sama persis dengan Secret `ADMIN_PASSWORD` pada Worker `portal-umum-phd`. Masukkan langsung melalui Cloudflare Dashboard; jangan masukkan ke GitHub atau chat.

Binding rate limiter `ADMIN_LOGIN_LIMITER` sudah didefinisikan di `wrangler.jsonc` dengan batas 5 percobaan per 60 detik.

Jangan gunakan API Key Apps Script pada versi ini. URL deployment Apps Script yang sebelumnya diberikan tidak dipanggil oleh Worker v2.4.0.

### 5. Deploy

1. Buat repository GitHub baru khusus Public HTML.
2. Unggah isi folder proyek ini ke root repository.
3. Hubungkan repository baru tersebut ke Cloudflare Workers Builds.
4. Pastikan nama Worker `public-html-phd`.
5. Pastikan semua Variables dan Secrets sudah dipasang.
6. Deploy.
7. Buka alamat Worker dan tekan **Uji Koneksi Spreadsheet ADMIN PHD**.

## Urutan uji aman

1. Pastikan `/api/health` menunjukkan `googleSheetsConfigured: true` dan `readEnabled: true`.
2. Jalankan tombol Uji Koneksi. Worker hanya membaca metadata tab dan header.
3. Uji satu Nomor Register yang memang boleh dilihat. Worker hanya membaca data.
4. Pastikan data asal dinas, jenis PHD, tanggal surat, nomor surat, dan judul sesuai.
5. Setelah koneksi dan pembacaan benar, pemilik sistem dapat mengaktifkan `ALLOW_TITLE_WRITE=true` di Cloudflare.
6. Ajukan perubahan pada register uji yang disetujui dan verifikasi Spreadsheet belum berubah.
7. Masuk Pengaturan, pilih Pengajuan Judul, setujui dan verifikasi kolom judul yang terkait serta riwayat perubahan.
8. Setelah verifikasi berhasil, uji ulang pembuatan RTF.

## Perlindungan penulisan judul

Worker memverifikasi sesi admin saat mengambil keputusan. Antrean diserialkan oleh Durable Object. Snapshot register, SK SELESAI, dan booking terkait diperiksa lagi sebelum batch. Batch hanya memperbarui nilai judul dan menambahkan riwayat; tidak mengubah kolom lain pada baris data. Verifikasi baca ulang dilakukan setelah penulisan. Bila respons tidak pasti, jangan mengulang batch; periksa riwayat dan data lalu gunakan penyelesaian manual. Hindari penyuntingan atau pengurutan serentak pada aplikasi lain selama persetujuan.

## Jenis PHD dan redaksi

- Surat Keputusan Bupati → `Keputusan Bupati Kabupaten Hulu Sungai Tengah`.
- Surat Keputusan Sekretaris Daerah → `Keputusan Sekretaris Daerah Kab. HST`.

Untuk isi dokumen digunakan `#JENIS_PHD` dengan redaksi di atas. Untuk Perihal digunakan `#JENIS_PHD_PERIHAL`: Bupati → `Keputusan Bupati Hulu Sungai Tengah`; Sekretaris Daerah → `Keputusan Sekretaris Daerah Kab. HST`. Template lama di KV tetap didukung: token jenis PHD terakhir sebelum `#TENTANG` dipakai sebagai Perihal jika token khusus tidak tersedia. Singkatan PPTK tetap huruf kapital pada hasil format judul.

## Belum termasuk

- Penyimpanan referensi SKPD dinamis di D1.
- Tombol Cetak pada halaman publik ADMIN PHD.
- Integrasi PH-SKPD-Auto pada formulir Permohonan SK Baru ADMIN PHD.
- Deployment live dan pengujian terhadap Spreadsheet produksi.

Target Worker: `https://public-html-phd.amadcoyz.workers.dev`. Source code berada pada repository `amadcoyz-wq/public-html-phd` branch `main`. Setelah perubahan masuk ke `main`, pastikan build/deployment terbaru berstatus sukses di Cloudflare Workers. Sebelum login administrator digunakan, Secret `ADMIN_PASSWORD` pada Worker Public HTML harus sudah dipasang sama persis dengan Secret pada Worker `portal-umum-phd`.


## Preservasi variabel Cloudflare Dashboard

Konfigurasi Wrangler menetapkan `keep_vars: true`, dan workflow deployment memakai `wrangler deploy --keep-vars`. Pengaturan ini mempertahankan environment variables non-secret yang dikelola melalui Cloudflare Dashboard dan tidak didefinisikan di `wrangler.jsonc`, seperti `GOOGLE_SERVICE_ACCOUNT_EMAIL`. Cloudflare menyatakan bahwa secret terenkripsi tidak dihapus saat deployment, terlepas dari opsi `keep-vars`.

## Deployment Production melalui GitHub Actions

Deployment Production dijalankan manual melalui workflow `Deploy Public HTML PHD`. Workflow akan menjalankan pengujian, pemeriksaan sintaks, dan validasi Wrangler terlebih dahulu. Perintah `wrangler deploy` hanya dijalankan jika seluruh pemeriksaan lulus.

Sebelum menjalankan workflow, tambahkan dua GitHub Actions repository secrets:
- `CLOUDFLARE_API_TOKEN`: API token Cloudflare dengan izin Workers Editor untuk Worker `public-html-phd`.
- `CLOUDFLARE_ACCOUNT_ID`: Account ID Cloudflare tempat Worker tersebut berada.

Buat token melalui Cloudflare Dashboard > Account API Tokens. Pilih custom permission `Edit Cloudflare Workers` dan batasi token pada account yang memuat Worker ini. Jangan menyimpan token pada file repository atau membagikannya melalui chat.

Tambahkan secrets melalui GitHub repository > Settings > Secrets and variables > Actions > New repository secret. Setelah tersimpan, buka tab Actions > Deploy Public HTML PHD > Run workflow.

Workflow deployment bersifat manual (`workflow_dispatch`), sehingga commit biasa tidak otomatis mengubah Production. Deployment harus dijalankan setelah secrets tersedia dan pemeriksaan siap.

## Pengelolaan Template RTF v2.6.1 — Workers KV

Penyimpanan versi template menggunakan Cloudflare Workers KV:
- Binding yang diharapkan: `TEMPLATES_KV`.
- Nama namespace yang disarankan: `ADMIN_PHD_TEMPLATES`.
- Buat namespace KV melalui Cloudflare Dashboard, lalu hubungkan namespace tersebut ke Worker dengan binding `TEMPLATES_KV`.
- Namespace ID sudah dipasang pada `wrangler.jsonc` dengan binding `TEMPLATES_KV`; konfigurasi ini akan ikut pada deployment berikutnya.
- Template aktif, kandidat, dan manifest riwayat disimpan sebagai key terpisah.
- Upload kandidat tidak mengubah template aktif; aktivasi dan pemulihan tetap memerlukan tindakan administrator.
- Batas upload aplikasi tetap 10 MB, di bawah batas ukuran nilai per-key Workers KV.
- Workers KV bersifat eventually consistent; perubahan versi aktif dapat memerlukan hingga sekitar 60 detik untuk tersebar ke lokasi Cloudflare lain.
- Namespace tidak dibuat publik; semua operasi dilakukan melalui Worker yang memerlukan sesi administrator.
- Bila binding belum tersedia, template bawaan pada Static Assets tetap digunakan dan fitur upload/aktivasi dinonaktifkan.
