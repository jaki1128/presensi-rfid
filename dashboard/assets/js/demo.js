// =====================================================================
// Data contoh untuk mode demo (API_URL belum diisi).
// Bentuknya sama dengan balasan action "dashboard" dari Apps Script.
// Setiap kali dimuat ulang, beberapa anggota "menempelkan kartu" agar
// perubahan di papan hadir bisa dicoba.
// =====================================================================
(function () {
  "use strict";

  let seed = 20261211;
  function acak() {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed / 2147483648;
  }
  function antara(a, b) { return a + Math.floor(acak() * (b - a + 1)); }
  function hex(n) {
    let s = "";
    for (let i = 0; i < n; i++) s += "0123456789ABCDEF"[antara(0, 15)];
    return s;
  }
  const dua = (n) => String(n).padStart(2, "0");

  const anggota = [
    ["Anisa Rahmawati", "Ketua"],
    ["Raka Aditya Pratama", "Wakil Ketua"],
    ["Nabila Azzahra", "Sekretaris"],
    ["Dimas Hanif Saputra", "Bendahara"],
    ["Salsabila Rahma", "Anggota"],
    ["Fajar Nugroho", "Anggota"],
    ["Aulia Kirana", "Anggota"],
    ["Bima Arya Wicaksono", "Anggota"],
    ["Citra Maharani", "Anggota"],
    ["Gilang Ramadhan", "Anggota"],
    ["Intan Permatasari", "Anggota"],
    ["Kevin Mahendra", "Anggota"],
    ["Laras Ayuningtyas", "Anggota"],
    ["Muhammad Rizki", "Anggota"],
    ["Nadia Safitri", "Anggota"],
    ["Oktaviani Putri", "Anggota"],
    ["Putra Wijaya", "Anggota"],
    ["Rani Oktavia", "Anggota"],
    ["Satria Bagaskara", "Anggota"],
    ["Tiara Anindya", "Anggota"],
    ["Yoga Prasetyo", "Anggota"]
  ];

  const kartu = anggota.map(function (a, i) {
    return {
      id: i + 1,
      uid4: hex(4),
      nama: a[0],
      role: a[1],
      nim: "2351503001" + String(11001 + i),
      status: i === anggota.length - 1 ? "Nonaktif" : "Aktif"
    };
  });

  const log = [];
  function tanggal(selisihHari) {
    const d = new Date();
    d.setDate(d.getDate() - selisihHari);
    return dua(d.getDate()) + "/" + dua(d.getMonth() + 1) + "/" + d.getFullYear();
  }
  function jam(menit) {
    return dua(Math.floor(menit / 60)) + ":" + dua(menit % 60) + ":" + dua(antara(0, 59));
  }
  function tambah(k, siklus, tgl, menit, ket, sumber) {
    log.push({
      no: log.length + 1,
      tanggal: tgl,
      waktu: jam(menit),
      uid4: k ? k.uid4 : "9C2E",
      kartuId: k ? k.id : 0,
      nama: k ? k.nama : "-",
      role: k ? k.role : "-",
      nim: k ? k.nim : "-",
      keterangan: ket,
      siklus: siklus,
      sumber: sumber || "ONLINE"
    });
  }

  const aktif = kartu.filter((k) => k.status === "Aktif");

  // Siklus 1 dan 2: sudah selesai
  [[1, 2], [2, 1]].forEach(function (p) {
    const siklus = p[0];
    const tgl = tanggal(p[1]);
    const absen = [antara(0, 19), antara(0, 19)];
    aktif.forEach(function (k, i) {
      if (absen.includes(i)) return;
      tambah(k, siklus, tgl, antara(450, 495), "MASUK", siklus === 2 && i % 7 === 3 ? "OFFLINE" : "ONLINE");
    });
    aktif.forEach(function (k, i) {
      if (absen.includes(i) || i === 6) return;
      tambah(k, siklus, tgl, antara(930, 990), "PULANG");
    });
  });

  // Siklus 3: sedang berjalan (hari ini)
  const hariIni = tanggal(0);
  const sudahMasuk = [0, 2, 3, 5, 7, 8, 11, 13, 16];
  sudahMasuk.forEach(function (i, n) {
    const sumber = n === 4 ? "OFFLINE" : (n === 6 ? "OFFLINE (waktu sinkron)" : "ONLINE");
    tambah(aktif[i], 3, hariIni, 455 + n * 3, "MASUK", sumber);
  });
  tambah(aktif[2], 3, hariIni, 469, "MASUK (ULANG)");
  tambah(null, 3, hariIni, 472, "Tidak Terdaftar");
  tambah(kartu[20], 3, hariIni, 475, "Nonaktif");
  tambah(aktif[14], 3, hariIni, 483, "PULANG (BELUM MASUK)");
  [3, 8, 13].forEach(function (i, n) { tambah(aktif[i], 3, hariIni, 905 + n * 6, "PULANG"); });

  let menitTerakhir = 935;
  let panggilan = 0;

  function simulasikanTap() {
    const status = {};
    log.forEach(function (e) {
      if (e.siklus !== 3 || !e.kartuId) return;
      if (e.keterangan === "MASUK" || e.keterangan === "PULANG") status[e.kartuId] = e.keterangan;
    });
    const belum = aktif.filter((k) => !status[k.id]);
    const hadir = aktif.filter((k) => status[k.id] === "MASUK");
    const jumlah = Math.min(belum.length, antara(1, 2));
    for (let n = 0; n < jumlah; n++) {
      const k = belum.splice(antara(0, belum.length - 1), 1)[0];
      menitTerakhir += antara(1, 3);
      tambah(k, 3, hariIni, menitTerakhir, "MASUK");
    }
    if (hadir.length && acak() < 0.5) {
      menitTerakhir += antara(1, 2);
      tambah(hadir[antara(0, hadir.length - 1)], 3, hariIni, menitTerakhir, "PULANG");
    }
  }

  // Mode demo memakai peran Owner. Tambahkan ?peran=pengguna di alamat
  // halaman untuk melihat tampilan akun Pengguna.
  const peranDemo = /peran=pengguna/i.test(location.search) ? "Pengguna" : "Owner";

  function reset(data) {
    const k = kartu.find((x) => x.id === Number(data.kartuId));
    if (!k || k.uid4 !== data.uid4) return { status: "ERROR", message: "Data kartu berubah sejak halaman dimuat. Muat ulang lalu coba lagi." };
    if (peranDemo !== "Owner") return { status: "ERROR", kode: "PERAN", message: "Hanya Owner yang bisa mereset presensi." };
    let direset = 0;
    log.forEach(function (e) {
      if (e.kartuId === k.id && e.siklus === Number(data.siklus) && (e.keterangan === "MASUK" || e.keterangan === "PULANG")) {
        e.keterangan += " (DIRESET)";
        direset++;
      }
    });
    if (!direset) return { status: "ERROR", message: k.nama + " belum punya presensi MASUK atau PULANG di siklus ini." };
    const d = new Date();
    const alasan = String(data.alasan || "").trim();
    log.push({
      no: log.length + 1,
      tanggal: hariIni,
      waktu: dua(d.getHours()) + ":" + dua(d.getMinutes()) + ":" + dua(d.getSeconds()),
      uid4: k.uid4, kartuId: k.id, nama: k.nama, role: k.role, nim: k.nim,
      keterangan: "DIRESET OLEH demo" + (alasan ? ": " + alasan : ""),
      siklus: Number(data.siklus),
      sumber: "WEB"
    });
    panggilan = 0;   // jangan simulasikan tap baru tepat setelah reset
    return { status: "success", direset: direset, message: "Presensi " + k.nama + " direset. Statusnya kembali belum hadir." };
  }

  window.PresensiDemo = {
    reset: reset,
    data: function () {
      if (panggilan++ > 0) simulasikanTap();
      const d = new Date();
      const hari = {};
      log.forEach(function (e) {
        if (!hari[e.siklus]) hari[e.siklus] = { siklus: e.siklus, tanggal: e.tanggal, waktu: e.waktu };
      });
      if (peranDemo !== "Owner") {
        const k = kartu[0];
        return {
          status: "success",
          pengguna: k.nama,
          peran: peranDemo,
          milik: { nama: k.nama, nim: k.nim },
          diperbarui: dua(d.getHours()) + ":" + dua(d.getMinutes()) + ":" + dua(d.getSeconds()),
          hari: Object.values(hari),
          kartu: [Object.assign({}, k)],
          log: log.filter((e) => e.kartuId === k.id).map((e) => Object.assign({}, e))
        };
      }
      return {
        status: "success",
        pengguna: "Pengurus (demo)",
        peran: peranDemo,
        hari: Object.values(hari),
        diperbarui: dua(d.getHours()) + ":" + dua(d.getMinutes()) + ":" + dua(d.getSeconds()),
        kartu: kartu.map((k) => Object.assign({}, k)),
        log: log.map((e) => Object.assign({}, e))
      };
    }
  };
})();