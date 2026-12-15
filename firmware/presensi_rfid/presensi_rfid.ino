// =====================================================================
// SISTEM PRESENSI ANGGOTA ORGANISASI BERBASIS RFID - ESP32
// Versi Tab 1 + perbaikan
//
// Perbaikan dari versi Tab 1 (cari tanda [PERBAIKAN n] di kode):
//   [PERBAIKAN 1] Nama WiFi, password, dan URL Apps Script dipindah ke
//                 secrets.h supaya tidak ikut ke GitHub atau laporan.
//   [PERBAIKAN 2] Data yang disimpan saat offline diberi tanda
//                 "offline": true, sehingga kolom Sumber di Sheets terisi.
//   [PERBAIKAN 3] Tap yang dibalas status ERROR oleh server tidak lagi
//                 hilang, tetapi disimpan ke antrean NVS untuk dikirim ulang.
//   [PERBAIKAN 4] sudahAdaDiAntrean() sekarang dipakai: tap yang sama saat
//                 offline tidak disimpan dua kali.
//   [PERBAIKAN 5] Arsip data gagal dibatasi 20 slot (berputar) agar memori
//                 NVS tidak penuh.
//   [PERBAIKAN 6] Pesan "Ditolak" di LCD dibuat pendek (muat 16 karakter).
//
// Library: MFRC522, LiquidCrystal_I2C, ArduinoJson (versi 6 atau 7)
// Board  : ESP32 Dev Module
// =====================================================================

#include <SPI.h>                 // komunikasi SPI ke RFID RC522
#include <MFRC522.h>             // library RFID RC522
#include <Wire.h>                // komunikasi I2C ke LCD
#include <LiquidCrystal_I2C.h>   // library LCD I2C
#include <WiFi.h>                // koneksi WiFi ESP32
#include <WiFiClientSecure.h>    // koneksi HTTPS
#include <HTTPClient.h>          // kirim request HTTP
#include <ArduinoJson.h>         // membaca respons JSON dari server
#include <Preferences.h>         // penyimpanan NVS (tetap ada walau listrik mati)
#include <time.h>                // jam dari server NTP

// [PERBAIKAN 1] Data rahasia ada di secrets.h (salin dari secrets_example.h)
#include "secrets.h"

// =====================================
// KONFIGURASI WIFI
// =====================================
const char* ssid = WIFI_SSID;
const char* password = WIFI_PASS;
bool statusWiFiSebelumnya = false;    // untuk mendeteksi WiFi yang baru tersambung lagi

// =====================================
// GOOGLE APPS SCRIPT URL
// =====================================
const char* scriptURL = SCRIPT_URL;

// =====================================
// PIN RFID RC522
// =====================================
#define SS_PIN 5
#define RST_PIN 4
#define SCK_PIN 18
#define MISO_PIN 19
#define MOSI_PIN 23

// =====================================
// PIN LCD I2C
// =====================================
#define LCD_SDA 21
#define LCD_SCL 22

// =====================================
// PIN BUZZER DAN TOMBOL
// =====================================
#define BUZZER_PIN 25
#define BUTTON_PIN 26

// =====================================
// INISIALISASI KOMPONEN
// =====================================
MFRC522 rfid(SS_PIN, RST_PIN);
LiquidCrystal_I2C lcd(0x27, 16, 2);   // alamat 0x27, LCD 16 kolom x 2 baris
Preferences preferences;

bool rfidSiap = false;                     // true jika RC522 terdeteksi
unsigned long waktuCobaRFID = 0;
const unsigned long intervalCobaRFID = 5000;   // coba deteksi ulang RFID tiap 5 detik

// =====================================
// VARIABEL MODE DAN SIKLUS
// =====================================
volatile bool tombolDitekan = false;   // diubah oleh interrupt, jadi wajib volatile
String modeAbsensi = "MASUK";
unsigned long waktuDebounce = 0;
const unsigned long debounceDelay = 250;   // abaikan pantulan tombol di bawah 250 ms
uint32_t siklusAbsensi = 1;

// =====================================
// OFFLINE MODE - ANTREAN NVS
// =====================================
const int MAX_ANTREAN = 30;            // maksimal 30 tap disimpan saat offline
const int MAX_ARSIP = 20;              // [PERBAIKAN 5] maksimal 20 data gagal diarsipkan
int jumlahAntrean = 0;
unsigned long waktuSyncTerakhir = 0;
unsigned long waktuCobaWiFiTerakhir = 0;
const unsigned long intervalSync = 10000;      // kirim 1 data antrean tiap 10 detik
const unsigned long intervalCobaWiFi = 15000;  // coba sambung WiFi tiap 15 detik

// Membuat payload JSON
// [PERBAIKAN 2] Parameter offline: true jika data disimpan ke antrean
String buatPayload(String uid, String mode, uint32_t siklus, bool offline) {
  time_t waktuSekarang = time(nullptr);               // jam sekarang dari NTP
  if (waktuSekarang < 1700000000) waktuSekarang = 0;  // 0 = jam belum tersinkron
  return "{\"uid\":\"" + uid +
         "\",\"mode\":\"" + mode +
         "\",\"siklus\":" + String(siklus) +
         ",\"timestamp\":" + String((uint32_t)waktuSekarang) +
         ",\"offline\":" + String(offline ? "true" : "false") + "}";
}

// Memuat jumlah antrean dari NVS
void muatAntreanOffline() {
  jumlahAntrean = preferences.getInt("qCount", 0);
  if (jumlahAntrean < 0 || jumlahAntrean > MAX_ANTREAN) {   // nilai rusak: reset
    jumlahAntrean = 0;
    preferences.putInt("qCount", 0);
  }
  Serial.print("Antrean offline: ");
  Serial.println(jumlahAntrean);
}

// Memeriksa apakah data sudah tersimpan di antrean
bool sudahAdaDiAntrean(String uid, String mode, uint32_t siklus) {
  for (int i = 0; i < jumlahAntrean; i++) {
    String data = preferences.getString(("q" + String(i)).c_str(), "");
    StaticJsonDocument<192> doc;
    if (deserializeJson(doc, data) == DeserializationError::Ok) {
      String uidTersimpan = doc["uid"] | "";
      String modeTersimpan = doc["mode"] | "";
      uint32_t siklusTersimpan = doc["siklus"] | 0;
      if (uidTersimpan == uid &&
          modeTersimpan == mode &&
          siklusTersimpan == siklus) {
        return true;
      }
    }
  }
  return false;
}

// Menyimpan presensi ke NVS
bool simpanAntreanOffline(String uid, String mode, uint32_t siklus) {
  muatAntreanOffline();

  // [PERBAIKAN 4] Tap yang sama (UID, mode, siklus) cukup disimpan sekali
  if (sudahAdaDiAntrean(uid, mode, siklus)) {
    Serial.println("Data sudah ada di antrean, tidak disimpan ulang.");
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Sudah Tersimpan");
    lcd.setCursor(0, 1);
    lcd.print("Belum Sync");
    return true;
  }

  // Periksa kapasitas antrean
  if (jumlahAntrean >= MAX_ANTREAN) {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Memori Penuh!");
    lcd.setCursor(0, 1);
    lcd.print("Hubungkan WiFi");
    return false;
  }

  String key = "q" + String(jumlahAntrean);               // kunci: q0, q1, q2, ...
  String data = buatPayload(uid, mode, siklus, true);     // [PERBAIKAN 2] ditandai offline

  if (preferences.putString(key.c_str(), data) == 0) {    // 0 = gagal menulis
    Serial.println("Gagal menyimpan ke NVS!");
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Gagal Simpan");
    lcd.setCursor(0, 1);
    lcd.print("Coba Lagi");
    return false;
  }

  jumlahAntrean++;
  preferences.putInt("qCount", jumlahAntrean);

  Serial.println("Presensi disimpan lokal:");
  Serial.println(data);

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Tersimpan Lokal");
  lcd.setCursor(0, 1);
  lcd.print("Belum Sync");
  return true;
}

// Menghapus antrean pertama setelah diproses server
void hapusAntreanPertama() {
  for (int i = 1; i < jumlahAntrean; i++) {               // geser q1->q0, q2->q1, ...
    String data = preferences.getString(("q" + String(i)).c_str(), "");
    preferences.putString(("q" + String(i - 1)).c_str(), data);
  }
  if (jumlahAntrean > 0) {
    preferences.remove(("q" + String(jumlahAntrean - 1)).c_str());
    jumlahAntrean--;
    preferences.putInt("qCount", jumlahAntrean);
  }
}

// =====================================
// INTERRUPT TOMBOL
// =====================================
// ISR dibuat sesingkat mungkin: hanya memberi tanda, diproses di loop()
void IRAM_ATTR interruptTombol() {
  tombolDitekan = true;
}

// =====================================
// TAMPILAN MODE
// =====================================
void tampilkanMode() {
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("SISTEM PRESENSI");
  lcd.setCursor(0, 1);
  lcd.print("MODE: ");
  lcd.print(modeAbsensi);

  Serial.print("Mode aktif: ");
  Serial.println(modeAbsensi);
  Serial.print("Siklus: ");
  Serial.println(siklusAbsensi);
}

// =====================================
// PERIKSA TOMBOL
// =====================================
void periksaTombol() {
  if (!tombolDitekan) {
    return;
  }
  tombolDitekan = false;

  unsigned long sekarang = millis();
  if (sekarang - waktuDebounce < debounceDelay) {   // pantulan tombol: abaikan
    return;
  }
  waktuDebounce = sekarang;

  if (modeAbsensi == "MASUK") {
    modeAbsensi = "PULANG";
  } else {
    modeAbsensi = "MASUK";
    siklusAbsensi++;                                 // siklus baru saat kembali ke MASUK
  }

  // Simpan ke NVS agar mode dan siklus tidak berubah saat ESP32 restart
  preferences.putString("mode", modeAbsensi);
  preferences.putUInt("siklus", siklusAbsensi);

  Serial.println("====================");
  Serial.println("TOMBOL DITEKAN");
  Serial.println("Mode: " + modeAbsensi);
  Serial.print("Siklus: ");
  Serial.println(siklusAbsensi);
  Serial.println("====================");

  tampilkanMode();
}

// =====================================
// BUZZER
// =====================================
void bunyiBuzzer() {
  digitalWrite(BUZZER_PIN, HIGH);   // buzzer aktif: HIGH = bunyi
  delay(150);
  digitalWrite(BUZZER_PIN, LOW);
}

// =====================================
// KONEKSI WIFI
// =====================================
void koneksiWiFi() {
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Menghubungkan");
  lcd.setCursor(0, 1);
  lcd.print("WiFi...");

  Serial.println("Menghubungkan WiFi...");
  WiFi.mode(WIFI_STA);              // ESP32 sebagai client WiFi
  WiFi.begin(ssid, password);

  int percobaan = 0;
  while (WiFi.status() != WL_CONNECTED && percobaan < 30) {   // tunggu maksimal 15 detik
    delay(500);
    Serial.print(".");
    percobaan++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println();
    Serial.println("WiFi berhasil terhubung!");
    Serial.print("IP Address: ");
    Serial.println(WiFi.localIP());

    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("WiFi Connected");
    lcd.setCursor(0, 1);
    lcd.print("System Ready");
  } else {
    Serial.println();
    Serial.println("WiFi gagal terhubung!");

    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("WiFi Failed");
    lcd.setCursor(0, 1);
    lcd.print("Check Connection");
  }
  delay(1500);
}

// =====================================
// TAMPILKAN HASIL PRESENSI
// =====================================
void tampilkanHasil(String nama, String mode) {
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print(nama.substring(0, 16));   // potong agar muat 16 karakter
  lcd.setCursor(0, 1);
  lcd.print(mode.substring(0, 16));
}

// Setelah data disimpan ke antrean, tampilkan pesan sebentar lalu kembali ke layar mode
void simpanLaluKembali(String uid) {
  simpanAntreanOffline(uid, modeAbsensi, siklusAbsensi);
  delay(2000);
  tampilkanMode();
}

// =====================================
// KIRIM PAYLOAD KE GOOGLE SHEETS
// =====================================
// Apps Script membalas POST dengan redirect 302. Redirect diikuti manual
// dengan GET agar respons JSON bisa dibaca.
bool kirimPayloadKeServer(String payload, String &response, int &httpCode) {
  response = "";
  httpCode = 0;

  WiFiClientSecure client;
  client.setInsecure();               // lewati verifikasi sertifikat HTTPS

  HTTPClient http;
  const char* headerKeys[] = {"Location"};

  http.begin(client, scriptURL);
  http.setFollowRedirects(HTTPC_DISABLE_FOLLOW_REDIRECTS);
  http.collectHeaders(headerKeys, 1);   // simpan header Location untuk redirect
  http.setTimeout(5000);
  http.addHeader("Content-Type", "application/json");

  httpCode = http.POST(payload);
  Serial.print("HTTP POST Code: ");
  Serial.println(httpCode);

  // Menangani redirect Google
  if (httpCode == 301 || httpCode == 302 || httpCode == 303 ||
      httpCode == 307 || httpCode == 308) {

    String redirectURL = http.header("Location");
    http.end();

    Serial.println("Redirect ditemukan:");
    Serial.println(redirectURL);

    if (redirectURL.length() == 0) {
      return false;
    }

    WiFiClientSecure redirectClient;
    redirectClient.setInsecure();

    HTTPClient redirectHttp;
    redirectHttp.begin(redirectClient, redirectURL);
    redirectHttp.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
    redirectHttp.setTimeout(5000);

    httpCode = redirectHttp.GET();
    response = redirectHttp.getString();
    redirectHttp.end();

  } else {
    response = http.getString();
    http.end();
  }

  return (httpCode > 0 && response.length() > 0);
}

// Arsipkan payload yang gagal diproses setelah batas percobaan.
// [PERBAIKAN 5] Slot arsip berputar: err0 sampai err19, lalu kembali ke err0
void arsipkanAntreanGagal(String payload) {
  int jumlahGagal = preferences.getInt("errCount", 0);        // total yang pernah diarsipkan
  String key = "err" + String(jumlahGagal % MAX_ARSIP);
  preferences.putString(key.c_str(), payload);
  preferences.putInt("errCount", jumlahGagal + 1);
  preferences.putInt("q0_retry", 0);
  hapusAntreanPertama();
  Serial.println("Payload dipindahkan ke arsip gagal NVS (" + key + ").");
}

// Tambah hitungan gagal untuk data antrean pertama; arsipkan setelah 5 kali
void tambahPercobaanGagal(String payload, String alasan) {
  int retry = preferences.getInt("q0_retry", 0) + 1;
  preferences.putInt("q0_retry", retry);
  Serial.println(alasan + ", percobaan=" + String(retry));
  if (retry >= 5) arsipkanAntreanGagal(payload);
}

// =====================================
// SINKRONISASI ANTREAN OFFLINE
// =====================================
// Hanya 1 data per pemanggilan agar loop() tidak lama terblokir
void sinkronkanAntreanOffline() {
  if (WiFi.status() != WL_CONNECTED || jumlahAntrean == 0) return;

  muatAntreanOffline();

  String payload = preferences.getString("q0", "");
  if (payload.length() == 0) {         // data kosong/rusak: buang
    hapusAntreanPertama();
    return;
  }

  Serial.println("====================");
  Serial.println("SINKRONISASI OFFLINE");
  Serial.println(payload);

  String response;
  int httpCode = 0;
  bool terkirim = kirimPayloadKeServer(payload, response, httpCode);

  if (!terkirim || httpCode != 200) {
    tambahPercobaanGagal(payload, "Sync gagal. HTTP=" + String(httpCode));
    return;
  }

  Serial.println("Respons server:");
  Serial.println(response);

  StaticJsonDocument<512> doc;
  DeserializationError error = deserializeJson(doc, response);
  if (error) {
    tambahPercobaanGagal(payload, "JSON error");
    return;
  }

  String status = doc["status"] | "";
  Serial.println("Status sync: " + status);

  // Semua status hasil validasi bisnis dianggap sudah diproses server.
  if (status == "Berhasil" ||
      status == "Masih jam masuk" ||
      status == "SudahPulang" ||
      status == "BelumMasuk" ||
      status == "Nonaktif" ||
      status == "Tidak Terdaftar" ||
      status == "Ditolak") {
    preferences.putInt("q0_retry", 0);
    hapusAntreanPertama();
  } else {
    tambahPercobaanGagal(payload, "Status tidak dikenali (" + status + ")");
  }

  Serial.print("Sisa antrean offline: ");
  Serial.println(jumlahAntrean);
}

// =====================================
// NOTIFIKASI WIFI TERHUBUNG KEMBALI
// =====================================
void tampilkanWiFiTerhubungKembali() {
  Serial.println("========================");
  Serial.println("WIFI BERHASIL TERHUBUNG KEMBALI!");
  Serial.print("SSID: ");
  Serial.println(WiFi.SSID());
  Serial.print("IP Address: ");
  Serial.println(WiFi.localIP());
  Serial.println("========================");

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("WiFi Connected!");
  lcd.setCursor(0, 1);
  lcd.print("Reconnect OK");
  delay(2000);
  tampilkanMode();
}

// =====================================
// PERIKSA WIFI DAN SYNC OTOMATIS
// =====================================
void periksaKoneksiDanSync() {
  bool wifiTerhubung = (WiFi.status() == WL_CONNECTED);

  // Baru tersambung lagi setelah sebelumnya putus
  if (wifiTerhubung && !statusWiFiSebelumnya) {
    statusWiFiSebelumnya = true;
    configTime(7 * 3600, 0, "pool.ntp.org", "time.nist.gov");   // WIB = UTC+7
    tampilkanWiFiTerhubungKembali();
  } else if (!wifiTerhubung && statusWiFiSebelumnya) {
    statusWiFiSebelumnya = false;
    Serial.println("WiFi terputus!");
    Serial.println("Menunggu koneksi kembali...");
  }

  // Jika WiFi belum terhubung, coba sambungkan kembali.
  if (!wifiTerhubung) {
    if (millis() - waktuCobaWiFiTerakhir >= intervalCobaWiFi) {
      waktuCobaWiFiTerakhir = millis();
      Serial.println("Mencoba menghubungkan ulang WiFi...");
      WiFi.reconnect();
    }
    return;
  }

  // Jika WiFi tersedia dan ada antrean, kirim satu data
  if (jumlahAntrean > 0 && millis() - waktuSyncTerakhir >= intervalSync) {
    waktuSyncTerakhir = millis();
    sinkronkanAntreanOffline();
  }
}

// =====================================
// KIRIM UID KE GOOGLE SHEETS
// =====================================
void kirimUIDKeSheets(String uid) {

  // Jika WiFi terputus, simpan ke NVS
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("WiFi terputus. Simpan presensi ke NVS.");
    simpanLaluKembali(uid);
    return;
  }

  // Membuat payload (online)
  String payload = buatPayload(uid, modeAbsensi, siklusAbsensi, false);

  Serial.println("====================");
  Serial.println("MENGIRIM PRESENSI");
  Serial.println("UID: " + uid);
  Serial.println("Mode: " + modeAbsensi);
  Serial.print("Siklus: ");
  Serial.println(siklusAbsensi);

  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("Memeriksa Kartu");
  lcd.setCursor(0, 1);
  lcd.print("Mohon Tunggu...");

  String response = "";
  int httpCode = 0;
  bool berhasilKirim = kirimPayloadKeServer(payload, response, httpCode);

  // Jika tidak ada respons HTTP, simpan ke NVS.
  if (!berhasilKirim) {
    Serial.println("Pengiriman gagal. Menyimpan data ke NVS.");
    simpanLaluKembali(uid);
    return;
  }

  if (httpCode != 200) {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Server Error");
    lcd.setCursor(0, 1);
    lcd.print("HTTP: ");
    lcd.print(httpCode);
    delay(1500);
    simpanLaluKembali(uid);
    return;
  }

  Serial.println("Respons server:");
  Serial.println(response);

  // =====================================
  // PARSING JSON
  // =====================================
  StaticJsonDocument<512> doc;
  DeserializationError error = deserializeJson(doc, response);

  if (error) {
    Serial.print("JSON Error: ");
    Serial.println(error.c_str());
    lcd.clear();
    lcd.print("JSON Error");
    delay(1500);
    simpanLaluKembali(uid);           // simpan ulang jika respons tidak terbaca
    return;
  }

  String nama = doc["nama"] | "-";
  String role = doc["role"] | "-";
  String nim = doc["nim"] | "-";
  String status = doc["status"] | "-";
  String mode = doc["mode"] | "";
  String message = doc["message"] | "";

  Serial.println("====================");
  Serial.println("HASIL PEMERIKSAAN");
  Serial.println("Nama: " + nama);
  Serial.println("Role: " + role);
  Serial.println("NIM: " + nim);
  Serial.println("Mode: " + mode);
  Serial.println("Status: " + status);
  Serial.println("Pesan: " + message);
  Serial.println("====================");

  // [PERBAIKAN 3] Server sibuk atau error: data jangan hilang, masukkan antrean
  if (status == "ERROR") {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Server Sibuk");
    lcd.setCursor(0, 1);
    lcd.print("Disimpan Lokal");
    delay(1500);
    simpanLaluKembali(uid);
    return;
  }

  // HASIL PRESENSI BERHASIL
  if (status == "Berhasil") {
    tampilkanHasil(nama, mode);
    bunyiBuzzer();                    // buzzer hanya untuk presensi yang pertama kali berhasil
  }

  // SCAN MASUK BERULANG
  else if (status == "Masih jam masuk") {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print(nama.substring(0, 16));
    lcd.setCursor(0, 1);
    lcd.print("Masih jam masuk");
    Serial.println("Presensi masuk sudah tercatat.");
  }

  // SCAN PULANG BERULANG
  else if (status == "SudahPulang") {
    tampilkanHasil(nama, "Sudah PULANG");
    Serial.println("Presensi pulang sudah tercatat.");
  }

  // PULANG TANPA PRESENSI MASUK
  else if (status == "BelumMasuk") {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Belum Presensi");
    lcd.setCursor(0, 1);
    lcd.print("MASUK Dulu");
    Serial.println(message);
  }

  // KARTU NONAKTIF
  else if (status == "Nonaktif") {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print(nama.substring(0, 16));
    lcd.setCursor(0, 1);
    lcd.print("Kartu Nonaktif");
  }

  // KARTU TIDAK TERDAFTAR
  else if (status == "Tidak Terdaftar") {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Tidak Terdaftar");
    lcd.setCursor(0, 1);
    lcd.print("Akses Ditolak");
  }

  // SIKLUS SUDAH SELESAI
  // [PERBAIKAN 6] Teks pendek agar tidak terpotong di LCD 16 karakter
  else if (status == "Ditolak") {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Presensi Ditolak");
    lcd.setCursor(0, 1);
    lcd.print("Siklus Selesai");
    Serial.println(message);
  }

  // ERROR LAINNYA
  else {
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("Respons Error");
    lcd.setCursor(0, 1);
    lcd.print(status.substring(0, 16));
  }

  delay(3000);                        // beri waktu membaca LCD
  tampilkanMode();
}

// =====================================
// SETUP
// =====================================
void setup() {
  Serial.begin(115200);

  // Buzzer
  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  // Tombol: INPUT_PULLUP, ditekan = LOW, interrupt saat sinyal turun (FALLING)
  pinMode(BUTTON_PIN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(BUTTON_PIN), interruptTombol, FALLING);

  // =====================================
  // INISIALISASI NVS
  // =====================================
  preferences.begin("presensi", false);   // namespace "presensi", mode baca-tulis
  muatAntreanOffline();

  // Pulihkan mode dan siklus agar restart tidak mengubah sesi presensi.
  siklusAbsensi = preferences.getUInt("siklus", 1);
  if (siklusAbsensi < 1) siklusAbsensi = 1;

  modeAbsensi = preferences.getString("mode", "MASUK");
  if (modeAbsensi != "MASUK" && modeAbsensi != "PULANG") {
    modeAbsensi = "MASUK";
  }

  preferences.putUInt("siklus", siklusAbsensi);
  preferences.putString("mode", modeAbsensi);

  // =====================================
  // SPI RFID
  // =====================================
  SPI.begin(SCK_PIN, MISO_PIN, MOSI_PIN, SS_PIN);
  rfid.PCD_Init();

  // =====================================
  // LCD
  // =====================================
  Wire.begin(LCD_SDA, LCD_SCL);
  lcd.init();
  lcd.backlight();
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("SISTEM PRESENSI");
  lcd.setCursor(0, 1);
  lcd.print("Initializing...");
  delay(1500);

  // =====================================
  // CEK RFID
  // =====================================
  byte version = rfid.PCD_ReadRegister(MFRC522::VersionReg);   // 0x91/0x92 = RC522 normal
  Serial.print("RFID Version: 0x");
  Serial.println(version, HEX);

  if (version == 0x00 || version == 0xFF) {    // tidak ada balasan dari modul
    lcd.clear();
    lcd.setCursor(0, 0);
    lcd.print("RFID ERROR!");
    lcd.setCursor(0, 1);
    lcd.print("Retrying...");
    Serial.println("RFID tidak terdeteksi. Akan mencoba ulang.");
    rfidSiap = false;
  } else {
    Serial.println("RFID berhasil terdeteksi!");
    rfidSiap = true;
  }

  // =====================================
  // WIFI
  // =====================================
  koneksiWiFi();

  if (WiFi.status() == WL_CONNECTED) {
    configTime(7 * 3600, 0, "pool.ntp.org", "time.nist.gov");
    Serial.println("Sinkronisasi waktu NTP dimulai.");
  }

  // Simpan status koneksi awal agar koneksi pertama
  // tidak dianggap sebagai koneksi ulang.
  statusWiFiSebelumnya = (WiFi.status() == WL_CONNECTED);

  // Antrean disinkronkan bertahap dari loop utama.
  tampilkanMode();
  Serial.println("SISTEM SIAP!");
  Serial.print("Siklus: ");
  Serial.println(siklusAbsensi);
}

// =====================================
// LOOP UTAMA
// =====================================
void loop() {
  // Periksa WiFi dan sinkronisasi antrean
  periksaKoneksiDanSync();

  // Periksa tombol
  periksaTombol();

  // Coba pulihkan RFID secara berkala jika modul belum terdeteksi.
  if (!rfidSiap && millis() - waktuCobaRFID >= intervalCobaRFID) {
    waktuCobaRFID = millis();
    SPI.begin(SCK_PIN, MISO_PIN, MOSI_PIN, SS_PIN);
    rfid.PCD_Init();
    byte versiUlang = rfid.PCD_ReadRegister(MFRC522::VersionReg);
    if (versiUlang != 0x00 && versiUlang != 0xFF) {
      rfidSiap = true;
      Serial.println("RFID berhasil pulih!");
      tampilkanMode();
    } else {
      Serial.println("RFID belum terdeteksi, mencoba lagi...");
    }
  }
  if (!rfidSiap) return;

  // Periksa kartu baru
  if (!rfid.PICC_IsNewCardPresent()) {
    return;
  }

  // Baca UID
  if (!rfid.PICC_ReadCardSerial()) {
    return;
  }

  Serial.println("KARTU TERDETEKSI!");

  // Ubah UID (byte) jadi teks HEX, contoh: 04 93 03 07 -> "04930307"
  String uid = "";
  for (byte i = 0; i < rfid.uid.size; i++) {
    if (rfid.uid.uidByte[i] < 0x10) {
      uid += "0";                       // tambah 0 di depan agar tiap byte 2 digit
    }
    uid += String(rfid.uid.uidByte[i], HEX);
  }
  uid.toUpperCase();

  Serial.print("UID: ");
  Serial.println(uid);

  // Kirim UID, mode, dan siklus. Jika offline, otomatis disimpan ke NVS
  kirimUIDKeSheets(uid);

  // Akhiri komunikasi RFID dengan kartu
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();

  Serial.println("Pemindaian selesai.");
}
