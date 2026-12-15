// =====================================================================
// GOOGLE APPS SCRIPT - SISTEM PRESENSI RFID (VERSI 2.4)
//
// Akun dari kartu (v2.4): daftar akun memakai NIM yang ada di Data_Kartu.
// Nama diambil otomatis dari Data_Kartu dan NIM menjadi username untuk login.
// Pengguna hanya menerima data kartunya sendiri; Owner menerima semua data.
//
// Peran akun web (v2.3): kolom G "Peran" di sheet Pengguna berisi Owner atau
// Pengguna. Pengguna hanya bisa melihat. Owner juga bisa mereset presensi
// seorang anggota di satu siklus (misalnya kasus titip absen), dan setiap
// reset dicatat di Log_Akses.
//
// Aturan lupa PULANG (v2.2): kalau MASUK di siklus sebelumnya tanpa PULANG,
// tap MASUK di siklus berikutnya ditolak. Tap PULANG dulu untuk menutupnya,
// lalu MASUK lagi di siklus setelahnya.
//
// Sheet:
//   Data_Kartu : A No | B UID | C Nama | D Role | E NIM | F Status
//   Log_Akses  : A No | B Tanggal | C Waktu | D UID | E Nama | F Role |
//                G NIM | H Keterangan | I Siklus | J Sumber
//   Pengguna   : A Username | B Nama | C Hash | D Salt | E Dibuat |
//                F Login Terakhir | G Peran (Owner / Pengguna) | H NIM
//
// doPost menerima 2 jenis kiriman:
//   1. Dari ESP32  : {"uid":"...","mode":"MASUK","siklus":1, ...}
//   2. Dari web    : {"action":"login" | "register" | "logout" | "dashboard", ...}
//
// Kode akses registrasi disimpan di Project Settings > Script Properties
// (tidak ditulis di kode supaya tidak ikut ke GitHub):
//   KODE_AKSES : daftar sebagai Pengguna (hanya melihat)
//   KODE_OWNER : daftar sebagai Owner (boleh reset presensi)
// Peran juga bisa diubah langsung di kolom G sheet Pengguna.
//
// Setelah kode diubah: Deploy > Manage deployments > Edit > New version
// =====================================================================

const SHEET_KARTU = "Data_Kartu";
const SHEET_LOG = "Log_Akses";
const SHEET_PENGGUNA = "Pengguna";
const WAKTU_MINIMAL_VALID = 1700000000;   // detik (epoch)
const DURASI_SESI_DETIK = 21600;          // 6 jam (batas maksimal CacheService)
const MAKS_GAGAL_LOGIN = 5;               // dikunci 10 menit setelah 5x gagal
const ITERASI_HASH = 200;

function doGet() {
  return buatRespons({
    status: "success",
    message: "RFID API READY"
  });
}

function doPost(e) {
  let data;
  try {
    data = JSON.parse(e.postData.contents);
  } catch (err) {
    return buatRespons({ status: "ERROR", message: "Format data tidak valid." });
  }

  if (data && data.action) {
    return tanganiAksiWeb(data);
  }
  return tanganiPresensi(data);
}

// =====================================================================
// BAGIAN 1 - PRESENSI DARI ESP32
// =====================================================================

// Menyamakan format UID
function normalUID(nilai) {
  return String(nilai || "").replace(/\s/g, "").toUpperCase();
}

// Membandingkan UID dengan mengabaikan angka 0 di depan
function samaUID(a, b) {
  return normalUID(a).replace(/^0+/, "") === normalUID(b).replace(/^0+/, "");
}

// Keterangan untuk aturan lupa PULANG
const KET_TOLAK_LUPA = "MASUK (DITOLAK, LUPA PULANG)";
const KET_TUTUP = "PULANG (TUTUP SIKLUS LALU)";

function tanganiPresensi(data) {
  const lock = LockService.getScriptLock();

  try {
    lock.waitLock(10000);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const dataSheet = ss.getSheetByName(SHEET_KARTU);
    const logSheet = ss.getSheetByName(SHEET_LOG);
    if (!dataSheet || !logSheet) {
      throw new Error("Sheet tidak ditemukan");
    }

    const uid = normalUID(data.uid);
    const mode = String(data.mode || "").toUpperCase();
    const siklus = Number(data.siklus);
    // Menerima "ts" (firmware v2) maupun "timestamp" (firmware versi Tab 1).
    // Firmware yang tidak mengirim tanda "offline" dianggap offline jika
    // waktu tapnya lebih dari 2 menit sebelum data diterima server.
    const ts = Number(data.ts || data.timestamp) || 0;
    const tertunda = ts > WAKTU_MINIMAL_VALID && (Date.now() / 1000 - ts) > 120;
    const offline = data.offline === true || tertunda;

    if (!uid || !["MASUK", "PULANG"].includes(mode) ||
        !Number.isInteger(siklus) || siklus < 1) {
      throw new Error("Data UID, mode, atau siklus tidak valid");
    }

    // Data offline memakai waktu tap dari ESP32
    const waktuESPValid = offline && ts > WAKTU_MINIMAL_VALID;
    const catatan = {
      ss: ss,
      logSheet: logSheet,
      uid: uid,
      siklus: siklus,
      waktu: waktuESPValid ? new Date(ts * 1000) : new Date(),
      sumber: !offline ? "ONLINE"
            : (waktuESPValid ? "OFFLINE" : "OFFLINE (waktu sinkron)")
    };

    // Cari data kartu
    const rows = dataSheet.getDataRange().getValues();
    let nama = "-";
    let role = "-";
    let nim = "-";
    let statusKartu = "Tidak Terdaftar";

    for (let i = 1; i < rows.length; i++) {
      if (samaUID(rows[i][1], uid)) {
        nama = String(rows[i][2] || "-").trim();
        role = String(rows[i][3] || "-").trim();
        nim = String(rows[i][4] || "-").trim();
        statusKartu =
          String(rows[i][5] || "").toLowerCase().trim() === "aktif"
            ? "Aktif"
            : "Nonaktif";
        break;
      }
    }

    // Kartu nonaktif / tidak terdaftar
    if (statusKartu !== "Aktif") {
      simpanPresensi(catatan, nama, role, nim, statusKartu);
      return buatRespons({
        uid, nama, role, nim,
        status: statusKartu,
        mode: mode,
        message: statusKartu === "Nonaktif"
          ? "Kartu tidak aktif."
          : "Kartu tidak terdaftar."
      });
    }

    // Cek riwayat presensi kartu ini
    // - sudahMasuk / sudahPulang / sudahTutup : di siklus ini
    // - masukTerakhir  : siklus terakhir (sebelum siklus ini) dengan MASUK berhasil
    // - pulangPerSiklus: siklus yang sudah ditutup dengan PULANG
    // - tutupPerSiklus : siklus tempat tunggakan lupa PULANG dilunasi
    const logRows = logSheet.getDataRange().getValues();
    let sudahMasuk = false;
    let sudahPulang = false;
    let sudahTutup = false;
    let masukTerakhir = 0;
    const pulangPerSiklus = {};
    const tutupPerSiklus = [];

    for (let i = 1; i < logRows.length; i++) {
      if (!samaUID(logRows[i][3], uid)) continue;
      const ketLog = String(logRows[i][7] || "").trim().toUpperCase();
      const siklusLog = Number(logRows[i][8]);

      if (siklusLog === siklus) {
        if (ketLog === "MASUK") sudahMasuk = true;
        if (ketLog === "PULANG") sudahPulang = true;
        if (ketLog === KET_TUTUP) sudahTutup = true;
      } else if (siklusLog < siklus) {
        if (ketLog === "MASUK" && siklusLog > masukTerakhir) masukTerakhir = siklusLog;
        if (ketLog === "PULANG") pulangPerSiklus[siklusLog] = true;
        if (ketLog === KET_TUTUP) tutupPerSiklus.push(siklusLog);
      }
    }

    // Tunggakan: MASUK di siklus sebelumnya tanpa PULANG,
    // dan belum ditutup dengan tap PULANG di siklus setelahnya.
    const tunggakan = masukTerakhir > 0 &&
      !pulangPerSiklus[masukTerakhir] &&
      !tutupPerSiklus.some((s) => s > masukTerakhir);

    // Validasi mode MASUK
    if (mode === "MASUK") {
      if (sudahPulang) {
        simpanPresensi(catatan, nama, role, nim, "MASUK (DITOLAK)");
        return buatRespons({
          uid, nama, role, nim,
          status: "Ditolak",
          mode: "MASUK",
          message: "Siklus selesai"
        });
      }

      // Siklus ini dipakai untuk melunasi lupa PULANG, MASUK baru bisa di siklus berikutnya
      if (sudahTutup) {
        simpanPresensi(catatan, nama, role, nim, KET_TOLAK_LUPA);
        return buatRespons({
          uid, nama, role, nim,
          status: "Ditolak",
          mode: "MASUK",
          message: "Siklus brkt saja"
        });
      }

      // Lupa PULANG di siklus sebelumnya: MASUK ditolak sampai tap PULANG dulu
      if (tunggakan && !sudahMasuk) {
        simpanPresensi(catatan, nama, role, nim, KET_TOLAK_LUPA);
        return buatRespons({
          uid, nama, role, nim,
          status: "Ditolak",
          mode: "MASUK",
          message: "Lupa PULANG lalu",
          siklusTertunggak: masukTerakhir
        });
      }

      if (sudahMasuk) {
        simpanPresensi(catatan, nama, role, nim, "MASUK (ULANG)");
        return buatRespons({
          uid, nama, role, nim,
          status: "Masih jam masuk",
          mode: "MASUK",
          message: "Kartu sudah melakukan presensi masuk."
        });
      }

      simpanPresensi(catatan, nama, role, nim, "MASUK");
      return buatRespons({ uid, nama, role, nim, status: "Berhasil", mode: "MASUK" });
    }

    // Validasi mode PULANG
    // Belum MASUK di siklus ini tapi punya tunggakan lupa PULANG:
    // tap PULANG ini menutup tunggakan, MASUK baru bisa di siklus berikutnya
    if (!sudahMasuk && sudahTutup) {
      simpanPresensi(catatan, nama, role, nim, "PULANG (ULANG)");
      return buatRespons({
        uid, nama, role, nim,
        status: "SudahPulang",
        mode: "PULANG",
        message: "Presensi pulang sudah tercatat."
      });
    }

    if (!sudahMasuk && tunggakan) {
      simpanPresensi(catatan, nama, role, nim, KET_TUTUP);
      return buatRespons({
        uid, nama, role, nim,
        status: "Berhasil",
        mode: "PULANG",
        message: "Tunggakan siklus " + masukTerakhir + " ditutup."
      });
    }

    if (!sudahMasuk) {
      simpanPresensi(catatan, nama, role, nim, "PULANG (BELUM MASUK)");
      return buatRespons({
        uid, nama, role, nim,
        status: "BelumMasuk",
        mode: "PULANG",
        message: "Belum melakukan presensi masuk."
      });
    }

    if (sudahPulang) {
      simpanPresensi(catatan, nama, role, nim, "PULANG (ULANG)");
      return buatRespons({
        uid, nama, role, nim,
        status: "SudahPulang",
        mode: "PULANG",
        message: "Presensi pulang sudah tercatat."
      });
    }

    simpanPresensi(catatan, nama, role, nim, "PULANG");
    return buatRespons({ uid, nama, role, nim, status: "Berhasil", mode: "PULANG" });

  } catch (error) {
    return buatRespons({ status: "ERROR", message: error.message });
  } finally {
    if (lock.hasLock()) {
      lock.releaseLock();
    }
  }
}

// Simpan presensi ke Log_Akses
function simpanPresensi(catatan, nama, role, nim, keterangan) {
  const zona = catatan.ss.getSpreadsheetTimeZone();
  const tanggal = Utilities.formatDate(catatan.waktu, zona, "dd/MM/yyyy");
  const jam = Utilities.formatDate(catatan.waktu, zona, "HH:mm:ss");
  const baris = catatan.logSheet.getLastRow() + 1;

  // Tanggal, Waktu, UID (B:D) disimpan sebagai teks
  // agar tidak diubah otomatis oleh Sheets dan angka 0 di depan UID tidak hilang
  catatan.logSheet.getRange(baris, 2, 1, 3).setNumberFormat("@");
  catatan.logSheet.getRange(baris, 1, 1, 10).setValues([[
    baris - 1,
    tanggal,
    jam,
    catatan.uid,
    nama,
    role,
    nim,
    keterangan,
    catatan.siklus,
    catatan.sumber
  ]]);
}

// =====================================================================
// BAGIAN 2 - AKSI DARI WEB DASHBOARD
// =====================================================================

function tanganiAksiWeb(data) {
  try {
    switch (data.action) {
      case "register":
        return buatRespons(daftarAkun(data));
      case "login":
        return buatRespons(masukAkun(data));
      case "logout":
        hapusSesi(data.token);
        return buatRespons({ status: "success" });
      case "dashboard": {
        const sesi = ambilSesi(data.token);
        if (!sesi) {
          return buatRespons({ status: "ERROR", kode: "SESI", message: "Sesi berakhir. Silakan masuk lagi." });
        }
        return buatRespons(dataDashboard(sesi));
      }
      case "reset": {
        const sesi = ambilSesi(data.token);
        if (!sesi) {
          return buatRespons({ status: "ERROR", kode: "SESI", message: "Sesi berakhir. Silakan masuk lagi." });
        }
        return buatRespons(resetPresensi(sesi, data));
      }
      default:
        return buatRespons({ status: "ERROR", message: "Aksi tidak dikenal." });
    }
  } catch (error) {
    return buatRespons({ status: "ERROR", message: error.message });
  }
}

// ---------- Pengguna ----------

function sheetPengguna() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_PENGGUNA);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_PENGGUNA);
    sheet.getRange("A:D").setNumberFormat("@");
    sheet.appendRow(["Username", "Nama", "Hash", "Salt", "Dibuat", "Login Terakhir", "Peran", "NIM"]);
  } else {
    if (!String(sheet.getRange(1, 7).getValue() || "").trim()) sheet.getRange(1, 7).setValue("Peran");
    if (!String(sheet.getRange(1, 8).getValue() || "").trim()) sheet.getRange(1, 8).setValue("NIM");
  }
  return sheet;
}

function hashPassword(password, salt) {
  let hasil = salt + ":" + password;
  for (let i = 0; i < ITERASI_HASH; i++) {
    const bytes = Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256, hasil, Utilities.Charset.UTF_8);
    hasil = Utilities.base64Encode(bytes);
  }
  return hasil;
}

function cariPengguna(sheet, username) {
  const rows = sheet.getDataRange().getValues();
  for (let i = 1; i < rows.length; i++) {
    if (String(rows[i][0]).replace(/^'/, "").trim().toLowerCase() === username) {
      return {
        baris: i + 1,
        nama: String(rows[i][1]),
        hash: String(rows[i][2]),
        salt: String(rows[i][3]),
        peran: normalPeran(rows[i][6]),
        nim: normalNIM(rows[i][7])
      };
    }
  }
  return null;
}

// NIM dibandingkan sebagai teks: tanpa spasi, tanpa tanda kutip di depan
function normalNIM(nilai) {
  return String(nilai == null ? "" : nilai).replace(/^'/, "").replace(/\s/g, "").toLowerCase();
}

// Cari anggota di Data_Kartu berdasarkan NIM (kolom E)
function cariKartuNIM(nim) {
  const sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_KARTU);
  if (!sheet || !nim) return null;
  const rows = sheet.getDataRange().getDisplayValues();
  for (let i = 1; i < rows.length; i++) {
    if (normalUID(rows[i][1]) && normalNIM(rows[i][4]) === nim) {
      return {
        nama: String(rows[i][2] || "").trim(),
        aktif: String(rows[i][5] || "").toLowerCase().trim() === "aktif"
      };
    }
  }
  return null;
}

// Isi kolom Peran selain Owner/Pengelola dianggap Pengguna (hanya melihat)
function normalPeran(nilai) {
  const p = String(nilai || "").trim().toLowerCase();
  return (p === "owner" || p === "pengelola") ? "Owner" : "Pengguna";
}

function daftarAkun(data) {
  const props = PropertiesService.getScriptProperties();
  const kodeAkses = props.getProperty("KODE_AKSES") || "";
  const kodeOwner = props.getProperty("KODE_OWNER") || "";
  const kodeMasuk = String(data.kodeAkses || "").trim();
  const nim = normalNIM(data.nim);
  const username = nim;   // NIM dipakai sebagai username
  const password = String(data.password || "");

  if (!kodeAkses) {
    return { status: "ERROR", message: "Kode akses belum diatur. Isi KODE_AKSES di Script Properties Apps Script." };
  }
  let peran;
  if (kodeOwner && kodeMasuk === kodeOwner) peran = "Owner";
  else if (kodeMasuk === kodeAkses) peran = "Pengguna";
  else return { status: "ERROR", field: "kodeAkses", message: "Kode akses salah. Minta kode ke pengurus." };
  if (!/^[a-z0-9._-]{3,30}$/.test(nim)) {
    return { status: "ERROR", field: "nim", message: "Tulis NIM tanpa spasi, seperti yang tercatat di kartu." };
  }
  const anggota = cariKartuNIM(nim);
  if (!anggota) {
    return { status: "ERROR", field: "nim", message: "NIM ini belum terdaftar di Data_Kartu. Minta Owner mendaftarkan kartumu dulu." };
  }
  if (!anggota.aktif) {
    return { status: "ERROR", field: "nim", message: "Kartu dengan NIM ini berstatus nonaktif. Hubungi Owner." };
  }
  const nama = anggota.nama || nim;
  if (password.length < 8) {
    return { status: "ERROR", field: "password", message: "Kata sandi minimal 8 karakter." };
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const sheet = sheetPengguna();
    if (cariPengguna(sheet, username)) {
      return { status: "ERROR", field: "nim", message: "NIM ini sudah punya akun. Silakan masuk, atau minta Owner menghapus akun lama jika lupa kata sandi." };
    }
    const salt = Utilities.getUuid();
    const zona = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
    const dibuat = Utilities.formatDate(new Date(), zona, "dd/MM/yyyy HH:mm:ss");
    // Username dan NIM disimpan sebagai teks supaya angka panjang tidak berubah format
    const baris = sheet.getLastRow() + 1;
    sheet.getRange(baris, 1).setNumberFormat("@");
    sheet.getRange(baris, 8).setNumberFormat("@");
    sheet.getRange(baris, 1, 1, 8).setValues([[username, nama, hashPassword(password, salt), salt, dibuat, "", peran, nim]]);
    return {
      status: "success",
      username: username,
      nama: nama,
      peran: peran,
      message: "Akun " + (peran === "Owner" ? "Owner" : "Pengguna") + " untuk " + nama + " dibuat. Silakan masuk."
    };
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function masukAkun(data) {
  // Bisa diisi NIM atau username lama
  const username = String(data.username || "").replace(/\s/g, "").toLowerCase();
  const password = String(data.password || "");
  const cache = CacheService.getScriptCache();
  const kunciGagal = "gagal_" + username;
  const jumlahGagal = Number(cache.get(kunciGagal) || 0);

  if (jumlahGagal >= MAKS_GAGAL_LOGIN) {
    return { status: "ERROR", message: "Terlalu banyak percobaan masuk. Coba lagi 10 menit lagi." };
  }

  const sheet = sheetPengguna();
  const pengguna = username ? cariPengguna(sheet, username) : null;
  if (!pengguna || hashPassword(password, pengguna.salt) !== pengguna.hash) {
    cache.put(kunciGagal, String(jumlahGagal + 1), 600);
    return { status: "ERROR", message: "NIM atau kata sandi salah." };
  }

  cache.remove(kunciGagal);
  const token = Utilities.getUuid().replace(/-/g, "") + Utilities.getUuid().replace(/-/g, "");
  cache.put("sesi_" + token, JSON.stringify({ u: username, n: pengguna.nama }), DURASI_SESI_DETIK);
  // Peran tidak disimpan di sesi: selalu dibaca ulang dari sheet Pengguna,
  // jadi perubahan peran di kolom G langsung berlaku tanpa login ulang.

  const zona = SpreadsheetApp.getActiveSpreadsheet().getSpreadsheetTimeZone();
  sheet.getRange(pengguna.baris, 6).setValue(Utilities.formatDate(new Date(), zona, "dd/MM/yyyy HH:mm:ss"));

  return {
    status: "success",
    token: token,
    username: username,
    nama: pengguna.nama,
    peran: pengguna.peran,
    berlakuDetik: DURASI_SESI_DETIK
  };
}

function ambilSesi(token) {
  if (!token) return null;
  const cache = CacheService.getScriptCache();
  const isi = cache.get("sesi_" + token);
  if (!isi) return null;
  cache.put("sesi_" + token, isi, DURASI_SESI_DETIK);   // perpanjang sesi saat dipakai
  return JSON.parse(isi);
}

function hapusSesi(token) {
  if (token) CacheService.getScriptCache().remove("sesi_" + token);
}

// ---------- Data dashboard ----------

function dataDashboard(sesi) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const zona = ss.getSpreadsheetTimeZone();
  const dataSheet = ss.getSheetByName(SHEET_KARTU);
  const logSheet = ss.getSheetByName(SHEET_LOG);
  if (!dataSheet || !logSheet) {
    throw new Error("Sheet Data_Kartu atau Log_Akses tidak ditemukan");
  }

  // getDisplayValues: ambil teks persis seperti yang tampil di Sheets
  const kartuRows = dataSheet.getDataRange().getDisplayValues();
  const kartu = [];
  const peta = {};   // UID tanpa nol depan -> id kartu

  for (let i = 1; i < kartuRows.length; i++) {
    const uid = normalUID(kartuRows[i][1]);
    if (!uid) continue;
    const id = kartu.length + 1;
    peta[uid.replace(/^0+/, "")] = id;
    kartu.push({
      id: id,
      uid4: uid.slice(-4),
      nama: String(kartuRows[i][2] || "-").trim(),
      role: String(kartuRows[i][3] || "-").trim(),
      nim: String(kartuRows[i][4] || "-").trim(),
      status: String(kartuRows[i][5] || "").toLowerCase().trim() === "aktif" ? "Aktif" : "Nonaktif"
    });
  }

  const logRows = logSheet.getDataRange().getDisplayValues();
  const log = [];
  for (let i = 1; i < logRows.length; i++) {
    const r = logRows[i];
    if (!r[1] && !r[3]) continue;   // baris kosong
    const uid = normalUID(r[3]);
    log.push({
      no: Number(r[0]) || i,
      tanggal: r[1],
      waktu: r[2],
      uid4: uid.slice(-4),
      kartuId: peta[uid.replace(/^0+/, "")] || 0,
      nama: r[4],
      role: r[5],
      nim: r[6],
      keterangan: String(r[7] || "").trim(),
      siklus: Number(r[8]) || 0,
      sumber: String(r[9] || "").trim()
    });
  }

  const akun = cariPengguna(sheetPengguna(), sesi.u);
  const peran = akun ? akun.peran : "Pengguna";

  // Daftar hari (siklus) dihitung dari semua tap, supaya Pengguna tetap
  // melihat hari yang sedang berjalan walaupun belum menempelkan kartu.
  const hari = daftarHari(log);

  if (peran !== "Owner") {
    // Pengguna hanya menerima kartu dan riwayat miliknya sendiri
    const nimAkun = akun ? akun.nim : "";
    const milik = nimAkun ? kartu.filter((k) => normalNIM(k.nim) === nimAkun) : [];
    const id = {};
    milik.forEach((k) => { id[k.id] = true; });
    return {
      status: "success",
      pengguna: sesi.n,
      peran: peran,
      milik: milik.length ? { nama: milik[0].nama, nim: milik[0].nim } : null,
      diperbarui: Utilities.formatDate(new Date(), zona, "HH:mm:ss"),
      hari: hari,
      kartu: milik,
      log: log.filter((e) => id[e.kartuId])
    };
  }

  return {
    status: "success",
    pengguna: sesi.n,
    peran: peran,
    hari: hari,
    diperbarui: Utilities.formatDate(new Date(), zona, "HH:mm:ss"),
    kartu: kartu,
    log: log
  };
}

// Satu entri per siklus: tanggal dan jam tap pertamanya
function daftarHari(log) {
  const peta = {};
  log.forEach(function (e) {
    if (!e.siklus) return;
    const t = String(e.tanggal).split("/");
    const kunci = t.length === 3 ? t[2] + t[1] + t[0] + " " + e.waktu : "";
    const ada = peta[e.siklus];
    if (!ada || kunci < ada.kunci) peta[e.siklus] = { kunci: kunci, siklus: e.siklus, tanggal: e.tanggal, waktu: e.waktu };
  });
  return Object.keys(peta).map((k) => ({ siklus: peta[k].siklus, tanggal: peta[k].tanggal, waktu: peta[k].waktu }));
}

// ---------- Reset presensi (khusus Owner) ----------
// Membatalkan MASUK dan PULANG seorang anggota di satu siklus, misalnya
// karena titip absen. Baris aslinya tidak dihapus: keterangannya diberi
// akhiran "(DIRESET)" supaya tidak dihitung lagi, lalu satu baris catatan
// "DIRESET OLEH <username>" ditambahkan. Setelah direset, anggota itu
// kembali berstatus belum hadir dan bisa tap MASUK lagi di siklus itu.

function resetPresensi(sesi, data) {
  const akun = cariPengguna(sheetPengguna(), sesi.u);
  if (!akun || akun.peran !== "Owner") {
    return { status: "ERROR", kode: "PERAN", message: "Hanya Owner yang bisa mereset presensi." };
  }

  const kartuId = Number(data.kartuId);
  const uid4 = String(data.uid4 || "").toUpperCase();
  const siklus = Number(data.siklus);
  const alasan = String(data.alasan || "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (!Number.isInteger(kartuId) || kartuId < 1 || !Number.isInteger(siklus) || siklus < 1) {
    return { status: "ERROR", message: "Data reset tidak lengkap." };
  }

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const dataSheet = ss.getSheetByName(SHEET_KARTU);
    const logSheet = ss.getSheetByName(SHEET_LOG);

    // Cari kartu dengan urutan yang sama seperti dataDashboard()
    const kartuRows = dataSheet.getDataRange().getDisplayValues();
    let kartu = null;
    let id = 0;
    for (let i = 1; i < kartuRows.length; i++) {
      const uid = normalUID(kartuRows[i][1]);
      if (!uid) continue;
      id++;
      if (id === kartuId) {
        kartu = { uid: uid, nama: kartuRows[i][2], role: kartuRows[i][3], nim: kartuRows[i][4] };
        break;
      }
    }
    if (!kartu || kartu.uid.slice(-4) !== uid4) {
      return { status: "ERROR", message: "Data kartu berubah sejak halaman dimuat. Muat ulang lalu coba lagi." };
    }

    const logRows = logSheet.getDataRange().getValues();
    let direset = 0;
    for (let i = 1; i < logRows.length; i++) {
      const ket = String(logRows[i][7] || "").trim().toUpperCase();
      if ((ket === "MASUK" || ket === "PULANG") &&
          Number(logRows[i][8]) === siklus &&
          samaUID(logRows[i][3], kartu.uid)) {
        logSheet.getRange(i + 1, 8).setValue(ket + " (DIRESET)");
        direset++;
      }
    }
    if (direset === 0) {
      return { status: "ERROR", message: kartu.nama + " belum punya presensi MASUK atau PULANG di siklus ini." };
    }

    simpanPresensi({
      ss: ss,
      logSheet: logSheet,
      uid: kartu.uid,
      siklus: siklus,
      waktu: new Date(),
      sumber: "WEB"
    }, kartu.nama, kartu.role, kartu.nim,
       "DIRESET OLEH " + sesi.u + (alasan ? ": " + alasan : ""));

    return {
      status: "success",
      direset: direset,
      message: "Presensi " + kartu.nama + " direset. Statusnya kembali belum hadir."
    };
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

// =====================================================================
// RESPONS JSON
// =====================================================================
function buatRespons(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}