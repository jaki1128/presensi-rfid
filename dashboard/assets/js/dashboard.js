// =====================================================================
// Dashboard presensi
// =====================================================================
(function () {
  "use strict";

  const api = window.PresensiAPI;
  const sesi = api.ambilSesi();
  if (!sesi) {
    location.replace("index.html");
    return;
  }

  // Keterangan yang ditulis Apps Script di kolom H Log_Akses
  const KET = {
    "MASUK": { teks: "Masuk", kelas: "masuk" },
    "PULANG": { teks: "Pulang", kelas: "pulang" },
    "MASUK (ULANG)": { teks: "Masuk ulang", kelas: "ulang" },
    "PULANG (ULANG)": { teks: "Pulang ulang", kelas: "ulang" },
    "PULANG (BELUM MASUK)": { teks: "Pulang tanpa masuk", kelas: "masalah" },
    "MASUK (DITOLAK)": { teks: "Masuk ditolak", kelas: "masalah" },
    "MASUK (DITOLAK, LUPA PULANG)": { teks: "Masuk ditolak, lupa pulang", kelas: "masalah" },
    "PULANG (TUTUP SIKLUS LALU)": { teks: "Pulang menutup siklus lalu", kelas: "ulang" },
    "MASUK (DIRESET)": { teks: "Masuk direset", kelas: "reset" },
    "PULANG (DIRESET)": { teks: "Pulang direset", kelas: "reset" },
    "TIDAK TERDAFTAR": { teks: "Kartu tidak terdaftar", kelas: "masalah" },
    "NONAKTIF": { teks: "Kartu nonaktif", kelas: "masalah" }
  };
  const kurangiGerak = window.matchMedia("(prefers-reduced-motion: reduce)");
  const BULAN = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const HARI = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
  const PER_HALAMAN = 50;

  const el = {
    pilihSiklus: document.getElementById("pilihSiklus"),
    diperbarui: document.getElementById("diperbarui"),
    tandaLive: document.getElementById("tandaLive"),
    tombolMuat: document.getElementById("tombolMuat"),
    tombolKeluar: document.getElementById("tombolKeluar"),
    namaPengguna: document.getElementById("namaPengguna"),
    bannerGalat: document.getElementById("bannerGalat"),
    bannerDemo: document.getElementById("bannerDemo"),
    kalimatUtama: document.getElementById("kalimatUtama"),
    kalimatSub: document.getElementById("kalimatSub"),
    pitaHadir: document.querySelector(".pita-hadir"),
    pitaPulang: document.querySelector(".pita-pulang"),
    daftarAnggota: document.getElementById("daftarAnggota"),
    papanKosong: document.getElementById("papanKosong"),
    isiLog: document.getElementById("isiLog"),
    logKosong: document.getElementById("logKosong"),
    tombolLebih: document.getElementById("tombolLebih"),
    cariLog: document.getElementById("cariLog"),
    semuaSiklus: document.getElementById("semuaSiklus"),
    daftarCek: document.getElementById("daftarCek"),
    cekKosong: document.getElementById("cekKosong"),
    peranPengguna: document.getElementById("peranPengguna"),
    judulPapan: document.getElementById("judulPapan"),
    judulRiwayat: document.getElementById("judulRiwayat"),
    cekLead: document.querySelector(".cek-lead"),
    bannerInfo: document.getElementById("bannerInfo"),
    dialogReset: document.getElementById("dialogReset"),
    formReset: document.getElementById("formReset"),
    teksReset: document.getElementById("teksReset"),
    alasanReset: document.getElementById("alasanReset"),
    pesanReset: document.getElementById("pesanReset"),
    batalReset: document.getElementById("batalReset"),
    setujuReset: document.getElementById("setujuReset")
  };

  const state = {
    data: null,
    siklus: null,
    ikutiTerbaru: true,
    saringPapan: "semua",
    saringLog: "semua",
    cari: "",
    batas: PER_HALAMAN,
    statusLama: null,
    sedangMuat: false,
    terakhirMuat: 0,
    nyalakan: true,
    muatLagi: false,
    peran: sesi.peran === "Owner" ? "Owner" : "Pengguna",
    resetKartu: null
  };

  el.namaPengguna.textContent = sesi.nama || sesi.username || "";
  tulisPeran();

  function owner() { return state.peran === "Owner"; }

  function tulisPeran() {
    el.peranPengguna.textContent = state.peran;
    el.peranPengguna.className = "peran" + (owner() ? " peran--owner" : "");
    el.peranPengguna.title = (sesi.nama || sesi.username || "") + ": " +
      (owner() ? "bisa melihat dan mereset presensi" : "hanya bisa melihat");
    el.peranPengguna.hidden = false;
    // Pengguna hanya melihat kartunya sendiri
    document.body.classList.toggle("mode-pribadi", !owner());
    el.judulPapan.textContent = owner() ? "Papan hadir" : "Status kamu";
    el.judulRiwayat.textContent = owner() ? "Riwayat tap" : "Riwayat tap kamu";
    el.cekLead.textContent = owner()
      ? "Tap yang ditolak alat dan presensi yang direset Owner pada hari yang dipilih."
      : "Tap kartumu yang ditolak alat atau direset Owner pada hari yang dipilih.";
  }
  if (api.DEMO) el.bannerDemo.hidden = false;

  // ---------- bantu ----------
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c];
    });
  }

  function ketKey(e) { return String(e.keterangan || "").trim().toUpperCase(); }
  // Baris catatan reset: "DIRESET OLEH <username>" atau "DIRESET OLEH <username>: <alasan>"
  function infoKet(e) {
    const k = ketKey(e);
    if (KET[k]) return KET[k];
    if (/^DIRESET OLEH /.test(k)) {
      const sisa = String(e.keterangan).trim().slice(13);
      const titik = sisa.indexOf(":");
      return {
        teks: "Direset oleh " + (titik < 0 ? sisa : sisa.slice(0, titik)).trim(),
        kelas: "reset",
        alasan: titik < 0 ? "" : sisa.slice(titik + 1).trim(),
        catatanReset: true
      };
    }
    return { teks: e.keterangan || "-", kelas: "ulang" };
  }
  function bermasalah(e) { return infoKet(e).kelas === "masalah"; }
  function offline(e) { return /^OFFLINE/i.test(e.sumber || ""); }

  // "dd/MM/yyyy" + "HH:mm:ss" -> angka untuk diurutkan
  function cap(e) {
    const t = String(e.tanggal || "").split("/");
    const w = String(e.waktu || "").split(":");
    if (t.length !== 3) return 0;
    return Date.UTC(+t[2], +t[1] - 1, +t[0], +w[0] || 0, +w[1] || 0, +w[2] || 0);
  }

  function tanggalPendek(tgl) {
    const t = String(tgl || "").split("/");
    if (t.length !== 3) return tgl || "";
    return (+t[0]) + " " + (BULAN[+t[1] - 1] || t[1]) + " " + t[2];
  }

  function jamMenit(waktu) { return String(waktu || "").slice(0, 5); }

  // "15/12/2026" -> "Selasa, 15 Des 2026"
  function tanggalHari(tgl) {
    const t = String(tgl || "").split("/");
    if (t.length !== 3) return tgl || "-";
    const d = new Date(+t[2], +t[1] - 1, +t[0]);
    return HARI[d.getDay()] + ", " + tanggalPendek(tgl);
  }

  function hariIniTeks() {
    const d = new Date();
    const dua = (n) => String(n).padStart(2, "0");
    return dua(d.getDate()) + "/" + dua(d.getMonth() + 1) + "/" + d.getFullYear();
  }

  // Satu siklus = satu pilihan hari. Kalau dalam satu tanggal ada lebih
  // dari satu siklus, diberi keterangan sesi ke berapa.
  function labelHari(s) {
    return tanggalHari(s.tanggal) + (s.jumlahSesi > 1 ? " (sesi " + s.sesi + ")" : "");
  }

  // Untuk kalimat ringkasan: "hari ini" atau "pada Senin, 14 Des 2026"
  function frasaHari(s) {
    if (!s) return "";
    const sesi = s.jumlahSesi > 1 ? " (sesi " + s.sesi + ")" : "";
    return (s.tanggal === hariIniTeks() ? "hari ini" : "pada " + tanggalHari(s.tanggal)) + sesi;
  }

  function infoSiklus(siklus) {
    return daftarSiklus(state.data).find((s) => s.siklus === siklus) || null;
  }

  // ---------- data ----------
  // Sumber daftar hari: data.hari dari server (semua siklus), atau riwayat tap
  function daftarSiklus(data) {
    const peta = new Map();
    const sumber = data && Array.isArray(data.hari) && data.hari.length ? data.hari : ((data && data.log) || []);
    sumber.forEach(function (e) {
      if (!e.siklus) return;
      const c = cap(e);
      const ada = peta.get(e.siklus);
      if (!ada || c < ada.cap) peta.set(e.siklus, { siklus: e.siklus, cap: c, tanggal: e.tanggal });
    });
    const daftar = Array.from(peta.values()).sort((a, b) => b.siklus - a.siklus);
    const perTanggal = {};
    daftar.slice().reverse().forEach(function (s) {
      perTanggal[s.tanggal] = (perTanggal[s.tanggal] || 0) + 1;
      s.sesi = perTanggal[s.tanggal];
    });
    daftar.forEach(function (s) { s.jumlahSesi = perTanggal[s.tanggal]; });
    return daftar;
  }

  function hitungPapan(data, siklus) {
    const aktif = data.kartu.filter((k) => k.status === "Aktif");
    const urut = data.log.filter((e) => e.siklus === siklus).sort((a, b) => cap(a) - cap(b) || a.no - b.no);
    return aktif.map(function (k) {
      const milik = urut.filter((e) => e.kartuId === k.id);
      const masuk = milik.find((e) => ketKey(e) === "MASUK");
      const pulang = milik.find((e) => ketKey(e) === "PULANG");
      return {
        kartu: k,
        masuk: masuk,
        pulang: pulang,
        status: pulang ? "pulang" : (masuk ? "hadir" : "belum"),
        offline: [masuk, pulang].some((e) => e && offline(e))
      };
    });
  }

  // ---------- render ----------
  function render() {
    const data = state.data;
    if (!data) return;

    const siklusList = daftarSiklus(data);
    const terbaru = siklusList.length ? siklusList[0].siklus : null;
    if (state.siklus == null || state.ikutiTerbaru || !siklusList.some((s) => s.siklus === state.siklus)) {
      state.siklus = terbaru;
    }

    // pilihan hari (satu pilihan = satu siklus)
    el.pilihSiklus.innerHTML = siklusList.length
      ? siklusList.map(function (s) {
          return '<option value="' + s.siklus + '"' + (s.siklus === state.siklus ? " selected" : "") +
            ' title="Siklus ' + s.siklus + '">' + esc(labelHari(s)) + "</option>";
        }).join("")
      : "<option>Belum ada presensi</option>";
    el.pilihSiklus.disabled = !siklusList.length;

    el.diperbarui.textContent = "Diperbarui pukul " + (data.diperbarui || "-");
    el.tandaLive.title = "Data dimuat ulang otomatis. Diperbarui pukul " + (data.diperbarui || "-");

    const papan = state.siklus == null ? hitungPapan(data, -1) : hitungPapan(data, state.siklus);
    renderRingkas(papan, data);
    renderPapan(papan);
    renderCek(data);
    renderLog(data);
  }

  // ---------- kalimat ringkasan dengan angka yang berhitung ----------
  // Pola memakai {a}, {b}, ... untuk angka yang dihitung naik/turun dan
  // {s} untuk keterangan hari (tidak dihitung).
  const angkaLama = {};
  function tulisKalimat(el, pola, nilai, kunci) {
    const identitas = pola + "|" + nilai.s;
    const sama = el.dataset.pola === identitas;
    el.dataset.pola = identitas;
    let i = 0;
    const html = esc(pola).replace(/\{(\w)\}/g, function (_, k) {
      if (k === "s") return "<span>" + esc(nilai.s) + "</span>";
      return '<span class="angka" data-k="' + k + '">' + (i++, "") + "</span>";
    });
    if (!sama) el.innerHTML = html;
    el.querySelectorAll(".angka").forEach(function (span) {
      const k = span.dataset.k;
      const ke = nilai[k];
      const id = kunci + k;
      // pertama kali: hanya jumlah yang hadir yang berhitung dari 0
      const dari = id in angkaLama ? angkaLama[id] : (k === "a" ? 0 : ke);
      angkaLama[id] = ke;
      hitung(span, dari, ke);
    });
  }

  function hitung(span, dari, ke) {
    if (kurangiGerak.matches || dari === ke) { span.textContent = ke; return; }
    const mulai = performance.now();
    const lama = Math.min(900, 380 + Math.abs(ke - dari) * 30);
    cancelAnimationFrame(span._raf);
    (function langkah(t) {
      const p = Math.min(1, (t - mulai) / lama);
      const e = 1 - Math.pow(1 - p, 3);
      span.textContent = Math.round(dari + (ke - dari) * e);
      if (p < 1) span._raf = requestAnimationFrame(langkah);
    })(mulai);
  }

  function renderRingkas(papan, data) {
    const total = papan.length;
    const hadir = papan.filter((p) => p.status === "hadir").length;
    const pulang = papan.filter((p) => p.status === "pulang").length;
    const belum = total - hadir - pulang;
    const datang = hadir + pulang;
    const masalah = data.log.filter((e) => e.siklus === state.siklus && bermasalah(e)).length;
    const n = { a: datang, b: total, c: pulang, d: belum, e: masalah, s: frasaHari(infoSiklus(state.siklus)) };

    let utama, sub;
    if (!owner()) {
      const p = papan[0];
      if (!p) {
        utama = "Kartumu belum terhubung dengan akun ini.";
        sub = "Minta Owner memastikan NIM di Data_Kartu sama dengan NIM akunmu.";
      } else if (state.siklus == null) {
        utama = "Belum ada presensi yang tercatat.";
        sub = "Riwayatmu akan muncul setelah kartu ditempelkan di alat presensi.";
      } else if (p.status === "pulang") {
        utama = "Kamu sudah pulang {s}.";
        sub = (p.masuk ? "Masuk pukul " + jamMenit(p.masuk.waktu) + ", pulang" : "Pulang") + " pukul " + jamMenit(p.pulang.waktu) + ".";
      } else if (p.status === "hadir") {
        utama = "Kamu sudah hadir {s}.";
        sub = "Tercatat masuk pukul " + jamMenit(p.masuk.waktu) + ". Jangan lupa tap PULANG.";
      } else {
        utama = "Kamu belum menempelkan kartu {s}.";
        sub = "Tempelkan kartu di alat saat mode MASUK.";
      }
      if (masalah) sub += " {e} tap ditolak, lihat bagian Perlu dicek.";
    } else if (state.siklus == null) {
      utama = "Belum ada kartu yang ditempelkan.";
      sub = "Papan akan terisi begitu anggota menempelkan kartu di alat presensi.";
    } else if (total === 0) {
      utama = "Belum ada anggota aktif di Data_Kartu.";
      sub = "Tambahkan anggota dengan status Aktif di Google Sheets.";
    } else if (datang === 0) {
      utama = "Belum ada anggota yang hadir {s}.";
      sub = "{d} anggota belum menempelkan kartu.";
    } else if (belum === 0) {
      utama = "Semua anggota sudah hadir {s}.";
      sub = pulang === total ? "{b} anggota sudah menempelkan kartu, dan semuanya sudah pulang."
        : (pulang ? "{b} anggota sudah menempelkan kartu, {c} di antaranya sudah pulang." : "{b} anggota sudah menempelkan kartu.");
    } else {
      utama = "{a} dari {b} anggota sudah hadir {s}.";
      sub = (pulang ? "{c} di antaranya sudah pulang, " : "") + "{d} belum menempelkan kartu.";
      sub = sub.charAt(0).toUpperCase() + sub.slice(1);
    }
    if (masalah) sub += " {e} tap ditolak dan perlu dicek.";

    tulisKalimat(el.kalimatUtama, utama, n, "u");
    tulisKalimat(el.kalimatSub, sub, n, "s");
    el.pitaHadir.style.width = total ? (hadir / total * 100) + "%" : "0";
    el.pitaPulang.style.width = total ? (pulang / total * 100) + "%" : "0";

    const jumlah = { semua: total, hadir: hadir, pulang: pulang, belum: belum };
    document.querySelectorAll("[data-jumlah]").forEach(function (sp) {
      const ke = jumlah[sp.dataset.jumlah];
      const dari = Number(sp.textContent) || 0;
      if (dari !== ke) hitung(sp, dari, ke);
    });
  }

  // ---------- papan hadir: ubin dipertahankan per kartu ----------
  // Ubin tidak dibuat ulang setiap muat ulang, jadi perubahan status
  // bisa bertransisi warna dengan halus dan diberi riak.
  const ubin = new Map();

  function isiUbin(p) {
    const k = p.kartu;
    let status;
    if (p.status === "hadir") status = 'Hadir <span class="anggota-jam">sejak ' + jamMenit(p.masuk.waktu) + "</span>";
    else if (p.status === "pulang") status = 'Pulang <span class="anggota-jam">' + (p.masuk ? jamMenit(p.masuk.waktu) + " sampai " : "pukul ") + jamMenit(p.pulang.waktu) + "</span>";
    else status = "Belum hadir";
    const tombolReset = owner() && p.status !== "belum"
      ? '<button class="tombol-reset" type="button" data-reset="' + k.id + '" aria-label="Reset presensi ' + esc(k.nama) + '">Reset</button>'
      : "";
    return (p.offline ? '<span class="tag-offline" title="Tap tersimpan di alat saat WiFi putus, lalu dikirim setelah tersambung lagi">Offline</span>' : "") +
      '<div><p class="anggota-nama">' + esc(k.nama) + '</p><p class="anggota-info">' + esc(k.role) + "</p></div>" +
      '<div class="anggota-bawah"><p class="anggota-status">' + status + "</p>" + tombolReset + "</div>";
  }

  function renderPapan(papan) {
    const lama = state.statusLama && state.statusLama.siklus === state.siklus ? state.statusLama.peta : null;
    const tampil = papan.filter((p) => state.saringPapan === "semua" || p.status === state.saringPapan);
    const dipakai = new Set();

    // buang kerangka pemuatan
    el.daftarAnggota.querySelectorAll(".anggota--rangka").forEach((r) => r.remove());

    tampil.forEach(function (p, i) {
      const id = p.kartu.id;
      dipakai.add(id);
      let li = ubin.get(id);
      if (!li) {
        li = document.createElement("li");
        ubin.set(id, li);
      }
      const isi = isiUbin(p);
      if (li._isi !== isi) { li.innerHTML = isi; li._isi = isi; }
      const berubah = lama && lama.has(id) && lama.get(id) !== p.status;
      li.className = "anggota anggota--" + p.status + (li.classList.contains("anggota--baru") ? " anggota--baru" : "");
      li.style.setProperty("--i", i);
      li.title = "NIM " + p.kartu.nim + ", UID berakhiran " + p.kartu.uid4;
      if (berubah && p.status !== "belum") {
        li.classList.remove("anggota--baru");
        void li.offsetWidth;
        li.classList.add("anggota--baru");
        clearTimeout(li._t);
        li._t = setTimeout(function () { li.classList.remove("anggota--baru"); }, 1800);
      }
      if (el.daftarAnggota.children[i] !== li) el.daftarAnggota.insertBefore(li, el.daftarAnggota.children[i] || null);
    });
    ubin.forEach(function (li, id) { if (!dipakai.has(id) && li.parentNode) li.remove(); });

    const kosong = tampil.length === 0;
    el.papanKosong.hidden = !kosong;
    if (kosong) {
      el.papanKosong.textContent = papan.length === 0
        ? (owner() ? "Belum ada anggota aktif. Tambahkan kartu dengan status Aktif di sheet Data_Kartu."
                   : "Kartu dengan NIM akunmu belum ada atau berstatus nonaktif di Data_Kartu.")
        : { hadir: "Tidak ada anggota yang sedang hadir.", pulang: "Belum ada anggota yang pulang.", belum: "Semua anggota sudah menempelkan kartu." }[state.saringPapan] || "";
    }

    state.statusLama = { siklus: state.siklus, peta: new Map(papan.map((p) => [p.kartu.id, p.status])) };

    // animasi menyala hanya saat papan pertama tampil, siklus diganti, atau saringan diganti
    if (state.nyalakan && tampil.length) {
      state.nyalakan = false;
      const daftar = el.daftarAnggota;
      daftar.classList.remove("menyala");
      void daftar.offsetWidth;
      daftar.classList.add("menyala");
      clearTimeout(renderPapan.t);
      renderPapan.t = setTimeout(function () { daftar.classList.remove("menyala"); }, tampil.length * 32 + 800);
    }
  }

  function renderCek(data) {
    const daftar = data.log
      .filter((e) => e.siklus === state.siklus && (bermasalah(e) || infoKet(e).catatanReset))
      .sort((a, b) => cap(b) - cap(a) || b.no - a.no);

    el.daftarCek.innerHTML = daftar.map(function (e) {
      const nama = e.nama && e.nama !== "-" ? e.nama : null;
      const kunci = ketKey(e);
      let judul;
      if (kunci === "TIDAK TERDAFTAR") judul = "Kartu tidak terdaftar";
      else if (kunci === "NONAKTIF") judul = (nama || "Kartu") + ": kartu nonaktif";
      else if (kunci === "PULANG (BELUM MASUK)") judul = (nama || "Anggota") + " tap pulang sebelum masuk";
      else if (kunci === "MASUK (DITOLAK)") judul = (nama || "Anggota") + " tap masuk lagi setelah pulang";
      else if (kunci === "MASUK (DITOLAK, LUPA PULANG)") judul = (nama || "Anggota") + " ditolak masuk, belum pulang di siklus lalu";
      else judul = (nama || "Kartu") + ": " + infoKet(e).teks;
      const info = infoKet(e);
      if (info.catatanReset) {
        judul = (nama || "Anggota") + " " + info.teks.charAt(0).toLowerCase() + info.teks.slice(1);
        const detailReset = (info.alasan ? "Alasan: " + info.alasan + ", " : "") + "pukul " + jamMenit(e.waktu);
        return '<li class="cek--reset"><strong>' + esc(judul) + "</strong><span>" + esc(detailReset) + "</span></li>";
      }
      const detail = "UID berakhiran " + e.uid4 + ", pukul " + jamMenit(e.waktu);
      return "<li><strong>" + esc(judul) + "</strong><span>" + esc(detail) + "</span></li>";
    }).join("");
    el.cekKosong.hidden = daftar.length > 0;
  }

  function renderLog(data) {
    const q = state.cari.trim().toLowerCase();
    const semua = el.semuaSiklus.checked;
    const hasil = data.log.filter(function (e) {
      if (!semua && e.siklus !== state.siklus) return false;
      const k = ketKey(e);
      if (state.saringLog === "masuk" && !/^MASUK/.test(k)) return false;
      if (state.saringLog === "pulang" && !/^PULANG/.test(k)) return false;
      if (state.saringLog === "masalah" && !bermasalah(e)) return false;
      if (state.saringLog === "offline" && !offline(e)) return false;
      if (q) {
        const teks = [e.nama, e.nim, e.uid4, e.role].join(" ").toLowerCase();
        if (teks.indexOf(q) === -1) return false;
      }
      return true;
    }).sort((a, b) => cap(b) - cap(a) || b.no - a.no);

    const tampil = hasil.slice(0, state.batas);
    const kenal = renderLog.kenal;
    const tandai = !renderLog.diam && kenal;   // hanya setelah muat ulang data
    const kenalBaru = new Set();
    el.isiLog.innerHTML = tampil.map(function (e) {
      const kunci = e.no + "|" + e.tanggal + "|" + e.waktu + "|" + e.uid4;
      kenalBaru.add(kunci);
      const baru = tandai && !kenal.has(kunci);
      const ket = infoKet(e);
      const nama = e.nama && e.nama !== "-" ? e.nama : "Tidak dikenal";
      const sub = e.nim && e.nim !== "-" ? e.nim : (e.role && e.role !== "-" ? e.role : "");
      let sumber;
      if (/^OFFLINE \(/i.test(e.sumber)) sumber = '<span class="lencana lencana--offline" title="Jam tap tidak tercatat di alat, jadi dipakai jam saat data diterima">Offline, jam sinkron</span>';
      else if (offline(e)) sumber = '<span class="lencana lencana--offline" title="Tersimpan di alat saat WiFi putus, jam sesuai waktu tap">Offline</span>';
      else if (/^WEB/i.test(e.sumber)) sumber = '<span class="teks-online" title="Perubahan dari dashboard oleh Owner">Web</span>';
      else sumber = '<span class="teks-online">Online</span>';
      return (baru ? '<tr class="baris--baru">' : "<tr>") +
        '<td class="sel-waktu">' + esc(e.waktu) + "<small>" + esc(semua ? tanggalHari(e.tanggal) : tanggalPendek(e.tanggal)) + "</small></td>" +
        '<td class="sel-anggota">' + esc(nama) + (sub ? "<small>" + esc(sub) + "</small>" : "") + "</td>" +
        '<td class="sel-ket"><span class="lencana lencana--' + ket.kelas + '">' + esc(ket.teks) + "</span>" + (ket.alasan ? "<small>" + esc(ket.alasan) + "</small>" : "") + "</td>" +
        '<td class="sel-sumber">' + sumber + "</td>" +
        '<td class="sel-uid">' + esc(e.uid4 ? "..." + e.uid4 : "-") + "</td>" +
        "</tr>";
    }).join("");

    renderLog.kenal = new Set([...(kenal || []), ...kenalBaru]);
    renderLog.diam = false;
    el.logKosong.hidden = hasil.length > 0;
    if (!hasil.length) {
      el.logKosong.textContent = q
        ? "Tidak ada tap yang cocok dengan \"" + state.cari.trim() + "\"."
        : (state.siklus == null ? "Belum ada tap yang tercatat." : "Tidak ada tap untuk pilihan ini.");
    }
    el.tombolLebih.hidden = hasil.length <= state.batas;
    el.tombolLebih.textContent = "Tampilkan lebih banyak (" + (hasil.length - tampil.length) + " lagi)";
  }

  // ---------- ambil data ----------
  async function muat() {
    if (state.sedangMuat) { state.muatLagi = true; return; }
    state.sedangMuat = true;
    el.tandaLive.classList.add("live--muat");
    el.tombolMuat.disabled = true;
    el.tombolMuat.textContent = "Memuat...";
    try {
      const hasil = await api.dashboard(sesi.token);
      if (hasil.status === "success") {
        if (hasil.pengguna && hasil.pengguna !== el.namaPengguna.textContent) {
          el.namaPengguna.textContent = hasil.pengguna;
          sesi.nama = hasil.pengguna;
        }
        const peranBaru = hasil.peran === "Owner" ? "Owner" : "Pengguna";
        if (hasil.peran && peranBaru !== state.peran) {
          state.peran = peranBaru;
          sesi.peran = peranBaru;
          tulisPeran();
          if (!owner() && el.dialogReset.open) el.dialogReset.close();
        }
        state.data = {
          diperbarui: hasil.diperbarui,
          kartu: Array.isArray(hasil.kartu) ? hasil.kartu : [],
          log: Array.isArray(hasil.log) ? hasil.log : [],
          hari: Array.isArray(hasil.hari) ? hasil.hari : null,
          milik: hasil.milik || null
        };
        el.bannerGalat.hidden = true;
        el.tandaLive.classList.remove("live--galat");
        state.terakhirMuat = Date.now();
        // server memperpanjang sesi setiap kali dipakai, jadi batas di browser ikut diperpanjang
        sesi.kedaluwarsa = Date.now() + 21600 * 1000;
        api.simpanSesi(sesi);
        render();
      } else if (hasil.kode === "SESI") {
        api.hapusSesi();
        location.replace("index.html?pesan=sesi");
        return;
      } else {
        tampilkanGalat(hasil.message || "Server menolak permintaan.");
      }
    } catch (err) {
      tampilkanGalat(err.message);
    } finally {
      state.sedangMuat = false;
      el.tandaLive.classList.remove("live--muat");
      el.tombolMuat.disabled = false;
      el.tombolMuat.textContent = "Muat ulang";
      if (state.muatLagi) { state.muatLagi = false; muat(); }
    }
  }

  function tampilkanGalat(pesan) {
    el.tandaLive.classList.add("live--galat");
    el.bannerGalat.textContent = "Data belum bisa dimuat. " + pesan + " Dashboard mencoba lagi otomatis setiap " + Math.round(api.REFRESH_MS / 1000) + " detik.";
    el.bannerGalat.hidden = false;
    if (!state.data) {
      el.kalimatUtama.textContent = "Data presensi belum bisa dimuat.";
      el.diperbarui.textContent = "Gagal memuat";
    }
  }

  // ---------- interaksi ----------
  el.tombolMuat.addEventListener("click", muat);

  el.pilihSiklus.addEventListener("change", function () {
    const dipilih = Number(el.pilihSiklus.value);
    const terbaru = daftarSiklus(state.data)[0];
    state.siklus = dipilih;
    state.ikutiTerbaru = !!terbaru && terbaru.siklus === dipilih;
    state.batas = PER_HALAMAN;
    state.statusLama = null;
    state.nyalakan = true;
    renderLog.diam = true;
    render();
  });

  document.querySelectorAll("[data-status]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.saringPapan = btn.dataset.status;
      state.nyalakan = true;
      renderLog.diam = true;
      document.querySelectorAll("[data-status]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      render();
    });
  });

  document.querySelectorAll("[data-log]").forEach(function (btn) {
    btn.addEventListener("click", function () {
      state.saringLog = btn.dataset.log;
      state.batas = PER_HALAMAN;
      document.querySelectorAll("[data-log]").forEach((b) => b.setAttribute("aria-pressed", String(b === btn)));
      renderLog.diam = true;
      renderLog(state.data || { log: [] });
    });
  });

  let tundaCari;
  el.cariLog.addEventListener("input", function () {
    clearTimeout(tundaCari);
    tundaCari = setTimeout(function () {
      state.cari = el.cariLog.value;
      state.batas = PER_HALAMAN;
      renderLog.diam = true;
      if (state.data) renderLog(state.data);
    }, 150);
  });

  el.semuaSiklus.addEventListener("change", function () {
    state.batas = PER_HALAMAN;
    renderLog.diam = true;
    if (state.data) renderLog(state.data);
  });

  el.tombolLebih.addEventListener("click", function () {
    state.batas += PER_HALAMAN;
    renderLog.diam = true;
    renderLog(state.data);
  });

  el.tombolKeluar.addEventListener("click", async function () {
    el.tombolKeluar.disabled = true;
    await api.keluar(sesi.token);
    api.hapusSesi();
    location.href = "index.html?pesan=keluar";
  });

  // ---------- reset presensi (khusus Owner) ----------
  let tundaInfo;
  function tampilkanInfo(pesan) {
    el.bannerInfo.textContent = pesan;
    el.bannerInfo.hidden = false;
    clearTimeout(tundaInfo);
    tundaInfo = setTimeout(function () { el.bannerInfo.hidden = true; }, 6000);
  }

  function bukaReset(kartuId) {
    if (!owner() || !state.data) return;
    const kartu = state.data.kartu.find((k) => k.id === kartuId);
    if (!kartu) return;
    state.resetKartu = { kartu: kartu, siklus: state.siklus };
    el.teksReset.innerHTML = "<strong>" + esc(kartu.nama) + "</strong> kembali berstatus belum hadir " +
      esc(frasaHari(infoSiklus(state.siklus))) + " dan bisa menempelkan kartu lagi. " +
      "Tap masuk dan pulangnya tetap ada di riwayat dengan tanda direset.";
    el.alasanReset.value = "";
    el.pesanReset.hidden = true;
    el.setujuReset.disabled = false;
    el.setujuReset.textContent = "Reset presensi";
    if (typeof el.dialogReset.showModal === "function") el.dialogReset.showModal();
    else el.dialogReset.setAttribute("open", "");
    el.alasanReset.focus();
  }

  function tutupReset() {
    if (el.dialogReset.open) el.dialogReset.close();
    state.resetKartu = null;
  }

  el.daftarAnggota.addEventListener("click", function (ev) {
    const btn = ev.target.closest("[data-reset]");
    if (btn) bukaReset(Number(btn.dataset.reset));
  });

  el.batalReset.addEventListener("click", tutupReset);

  el.formReset.addEventListener("submit", async function (ev) {
    ev.preventDefault();
    const tujuan = state.resetKartu;
    if (!tujuan) return;
    el.setujuReset.disabled = true;
    el.setujuReset.textContent = "Mereset...";
    el.pesanReset.hidden = true;
    try {
      const hasil = await api.reset(sesi.token, {
        kartuId: tujuan.kartu.id,
        uid4: tujuan.kartu.uid4,
        siklus: tujuan.siklus,
        alasan: el.alasanReset.value.trim()
      });
      if (hasil.status === "success") {
        tutupReset();
        tampilkanInfo(hasil.message || "Presensi direset.");
        muat();
        return;
      }
      if (hasil.kode === "SESI") {
        api.hapusSesi();
        location.replace("index.html?pesan=sesi");
        return;
      }
      if (hasil.kode === "PERAN") {
        state.peran = "Pengguna";
        sesi.peran = "Pengguna";
        api.simpanSesi(sesi);
        tulisPeran();
        render();
      }
      el.pesanReset.textContent = hasil.message || "Reset gagal.";
      el.pesanReset.hidden = false;
    } catch (err) {
      el.pesanReset.textContent = err.message;
      el.pesanReset.hidden = false;
    }
    el.setujuReset.disabled = false;
    el.setujuReset.textContent = "Reset presensi";
  });

  el.dialogReset.addEventListener("close", function () { state.resetKartu = null; });

  // ---------- muat ulang otomatis ----------
  setInterval(function () {
    if (!document.hidden) muat();
  }, api.REFRESH_MS);

  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && Date.now() - state.terakhirMuat > api.REFRESH_MS) muat();
  });

  muat();
})();