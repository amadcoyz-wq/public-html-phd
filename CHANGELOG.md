# Changelog

## v2.7.0 — Pengajuan perubahan judul
- Ajukan perubahan tanpa login; administrator menyetujui atau menolak.
- Antrean Durable Object SQLite, pembatasan pengajuan, validasi konflik, batch sinkronisasi dan audit.
- Endpoint simpan langsung dinonaktifkan.
- Konfigurasi persetujuan diaktifkan; pengujian produksi tetap memerlukan izin Editor dan register uji yang diizinkan.

## Urutan panel Cetak Nota Dinas
- Memindahkan Penyesuaian Nota Dinas tepat setelah Identifikasi Permohonan, sebelum Data Permohonan.
- Mempertahankan seluruh ID, input, format klasik, dan logika aplikasi.

## Integrasi register Portal UMUM PHD
- Tautan `?register=442` mengisi dan memuat register secara otomatis tanpa mengubah data Spreadsheet.
- Parameter harus berupa satu nomor positif; akses biasa tanpa parameter tetap sama.
- Menjaga agar respons pemuatan lama tidak mengisi form bila nomor register sudah berubah.

## UI klasik halaman Cetak Nota Dinas
- Menerapkan palet abu-abu netral, border bevel, tipografi sistem Tahoma/Segoe UI dan kontrol datar tanpa animasi.
- Tata letak formulir kiri dan pratinjau kanan pada desktop; satu kolom pada layar kecil.
- Mempertahankan seluruh ID DOM, JavaScript, endpoint, data, hasil RTF, dan Dashboard Pengaturan Administrator.

## Penyelarasan UI Dashboard Pengaturan
- Menyelaraskan palet biru, tipografi, kartu, header, tombol, dan tabel dengan ADMIN WEB Portal UMUM PHD.
- Panel status sistem di kiri dan menu pengelolaan di kanan pada desktop; bertumpuk di layar kecil.
- Menghapus pemberitahuan versi lama yang tidak sesuai dengan status Workers KV.
- Mempertahankan seluruh ID DOM, endpoint, login, fungsi RTF dan riwayat template.

## Patch RTF — Perihal dan singkatan PPTK
- Memisahkan redaksi Perihal Bupati dari redaksi pada isi Nota Dinas; Sekda tidak berubah.
- Menambahkan `#JENIS_PHD_PERIHAL` di template bawaan dan kompatibilitas template lama pada Workers KV.
- Mempertahankan kapitalisasi PPTK dan memperketat hitungan placeholder yang memiliki awalan sama.
- Pengujian lokal: 34 PASS, 0 FAIL; dua hasil simulasi masing-masing satu halaman di LibreOffice.

## v2.6.1 — Migrasi penyimpanan template ke Workers KV Free
- Mengganti backend versi template dari R2 ke Cloudflare Workers KV.
- Binding KV: `TEMPLATES_KV`; namespace yang disarankan: `ADMIN_PHD_TEMPLATES`.
- Mempertahankan alur validasi → kandidat → aktivasi manual → riwayat → pemulihan.
- Mempertahankan fallback ke template bawaan Static Assets jika namespace belum dihubungkan.
- Memperbarui dashboard, pesan konfigurasi, dokumentasi, dan pengujian.
- Catatan konsistensi: pembaruan KV dapat memerlukan hingga sekitar 60 detik untuk tersebar ke lokasi lain.


## v2.6.0 — Versioned RTF template management
- Menambahkan backend Cloudflare R2 untuk menyimpan versi template RTF.
- Menambahkan alur validasi → simpan sebagai kandidat → aktivasi manual.
- Menambahkan riwayat template, pemulihan versi sebelumnya, dan backup template aktif.
- Pencetakan RTF menggunakan versi aktif dari R2 jika binding tersedia; jika belum, tetap memakai template bawaan Static Assets.
- Mempertahankan kop surat dan pemformatan placeholder Arial 12 pt karena template hanya diganti setelah validasi dan aktivasi.
- Menambahkan pengujian dengan mock R2 untuk akses, upload, validasi, aktivasi, pemulihan, dan fallback.


## v2.5.0 — Administrator dashboard foundation
- Mengganti layar sukses login dengan Dashboard Administrator.
- Menampilkan status koneksi konfigurasi, pembacaan register, penguncian penulisan judul, dan validitas template RTF.
- Menambahkan endpoint dashboard yang dilindungi sesi administrator.
- Menambahkan validasi file RTF kandidat tanpa menyimpan atau mengganti template produksi.
- Menampilkan aturan referensi SKPD yang tertanam pada aplikasi dan menyediakan uji pemetaan jabatan.
- Belum mengaktifkan penyimpanan template versi maupun pengubahan data referensi; tidak ada perubahan pada Spreadsheet produksi.


## v2.4.1 — Fix redirect loop on settings page
- Menghapus pemaksaan Worker-first untuk `/pengaturan*`.
- Menghapus rewrite manual `/pengaturan/` menjadi `/pengaturan/index.html` yang memicu redirect bolak-balik pada Cloudflare Static Assets.
- Membiarkan Cloudflare Static Assets menyajikan folder index sesuai canonical URL `/pengaturan/`.
- Menambahkan regression test untuk memastikan path Pengaturan diteruskan tanpa rewrite.
- Mempertahankan Worker-first hanya untuk `/api/*`.


## v2.4.0 — Password-only administrator access
- Menambahkan halaman `/pengaturan/` dengan login password-only tanpa username.
- Menggunakan Secret `ADMIN_PASSWORD` yang sama dengan Worker `portal-umum-phd`; secret tetap disimpan hanya di Cloudflare.
- Menambahkan sesi administrator 8 jam dengan cookie `HttpOnly`, `Secure`, dan `SameSite=Strict`.
- Mengikat tanda tangan sesi pada `ADMIN_PASSWORD` dan `SESSION_SIGNING_SECRET` agar sesi tidak bergantung pada PIN saja.
- Membatasi login dengan Cloudflare Rate Limiting: 5 percobaan per 60 detik.
- Melindungi endpoint simpan judul dengan sesi administrator.
- Mempertahankan halaman cetak publik tanpa login dan mengizinkan judul sementara pada dokumen RTF tanpa menulis ke Spreadsheet.
- `ALLOW_TITLE_WRITE=false` tetap dipertahankan sampai diaktifkan secara terpisah.


## v2.3.1 — Penyesuaian ke Spreadsheet produksi
- Mengunci ID Spreadsheet produksi yang diberikan pengguna pada konfigurasi Worker (ID bukan rahasia).
- Validasi header hanya membaca `PERMOHONAN KOREKSI!A1:G1`, sesuai struktur nyata yang telah diperiksa.
- Mempertahankan sumber data register pada tab `PERMOHONAN KOREKSI`; tab `BOOKING TANGGAL` hanya diverifikasi keberadaannya dan tidak menjadi target pembaruan judul.
- Pembaruan judul tetap terkunci (`ALLOW_TITLE_WRITE=false`).
- Tidak melakukan perubahan apa pun pada Spreadsheet, Apps Script, atau proyek ADMIN PHD.


## v2.3.0 — Direct Google Sheets API, single-cell title write

- Mengganti akses database dari Web App Apps Script ke Google Sheets API langsung.
- Menambahkan autentikasi Google service account dengan JWT RS256 menggunakan Web Crypto API.
- Menambahkan pembacaan data `PERMOHONAN KOREKSI!A2:G`.
- Menambahkan pemeriksaan metadata tab `PERMOHONAN KOREKSI`, `SK SELESAI`, dan `BOOKING TANGGAL`.
- Memvalidasi 15 header tab `PERMOHONAN KOREKSI` tanpa mengubahnya.
- Menambahkan optimistic conflict check melalui pembacaan ulang `A2:G`.
- Penulisan judul hanya menggunakan satu `values.update` pada sel `G{baris}` dengan `RAW`.
- Menghapus penggunaan Apps Script `ambilDataRegister` dan `editDataRegister` dari Worker.
- Mengurangi data privat pada snapshot sesi; hanya nomor baris dan judul awal yang disimpan.
- `ALLOW_TITLE_WRITE` tetap `false` secara default sampai uji koneksi dan uji baca selesai.
- Mempertahankan mesin RTF, template, placeholder, redaksi jenis PHD, dan pemetaan SKPD.

## v2.2.0 — Cloudflare Worker Foundation

- Memindahkan fondasi integrasi dari PHP ke JavaScript Cloudflare Workers.
- Membaca register melalui Google Apps Script ADMIN PHD.
- Menggunakan API Key sebagai Worker Secret.
- Mengenkripsi snapshot sesi menggunakan AES-GCM.
- Menyertakan template Nota Dinas, 45 referensi SKPD, dan pemetaan jabatan.
- Penulisan judul dikunci karena aksi Apps Script yang tersedia juga menulis ulang kolom K:M dan O.
