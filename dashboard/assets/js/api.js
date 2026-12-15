// =====================================================================
// Komunikasi dengan Google Apps Script + penyimpanan sesi
// Request memakai Content-Type text/plain agar tidak memicu preflight CORS
// (Apps Script tidak melayani request OPTIONS).
// =====================================================================
(function () {
  "use strict";

  const cfg = window.PRESENSI_CONFIG || {};
  const API_URL = String(cfg.API_URL || "").trim();
  const DEMO = !API_URL || API_URL.indexOf("ISI_") !== -1;
  const KUNCI = "presensi_rfid_sesi";
  let sesiMemori = null;

  // ---------- sesi ----------
  function simpanSesi(sesi) {
    sesiMemori = sesi;
    try { localStorage.setItem(KUNCI, JSON.stringify(sesi)); } catch (e) { /* mode privat */ }
  }

  function ambilSesi() {
    let sesi = sesiMemori;
    try {
      const teks = localStorage.getItem(KUNCI);
      if (teks) sesi = JSON.parse(teks);
    } catch (e) { /* abaikan */ }
    if (!sesi || !sesi.token) return null;
    if (sesi.kedaluwarsa && Date.now() > sesi.kedaluwarsa) {
      hapusSesi();
      return null;
    }
    return sesi;
  }

  function hapusSesi() {
    sesiMemori = null;
    try { localStorage.removeItem(KUNCI); } catch (e) { /* abaikan */ }
  }

  // ---------- request ----------
  async function kirim(payload) {
    let res;
    try {
      res = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      throw new Error("Tidak bisa terhubung ke server. Periksa koneksi internet dan API_URL di config.js.");
    }
    if (!res.ok) throw new Error("Server membalas HTTP " + res.status + ".");
    try {
      return await res.json();
    } catch (e) {
      throw new Error("Balasan server bukan JSON. Pastikan Apps Script sudah di-deploy sebagai Web App dengan akses Anyone.");
    }
  }

  async function masuk(username, password) {
    if (DEMO) {
      await jeda(500);
      return { status: "success", token: "demo", username: username, nama: rapikanNama(username), peran: "Owner", berlakuDetik: 21600 };
    }
    return kirim({ action: "login", username: username, password: password });
  }

  async function daftar(data) {
    if (DEMO) {
      await jeda(500);
      if (String(data.kodeAkses).trim().toUpperCase() !== "DEMO") {
        return { status: "ERROR", field: "kodeAkses", message: "Kode akses salah. Di mode demo, kode aksesnya DEMO." };
      }
      return { status: "success", username: data.nim, nama: "Anisa Rahmawati", peran: "Pengguna", message: "Akun dibuat. Silakan masuk." };
    }
    return kirim(Object.assign({ action: "register" }, data));
  }

  async function keluar(token) {
    if (DEMO) return { status: "success" };
    try { return await kirim({ action: "logout", token: token }); } catch (e) { return { status: "success" }; }
  }

  async function dashboard(token) {
    if (DEMO) {
      await jeda(350);
      return window.PresensiDemo ? window.PresensiDemo.data() : { status: "ERROR", message: "Data demo tidak tersedia." };
    }
    return kirim({ action: "dashboard", token: token });
  }

  async function reset(token, data) {
    if (DEMO) {
      await jeda(450);
      return window.PresensiDemo ? window.PresensiDemo.reset(data) : { status: "ERROR", message: "Data demo tidak tersedia." };
    }
    return kirim(Object.assign({ action: "reset", token: token }, data));
  }

  function jeda(ms) { return new Promise((r) => setTimeout(r, ms)); }

  function rapikanNama(u) {
    return String(u || "").replace(/[._-]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) || "Pengurus";
  }

  window.PresensiAPI = {
    DEMO: DEMO,
    REFRESH_MS: (Number(cfg.REFRESH_DETIK) || 30) * 1000,
    masuk: masuk,
    daftar: daftar,
    keluar: keluar,
    dashboard: dashboard,
    reset: reset,
    simpanSesi: simpanSesi,
    ambilSesi: ambilSesi,
    hapusSesi: hapusSesi
  };
})();