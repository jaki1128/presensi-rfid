# Presensi RFID

Sistem presensi anggota berbasis kartu RFID. Anggota menempelkan kartu ke alat (ESP32 + RC522), data tersimpan di Google Sheets lewat Google Apps Script, dan pengurus memantau kehadiran secara langsung dari dashboard web.

Tugas Akhir Mikroprosesor dan Mikrokontroler (CCE61307), Universitas Brawijaya.

![Halaman masuk](docs/tampilan-masuk.jpg)

![Dashboard presensi](docs/tampilan-dashboard.jpg)

## Fitur

Alat (ESP32):

- Mode Presensi Masuk dan Pulang, diganti dengan push button (interrupt).
- Offline Mode: tap disimpan di NVS saat WiFi putus, lalu dikirim otomatis setelah tersambung lagi, lengkap dengan jam tap dari NTP.
- WiFi auto-reconnect setiap 15 detik.
- Umpan balik lewat LCD I2C dan buzzer.

Dashboard web:

- Halaman masuk dan buat akun model double slider. Panel gesernya berisi video hujan abstrak yang ikut bergeser dan terus diputar.
- Nama mata kuliah di pojok kiri atas dan logo UB di pojok kanan atas halaman masuk.
- Buat akun memakai kode akses dari pengurus.
- Papan hadir: setiap anggota tampil sebagai ubin berwarna sesuai status (hadir, sudah pulang, belum hadir).
- Riwayat tap dengan pencarian dan saringan (masuk, pulang, perlu dicek, offline).
- Daftar tap yang ditolak alat (kartu tidak terdaftar, kartu nonaktif, pulang sebelum masuk).
- Muat ulang otomatis setiap 30 detik.
- Tampilan liquid glass bernuansa biru dengan latar cahaya yang mengalir pelan, gelombang RFID di halaman masuk, dan papan hadir yang menyala satu per satu saat dibuka.
- Menyesuaikan layar HP, dan semua animasi berhenti jika pengaturan kurangi gerakan di perangkat aktif.

## Animasi dan efek kaca

Semua gerakan punya tujuan, dan berhenti jika pengaturan "kurangi gerakan" di perangkat aktif.

- Kaca: setiap panel punya peta pembiasan sendiri yang dibuat sesuai ukuran dan lengkung sudutnya, jadi latar di tepi panel membengkok seperti lensa. Kilau di permukaan kaca mengikuti kursor. Efek pembiasan penuh tampil di Chrome dan Edge; browser lain mendapat kaca buram.
- Halaman masuk: kartu naik saat dibuka dan isi form menyusul. Panel geser memakai gerak pegas (CSS `linear()`), dan video hujan tetap diputar saat panel bergeser. Kolom yang salah bergoyang sekali.
- Pindah halaman: masuk ke dashboard dan keluar memakai View Transitions, jadi halaman berganti dengan halus tanpa kedip putih.
- Dashboard: kerangka pemuatan saat data pertama diambil, ubin anggota menyala satu per satu, angka hadir berhitung naik, dan ubin yang baru berubah status mendapat riak dari pojok seperti gelombang pembaca kartu. Baris riwayat yang baru masuk menyala sebentar.

## Isi repo

```
presensi-rfid/
├── apps_script/
│   └── Code.gs                 Backend: API untuk ESP32 dan dashboard
├── firmware/
│   └── presensi_rfid/
│       ├── presensi_rfid.ino   Program ESP32
│       └── secrets_example.h   Contoh isi secrets.h
├── docs/                       Tangkapan layar untuk README
└── dashboard/                  Website (HTML, CSS, JavaScript)
    ├── index.html              Halaman masuk dan buat akun
    ├── dashboard.html          Dashboard presensi
    └── assets/
        ├── css/                base.css, auth.css, dashboard.css
        ├── js/                 config.js, api.js, auth.js, dashboard.js, demo.js, refraksi.js
        ├── media/              Video hujan, poster, garis medan, favicon, logo-ub.png
        └── fonts/              Plus Jakarta Sans (lisensi OFL)
```

## Alur data

```
Kartu RFID -> ESP32 --POST JSON--> Apps Script --> Google Sheets (Log_Akses)
                                       ^
Dashboard web --POST action--------------+  (login, register, dashboard, logout)
```

Siklus adalah nomor sesi presensi. Nilainya naik satu setiap mode berpindah dari PULANG kembali ke MASUK, dan tersimpan di NVS sehingga tidak berubah saat ESP32 restart.

## 1. Google Sheets dan Apps Script

Siapkan spreadsheet dengan dua sheet berikut (baris pertama berisi judul kolom):

| Sheet | Kolom |
|---|---|
| Data_Kartu | No, UID, Nama, Role, NIM, Status (isi Aktif atau Nonaktif) |
| Log_Akses | No, Tanggal, Waktu, UID, Nama, Role, NIM, Keterangan, Siklus, Sumber |

Sheet Pengguna (akun dashboard) dibuat otomatis saat akun pertama didaftarkan. Kata sandi tidak disimpan, hanya hash dan salt.

Langkah:

1. Di spreadsheet, buka Extensions > Apps Script.
2. Ganti seluruh isi `Code.gs` dengan file `apps_script/Code.gs`, lalu simpan.
3. Buka Project Settings > Script Properties > Add script property. Isi Property `KODE_AKSES` dan Value kode yang akan dibagikan ke pengurus. Kode ini sengaja tidak ditulis di kode program supaya tidak ikut ke GitHub.
4. Deploy:
   - Jika Web App sudah pernah di-deploy (URL-nya sudah dipakai ESP32): Deploy > Manage deployments > ikon pensil > Version: New version > Deploy. URL tetap sama, jadi firmware tidak perlu diubah.
   - Jika belum pernah: Deploy > New deployment > Web app. Execute as: Me. Who has access: Anyone. Salin URL yang berakhiran `/exec`.

Penting: lakukan deploy dari akun pemilik project Apps Script. Cek hasilnya di jendela Incognito (tanpa login Google): URL `/exec` harus menampilkan `RFID API READY`. Jika di Incognito muncul halaman error, berarti web dan ESP32 tidak bisa mengakses API walaupun di browser yang sudah login terlihat normal.

Untuk mengecek, buka URL `/exec` di browser. Balasannya harus `{"status":"success","message":"RFID API READY"}`. Jika ada error saat dipakai, lihat menu Executions di Apps Script.

## 2. Firmware ESP32

1. Salin `firmware/presensi_rfid/secrets_example.h` menjadi `secrets.h` di folder yang sama, lalu isi nama WiFi, kata sandi WiFi, dan URL `/exec` dari langkah 1. File `secrets.h` sudah masuk `.gitignore`.
2. Di Arduino IDE pilih board ESP32 Dev Module, lalu pasang library MFRC522, LiquidCrystal I2C, dan ArduinoJson dari Library Manager.
3. Upload `presensi_rfid.ino`.

Rangkaian:

| Komponen | Pin ESP32 |
|---|---|
| RC522 SDA (SS) | GPIO 5 |
| RC522 RST | GPIO 4 |
| RC522 SCK | GPIO 18 |
| RC522 MISO | GPIO 19 |
| RC522 MOSI | GPIO 23 |
| RC522 VCC | 3.3V |
| LCD I2C SDA | GPIO 21 |
| LCD I2C SCL | GPIO 22 |
| Buzzer aktif (+) | GPIO 25 |
| Push button | GPIO 26 ke GND (memakai INPUT_PULLUP) |

Alamat LCD I2C di kode adalah 0x27. Jika layar kosong, coba 0x3F.

## 3. Dashboard

1. Buka `dashboard/assets/js/config.js`. `API_URL` sudah berisi URL `/exec` project ini; ganti jika URL deployment-nya berubah.
2. Coba di komputer sendiri dengan server lokal (jangan dibuka langsung dari file, karena video dan request tidak berjalan lewat `file://`):

   ```
   cd dashboard
   python -m http.server 8000
   ```

   Lalu buka `http://localhost:8000`. Ekstensi Live Server di VS Code juga bisa.

Logo UB: simpan file logo resmi Universitas Brawijaya sebagai `dashboard/assets/media/logo-ub.png` (PNG berlatar transparan, tinggi sekitar 100 px atau lebih supaya tajam). Selama file itu belum ada, pojok kanan atas dibiarkan kosong.

Jika `API_URL` diganti menjadi `ISI_URL_APPS_SCRIPT`, dashboard berjalan dalam mode demo dengan data contoh. Di mode demo, masuk dengan username dan kata sandi apa saja, dan kode akses untuk buat akun adalah `DEMO`.

Efek refraksi liquid glass tampil penuh di Chrome dan Edge. Browser lain (Safari, Firefox) mendapat kaca buram biasa.

## 4. Online dengan Vercel

1. Push repo ini ke GitHub.
2. Masuk ke vercel.com dengan akun GitHub, pilih Add New > Project, lalu Import repo ini.
3. Pada Root Directory pilih `dashboard`. Framework Preset: Other. Tidak perlu build command.
4. Klik Deploy. Dashboard bisa dibuka di `nama-project.vercel.app`, dan setiap push ke GitHub otomatis memperbarui website.

## Keamanan

- `secrets.h` (WiFi dan URL) tidak ikut ke GitHub.
- Kode akses disimpan di Script Properties, bukan di kode.
- Kata sandi di-hash SHA-256 sebanyak 200 kali dengan salt acak per akun.
- Sesi masuk berlaku 6 jam dan diperpanjang setiap kali dashboard dipakai.
- Masuk dikunci 10 menit setelah 5 kali salah kata sandi.
- Data presensi hanya diberikan ke dashboard yang membawa token sesi yang sah.
- URL Apps Script sebaiknya tidak dibagikan, karena siapa pun yang mengetahuinya bisa mengirim data tap ke spreadsheet.

## Pengujian

Di browser, buka `dashboard/index.html` lewat server lokal, lalu coba alur berikut:

1. Buat akun dengan kode akses yang salah: muncul pesan "Kode akses salah".
2. Buat akun dengan kode akses yang benar: panel bergeser ke Masuk dan username sudah terisi.
3. Masuk, lalu tempelkan kartu di alat: dalam 30 detik ubin anggota berubah warna dan berdenyut sebentar.
4. Putuskan WiFi alat, tempelkan kartu, sambungkan lagi: tap muncul dengan tanda Offline dan jam sesuai waktu tap.
5. Tempelkan kartu yang belum terdaftar: muncul di daftar Perlu dicek.

## Kredit

- Font Plus Jakarta Sans oleh Tokotype, lisensi SIL Open Font License (lihat `dashboard/assets/fonts/OFL.txt`).
- Video hujan di panel geser dibuat khusus untuk proyek ini.
