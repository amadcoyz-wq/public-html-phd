# Kontrak integrasi ADMIN PHD — v2.4.1

## Metode koneksi

Public HTML berkomunikasi langsung dengan Google Sheets API menggunakan Google Cloud service account. Worker tidak memanggil Google Apps Script Web App dan tidak membutuhkan API Key Apps Script.

## Autentikasi halaman Pengaturan

- Halaman Cetak Nota Dinas tetap dapat digunakan tanpa login.
- Halaman Pengaturan berada pada `/pengaturan/` dan memakai login terpisah. Halaman ini disajikan langsung oleh Cloudflare Static Assets; Worker-first hanya diterapkan pada `/api/*` untuk menghindari redirect loop pada folder index.
- Login hanya meminta password; tidak ada username.
- Secret Cloudflare `ADMIN_PASSWORD` pada Worker `public-html-phd` harus sama persis dengan Secret `ADMIN_PASSWORD` pada Worker `portal-umum-phd`.
- Password tidak ditanam pada HTML, JavaScript, `wrangler.jsonc`, atau repository.
- Sesi berlaku 8 jam dan disimpan pada cookie `HttpOnly`, `Secure`, `SameSite=Strict`, dengan prefix `__Host-`.
- Tanda tangan sesi menggunakan gabungan `ADMIN_PASSWORD` dan `SESSION_SIGNING_SECRET`; perubahan salah satu secret membatalkan sesi yang sudah ada.
- Binding `ADMIN_LOGIN_LIMITER` membatasi 5 percobaan per 60 detik per kombinasi alamat IP dan user-agent.
- Login Portal UMUM PHD tidak otomatis membuka sesi Pengaturan Public HTML; kedua Worker memiliki sesi terpisah.
- Endpoint `POST /api/register/title` memerlukan sesi administrator dan tetap tunduk pada `ALLOW_TITLE_WRITE`.
- Endpoint `POST /api/document/rtf` tetap publik. Pengguna umum dapat mengubah judul sementara untuk hasil cetak tanpa menyimpan perubahan ke Spreadsheet.

## Tab yang diperiksa

- `PERMOHONAN KOREKSI`
- `SK SELESAI`
- `BOOKING TANGGAL`

Endpoint ping hanya membaca metadata tab dan header. Tidak membuat, menghapus, atau mengganti nama tab.

## Pemetaan data `PERMOHONAN KOREKSI`

| Kolom | Indeks array | Kegunaan Public HTML |
|---|---:|---|
| A | 0 | Nomor Register |
| C | 2 | Asal Dinas |
| D | 3 | Tanggal Surat |
| E | 4 | Nomor Surat |
| F | 5 | Jenis PHD |
| G | 6 | Judul Produk Hukum |

Worker memvalidasi header `A1:G1` dan hanya membaca `A2:G` untuk memuat data yang dibutuhkan. Kolom H:O tidak diambil oleh Public HTML. Pada Spreadsheet produksi yang diperiksa, header A:G cocok dengan kontrak integrasi; kolom di luar A:G tidak dijadikan syarat validasi. Field yang tidak diperlukan tidak dikirim ke browser.

## Peran tab `BOOKING TANGGAL`

Tab ini memang tersedia pada Spreadsheet produksi. Namun, struktur kolomnya berbeda: A = KODE BOOKING, C = JENIS PHD, D = ASAL DINAS, E = JUDUL PRODUK HUKUM, dan G = NOMOR REGISTER. Karena itu, tab ini bukan sumber penulisan judul. Worker tidak menulis ke tab `BOOKING TANGGAL`. Sumber pencarian register dan target pembaruan judul tetap `PERMOHONAN KOREKSI`, karena A = NOMOR REGISTER dan G = JUDUL PRODUK HUKUM.

## Pembaruan judul

1. Worker membaca ulang `A2:G`.
2. Worker memastikan Nomor Register unik dan masih berada pada nomor baris yang sama.
3. Worker memastikan judul lama belum berubah.
4. Worker mengirim satu permintaan Google Sheets API `values.update` ke `PERMOHONAN KOREKSI!G{baris}`.
5. `valueInputOption=RAW` memastikan judul disimpan sebagai teks literal.
6. Respons harus mengonfirmasi `updatedCells=1` dan nilai yang sama dengan judul baru.

Tidak ada operasi tulis ke kolom lain. Tidak ada pemanggilan `editDataRegister` atau perubahan Apps Script.

## Snapshot dan privasi

Token AES-GCM hanya menyimpan Nomor Register, data dokumen yang dibutuhkan, nomor baris, judul awal, dan masa berlaku. Token QR, nomor HP, kontak peneliti, serta data peneliti tidak dimasukkan ke snapshot.

## Batas konsistensi

Google Sheets API tidak menyediakan compare-and-swap atomik untuk `values.update`. Pemeriksaan ulang sebelum menulis mengurangi risiko konflik. Jangan memindahkan atau mengurutkan baris spreadsheet secara bersamaan dengan penyimpanan judul.
