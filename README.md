# Presensi Wajah & GPS

| File | Ditaruh di |
|---|---|
| `index.html` | Repo GitHub (GitHub Pages) |
| `Code.gs` | Apps Script milik Google Sheet |

## Pemasangan pertama

### 1. Google Sheet dan Apps Script
1. Buat Google Sheet baru, lalu buka **Ekstensi → Apps Script**.
2. Hapus isi bawaan, tempel seluruh `Code.gs`, lalu simpan.
3. Buka **Project Settings (roda gigi) → Script Properties → Add script property**.
   Property: `ADMIN_PASS`, Value: password admin pilihan Anda.
4. Kembali ke editor, pilih fungsi `setup`, klik **Run**, lalu setujui semua izin
   (Sheet, Drive, pemicu otomatis, akses layanan eksternal).
5. **Deploy → New deployment → Web app**. *Execute as: Me*, *Who has access: Anyone*.
6. Salin URL yang berakhiran `/exec`.

### 2. Google Maps
1. Di Google Cloud Console, buat project dan aktifkan billing.
2. Aktifkan **Maps JavaScript API**, lalu buat **API key**.
3. Batasi key: *Websites* = `https://USERNAME.github.io/*`, API = Maps JavaScript API.

### 3. GitHub Pages
1. Di `index.html`, isi dua baris ini:
   ```js
   const API_URL = "URL /exec dari Apps Script";
   const MAPS_KEY = "API key Google Maps";
   ```
2. Buat repo, unggah `index.html`.
3. **Settings → Pages → Deploy from a branch → main / (root) → Save**.
4. Buka `https://USERNAME.github.io/NAMA-REPO/`.

### 4. Pengaturan awal (tombol Admin)
1. **Pengaturan:** nama kantor, alamat, logo, dan daftar absen per hari.
2. **Lokasi:** klik titik di peta, isi nama dan radius, simpan.
3. **Karyawan:** isi NIP, nama, jabatan, PIN (6-12 angka), rekam wajah, simpan.

## Cara memperbarui
- **`Code.gs` berubah:** tempel kode baru → jalankan `setup` → **Deploy → Manage deployments →
  Edit (pensil) → Version: New version → Deploy**. Dengan cara ini URL tetap sama.
- **`index.html` berubah:** isi lagi `API_URL` dan `MAPS_KEY`, unggah ke GitHub,
  tunggu beberapa menit, lalu muat ulang halaman.

## Kalau bermasalah
| Masalah | Solusi |
|---|---|
| "Data masuk salah" | Periksa NIP, PIN, atau `ADMIN_PASS` |
| "Terlalu banyak percobaan" | Tunggu 10 menit |
| "Failed to fetch" | Periksa `API_URL` dan *Who has access: Anyone* |
| Perubahan `Code.gs` tidak berefek | Deploy **New version** |
| Peta tidak muncul | Periksa API key, billing, dan batasan domain |
| Kamera/GPS tidak jalan | Buka lewat `https`, izinkan di browser |
| GPS kurang akurat | Pakai HP, aktifkan lokasi presisi, pindah ke tempat terbuka |
| Wajah tidak cocok | Rekam ulang lewat tombol **Ubah** |

## Catatan penting
- Jangan menulis password admin di `index.html` atau GitHub.
- Jangan bagikan Google Sheet dan folder Drive **Foto Presensi** (berisi data wajah,
  foto, dan bukti sakit). Minta persetujuan karyawan.
- Jangan ubah urutan kolom atau nama tab di Sheet.
- Presensi, pengajuan, foto, dan bukti berumur lebih dari 5 tahun dihapus otomatis.
- Verifikasi kedip dan GPS masih bisa diakali (video rekaman, *fake GPS*), jadi periksa
  foto bukti secara berkala.
- Kalender hari libur perlu dicocokkan dengan SKB pemerintah.
