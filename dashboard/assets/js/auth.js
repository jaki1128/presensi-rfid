// =====================================================================
// Halaman masuk / buat akun
// =====================================================================
(function () {
  "use strict";

  const api = window.PresensiAPI;
  if (api.ambilSesi()) {
    location.replace("dashboard.html");
    return;
  }

  const slider = document.getElementById("slider");
  const formMasuk = document.getElementById("formMasuk");
  const formDaftar = document.getElementById("formDaftar");
  const kurangiGerak = window.matchMedia("(prefers-reduced-motion: reduce)");

  if (api.DEMO) document.getElementById("catatanDemo").hidden = false;

  // ---------- ganti panel ----------
  function setPanel(nama, fokus) {
    const masuk = nama === "masuk";
    slider.dataset.panel = masuk ? "masuk" : "daftar";
    document.querySelector(".formulir--masuk").inert = !masuk;
    document.querySelector(".formulir--daftar").inert = masuk;
    document.querySelector(".overlay-kanan").inert = !masuk;
    document.querySelector(".overlay-kiri").inert = masuk;
    if (fokus) {
      setTimeout(function () {
        const el = document.getElementById(masuk ? "masukUsername" : "daftarNama");
        if (el) el.focus({ preventScroll: true });
      }, kurangiGerak.matches ? 0 : 420);
    }
  }

  document.querySelectorAll("[data-ke]").forEach(function (btn) {
    btn.addEventListener("click", function () { setPanel(btn.dataset.ke, true); });
  });

  // ---------- video panel ----------
  // Satu video di jendela yang bergeser: tetap diputar saat panel digeser
  // ke kiri maupun ke kanan. Berhenti hanya jika "kurangi gerakan" aktif.
  const video = document.querySelector(".video-panel");
  function aturVideo() {
    if (!video) return;
    if (kurangiGerak.matches) {
      video.pause();
      return;
    }
    const p = video.play();
    if (p && p.catch) p.catch(function () { /* autoplay ditolak: poster tetap tampil */ });
  }
  aturVideo();
  if (kurangiGerak.addEventListener) kurangiGerak.addEventListener("change", aturVideo);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) aturVideo();
  });

  // ---------- pesan dari halaman lain ----------
  const q = new URLSearchParams(location.search);
  setPanel(q.get("panel") === "daftar" ? "daftar" : "masuk", false);
  if (q.get("pesan") === "sesi") tulisPesan("pesanMasuk", "Sesi berakhir. Silakan masuk lagi.", "galat");
  if (q.get("pesan") === "keluar") tulisPesan("pesanMasuk", "Kamu sudah keluar dari dashboard.", "sukses");

  // ---------- lihat / sembunyikan kata sandi ----------
  document.querySelectorAll(".sandi button").forEach(function (btn) {
    btn.addEventListener("click", function () {
      const input = document.getElementById(btn.getAttribute("aria-controls"));
      const tampil = input.type === "password";
      input.type = tampil ? "text" : "password";
      btn.textContent = tampil ? "Sembunyikan" : "Lihat";
      btn.setAttribute("aria-pressed", String(tampil));
    });
  });

  // ---------- bantu ----------
  function tulisPesan(id, teks, jenis) {
    const el = document.getElementById(id);
    el.textContent = teks || "";
    el.className = "pesan" + (jenis ? " pesan--" + jenis : "");
  }

  function tandaiSalah(form, nama) {
    form.querySelectorAll("input").forEach(function (i) { i.removeAttribute("aria-invalid"); });
    if (!nama) return;
    const input = form.querySelector('[name="' + nama + '"]');
    if (input) {
      input.setAttribute("aria-invalid", "true");
      input.focus();
      // goyang sekali supaya kolom yang salah langsung terlihat
      input.classList.remove("goyang");
      void input.offsetWidth;
      input.classList.add("goyang");
      input.addEventListener("animationend", function () { input.classList.remove("goyang"); }, { once: true });
    }
  }

  function sibuk(form, ya, teks) {
    const btn = form.querySelector('button[type="submit"]');
    if (ya) {
      btn.dataset.teks = btn.textContent;
      btn.textContent = teks;
      btn.disabled = true;
    } else {
      btn.textContent = btn.dataset.teks || btn.textContent;
      btn.disabled = false;
    }
  }

  // ---------- masuk ----------
  formMasuk.addEventListener("submit", async function (e) {
    e.preventDefault();
    const username = formMasuk.username.value.trim().toLowerCase();
    const password = formMasuk.password.value;
    tandaiSalah(formMasuk, null);

    if (!username) { tulisPesan("pesanMasuk", "Isi username.", "galat"); tandaiSalah(formMasuk, "username"); return; }
    if (!password) { tulisPesan("pesanMasuk", "Isi kata sandi.", "galat"); tandaiSalah(formMasuk, "password"); return; }

    sibuk(formMasuk, true, "Memeriksa...");
    tulisPesan("pesanMasuk", "", null);
    try {
      const hasil = await api.masuk(username, password);
      if (hasil.status === "success") {
        api.simpanSesi({
          token: hasil.token,
          nama: hasil.nama,
          username: hasil.username,
          peran: hasil.peran || "Pengguna",
          kedaluwarsa: Date.now() + (Number(hasil.berlakuDetik) || 21600) * 1000
        });
        tulisPesan("pesanMasuk", "Berhasil masuk. Membuka dashboard...", "sukses");
        const tombol = formMasuk.querySelector('button[type="submit"]');
        tombol.textContent = "Berhasil";
        setTimeout(function () { location.href = "dashboard.html"; }, kurangiGerak.matches ? 0 : 260);
        return;
      }
      tulisPesan("pesanMasuk", hasil.message || "Gagal masuk.", "galat");
      tandaiSalah(formMasuk, "password");
    } catch (err) {
      tulisPesan("pesanMasuk", err.message, "galat");
    }
    sibuk(formMasuk, false);
  });

  // ---------- buat akun ----------
  formDaftar.addEventListener("submit", async function (e) {
    e.preventDefault();
    const data = {
      nama: formDaftar.nama.value.trim(),
      username: formDaftar.username.value.trim().toLowerCase(),
      password: formDaftar.password.value,
      kodeAkses: formDaftar.kodeAkses.value.trim()
    };
    tandaiSalah(formDaftar, null);

    const cek = [
      ["nama", data.nama.length >= 2, "Nama minimal 2 karakter."],
      ["username", /^[a-z0-9._-]{3,30}$/.test(data.username), "Username 3 sampai 30 karakter: huruf kecil, angka, titik, garis bawah, atau strip."],
      ["password", data.password.length >= 8, "Kata sandi minimal 8 karakter."],
      ["kodeAkses", data.kodeAkses.length > 0, "Isi kode akses dari pengurus."]
    ];
    for (const [nama, lolos, pesan] of cek) {
      if (!lolos) { tulisPesan("pesanDaftar", pesan, "galat"); tandaiSalah(formDaftar, nama); return; }
    }

    sibuk(formDaftar, true, "Membuat akun...");
    tulisPesan("pesanDaftar", "", null);
    try {
      const hasil = await api.daftar(data);
      if (hasil.status === "success") {
        formDaftar.reset();
        formMasuk.username.value = hasil.username || data.username;
        setPanel("masuk", false);
        tulisPesan("pesanMasuk", (hasil.peran === "Owner" ? "Akun Owner" : hasil.peran === "Pengguna" ? "Akun Pengguna" : "Akun") + " dibuat. Masukkan kata sandi untuk masuk.", "sukses");
        setTimeout(function () { formMasuk.password.focus({ preventScroll: true }); }, kurangiGerak.matches ? 0 : 420);
      } else {
        tulisPesan("pesanDaftar", hasil.message || "Gagal membuat akun.", "galat");
        tandaiSalah(formDaftar, hasil.field || null);
      }
    } catch (err) {
      tulisPesan("pesanDaftar", err.message, "galat");
    }
    sibuk(formDaftar, false);
  });
})();