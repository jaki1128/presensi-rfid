// =====================================================================
// Liquid glass: refraksi tepi kaca + kilau yang mengikuti kursor
//
// 1. Refraksi hanya untuk browser Chromium (Chrome, Edge, Opera, Brave),
//    karena hanya di sana backdrop-filter bisa memakai filter SVG.
//    Browser lain tetap mendapat kaca buram biasa (lihat base.css).
// 2. Setiap panel kaca mendapat "peta pembiasan" sendiri yang dibuat
//    sesuai ukuran dan lengkung sudutnya: bagian tengah datar, tepinya
//    membelokkan latar ke dalam seperti lensa cembung (profil squircle).
// 3. Latar bergerak disamakan waktunya antarhalaman supaya tidak melompat
//    saat berpindah dari halaman masuk ke dashboard.
// =====================================================================
(function () {
  "use strict";

  const akar = document.documentElement;
  akar.style.setProperty("--latar-mulai", "-" + ((Date.now() / 1000) % 3600).toFixed(2) + "s");

  let chromium = false;
  try {
    const ua = navigator.userAgentData;
    chromium = !!(ua && ua.brands.some(function (b) { return /Chromium/.test(b.brand); }));
  } catch (e) { /* abaikan */ }
  if (chromium) akar.classList.add("refraksi");

  const kurangiGerak = window.matchMedia("(prefers-reduced-motion: reduce)");

  // ---------- peta pembiasan ----------
  // R = geser X, G = geser Y (128 = diam). Arah geser ke dalam panel,
  // paling kuat di tepi lalu memudar sampai lebar "bingkai" kaca.
  function buatPeta(w, h, radius, bingkai) {
    const s = 0.5; // peta dibuat setengah resolusi lalu direntangkan
    const mw = Math.max(2, Math.ceil(w * s));
    const mh = Math.max(2, Math.ceil(h * s));
    const kanvas = document.createElement("canvas");
    kanvas.width = mw;
    kanvas.height = mh;
    const ctx = kanvas.getContext("2d");
    const img = ctx.createImageData(mw, mh);
    const d = img.data;
    const cx = w / 2, cy = h / 2;
    const r = Math.min(radius, cx, cy);
    const hx = cx - r, hy = cy - r;

    for (let j = 0; j < mh; j++) {
      const py = (j + 0.5) / s - cy;
      const qy = Math.abs(py) - hy;
      for (let i = 0; i < mw; i++) {
        const px = (i + 0.5) / s - cx;
        const qx = Math.abs(px) - hx;
        // jarak bertanda ke tepi persegi bersudut bulat (negatif = di dalam)
        const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
        const jarak = -(Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - r);
        let nx = 0, ny = 0, kuat = 0;
        if (jarak > 0 && jarak < bingkai) {
          if (qx > 0 && qy > 0) {
            const l = Math.hypot(qx, qy) || 1;
            nx = (qx / l) * Math.sign(px);
            ny = (qy / l) * Math.sign(py);
          } else if (qx > qy) {
            nx = Math.sign(px);
          } else {
            ny = Math.sign(py);
          }
          const t = jarak / bingkai;                 // 0 di tepi, 1 di ujung bingkai
          kuat = Math.pow(1 - t, 2.4);               // kemiringan profil squircle
        }
        const k = (j * mw + i) * 4;
        d[k] = 128 - nx * 127 * kuat;                // ke dalam: lawan arah normal
        d[k + 1] = 128 - ny * 127 * kuat;
        d[k + 2] = 128;
        d[k + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return kanvas.toDataURL("image/png");
  }

  const NS = "http://www.w3.org/2000/svg";
  let wadah = null;
  let nomor = 0;

  function siapkanWadah() {
    if (wadah) return wadah;
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "svg-filter");
    svg.setAttribute("aria-hidden", "true");
    document.body.appendChild(svg);
    wadah = svg;
    return svg;
  }

  function pasangPeta(el) {
    const kotak = el.getBoundingClientRect();
    const w = Math.round(el.offsetWidth || kotak.width);
    const h = Math.round(el.offsetHeight || kotak.height);
    if (w < 8 || h < 8) return;
    const gaya = getComputedStyle(el);
    const radius = parseFloat(gaya.borderTopLeftRadius) || 0;
    const halus = el.classList.contains("kaca--halus");
    const bingkai = Math.max(14, Math.min(halus ? 22 : 44, radius * 1.3, Math.min(w, h) * 0.3));
    const skala = halus ? 26 : Math.min(54, 26 + Math.min(w, h) / 30);

    if (!el.dataset.lg) el.dataset.lg = "lg-peta-" + (++nomor);
    const id = el.dataset.lg;
    let filter = document.getElementById(id);
    if (!filter) {
      filter = document.createElementNS(NS, "filter");
      filter.setAttribute("id", id);
      filter.setAttribute("color-interpolation-filters", "sRGB");
      filter.setAttribute("x", "0");
      filter.setAttribute("y", "0");
      filter.innerHTML =
        '<feImage result="peta" preserveAspectRatio="none" x="0" y="0"/>' +
        '<feDisplacementMap in="SourceGraphic" in2="peta" xChannelSelector="R" yChannelSelector="G"/>';
      siapkanWadah().appendChild(filter);
    }
    filter.setAttribute("width", w);
    filter.setAttribute("height", h);
    filter.setAttribute("filterUnits", "userSpaceOnUse");
    const fe = filter.firstElementChild;
    fe.setAttribute("width", w);
    fe.setAttribute("height", h);
    fe.setAttribute("href", buatPeta(w, h, radius, bingkai));
    filter.lastElementChild.setAttribute("scale", skala.toFixed(1));
    el.style.setProperty("--lg-peta", "url(#" + id + ")");
  }

  function mulaiRefraksi() {
    if (!chromium) return;
    const daftar = Array.prototype.slice.call(document.querySelectorAll(".kaca:not(.kaca--gelap)"));
    const tunda = new Map();
    const pengamat = new ResizeObserver(function (entri) {
      entri.forEach(function (e) {
        clearTimeout(tunda.get(e.target));
        tunda.set(e.target, setTimeout(function () { pasangPeta(e.target); }, 160));
      });
    });
    daftar.forEach(function (el) { pasangPeta(el); pengamat.observe(el); });
  }

  // ---------- kilau mengikuti kursor ----------
  function mulaiKilau() {
    let aktif = null;
    let antre = null;
    let terjadwal = false;
    function lepas(el) {
      el.style.setProperty("--nyala", "0");
      el.style.setProperty("--cx", "22%");
      el.style.setProperty("--cy", "0%");
    }
    document.addEventListener("pointermove", function (e) {
      if (e.pointerType !== "mouse" || kurangiGerak.matches) return;
      antre = e;
      if (terjadwal) return;
      terjadwal = true;
      requestAnimationFrame(function () {
        terjadwal = false;
        const ev = antre;
        const el = ev.target && ev.target.closest ? ev.target.closest(".kaca") : null;
        if (aktif && aktif !== el) lepas(aktif);
        aktif = el;
        if (el) {
          const k = el.getBoundingClientRect();
          el.style.setProperty("--cx", (((ev.clientX - k.left) / k.width) * 100).toFixed(1) + "%");
          el.style.setProperty("--cy", (((ev.clientY - k.top) / k.height) * 100).toFixed(1) + "%");
          el.style.setProperty("--nyala", "1");
        }
      });
    }, { passive: true });
    document.addEventListener("pointerleave", function () { if (aktif) { lepas(aktif); aktif = null; } });
  }

  function mulai() {
    mulaiRefraksi();
    mulaiKilau();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", mulai);
  else mulai();
})();
