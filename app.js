/* Halaman aplikasi ponsel presensi pimpinan (GitHub Pages). Satu-satunya lawan bicara: aplikasi web Apps Script (alamat di konfigurasi.js).
   Tidak ada kunci rahasia di sini. Yang dikirim: kode, PIN (hanya saat masuk), token sesi, ID perangkat acak, lokasi, dan foto selfie.
   Waktu presensi TIDAK dikirim: dicatat dari jam server Google. Seluruh teks tampil lewat textContent (tanpa innerHTML). */
(function () {
  'use strict';

  var KUNCI_PERANGKAT = 'akd.perangkat';
  var KUNCI_SESI = 'akd.sesi';
  var WAKTU_HABIS_MS = 40000;
  var SISI_FOTO_MAKS = 1024;
  var MUTU_FOTO = 0.72;
  var BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
  var HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];

  var $ = function (id) { return document.getElementById(id); };
  var sibuk = false;
  var fotoDipilih = null;
  var terakhir = { datang: null, pulang: null };

  // ---------- penyimpanan lokal ----------
  function simpan(kunci, nilai) { try { localStorage.setItem(kunci, nilai); } catch (x) { /* mode pribadi: sesi hanya selama halaman terbuka */ memori[kunci] = nilai; } }
  function baca(kunci) { try { var v = localStorage.getItem(kunci); return v === null ? (memori[kunci] || null) : v; } catch (x) { return memori[kunci] || null; } }
  function hapus(kunci) { try { localStorage.removeItem(kunci); } catch (x) { /* abaikan */ } delete memori[kunci]; }
  var memori = {};

  function idPerangkat() {
    var id = baca(KUNCI_PERANGKAT);
    if (id && /^[A-Za-z0-9-]{16,64}$/.test(id)) return id;
    var b = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(b);
    id = 'p-' + Array.prototype.map.call(b, function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
    simpan(KUNCI_PERANGKAT, id);
    return id;
  }
  function bacaSesi() {
    try { var s = JSON.parse(baca(KUNCI_SESI)); return s && typeof s.kode === 'string' && typeof s.token === 'string' ? s : null; } catch (x) { return null; }
  }

  // ---------- panggilan ke Apps Script ----------
  function alamat() { return window.AKD_SATELIT && typeof window.AKD_SATELIT.alamat === 'string' ? window.AKD_SATELIT.alamat.trim() : ''; }
  function panggil(aksi, data) {
    var pengendali = typeof AbortController === 'function' ? new AbortController() : null;
    var batas = setTimeout(function () { if (pengendali) pengendali.abort(); }, WAKTU_HABIS_MS);
    return fetch(alamat(), {
      method: 'POST', redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // permintaan sederhana: tanpa preflight CORS
      body: JSON.stringify({ aksi: aksi, data: data }), signal: pengendali ? pengendali.signal : undefined
    }).then(function (r) { return r.text(); }).then(function (t) {
      try { return JSON.parse(t); } catch (x) { return { ok: false, kode: 'JAWABAN_RUSAK', pesan: 'Jawaban layanan tidak dapat dibaca. Hubungi Operator.' }; }
    }, function () {
      return { ok: false, kode: 'JARINGAN', pesan: 'Tidak dapat terhubung. Periksa sinyal atau kuota internet, lalu coba lagi.' };
    }).then(function (j) { clearTimeout(batas); return j; });
  }

  // ---------- tampilan ----------
  function tampilkan(layar) {
    $('layar-masuk').hidden = layar !== 'masuk';
    $('layar-utama').hidden = layar !== 'utama';
  }
  function pesanKe(id, teks, jenis) {
    var e = $(id); e.textContent = teks || '';
    e.className = 'pesan' + (jenis ? ' ' + jenis : '');
  }
  function tanggalIndonesia(iso) {
    var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || ''); if (!p) return '';
    var d = new Date(Date.UTC(+p[1], +p[2] - 1, +p[3]));
    return HARI[d.getUTCDay()] + ', ' + (+p[3]) + ' ' + BULAN[+p[2] - 1] + ' ' + p[1];
  }
  function aturSibuk(nilai, keterangan) {
    sibuk = nilai;
    ['tombol-segarkan', 'tombol-keluar', 'isi-selfie', 'tombol-masuk'].forEach(function (id) { $(id).disabled = nilai; });
    $('tombol-datang').disabled = nilai || Boolean(terakhir.datang); // yang sudah tercatat hari ini tidak dapat dicatat lagi
    $('tombol-pulang').disabled = nilai || Boolean(terakhir.pulang);
    $('pesan-proses').textContent = nilai ? (keterangan || 'Memproses…') : '';
  }
  function perbaruiStatus(s) {
    $('tanggal-server').textContent = tanggalIndonesia(s.tanggal);
    $('waktu-server').textContent = s.waktu ? 'Jam server Google (WITA) per ' + String(s.waktu).slice(11, 19) : '';
    $('status-datang').textContent = s.datang ? String(s.datang).slice(0, 5) : '–';
    $('status-pulang').textContent = s.pulang ? String(s.pulang).slice(0, 5) : '–';
    $('status-datang').parentNode.className = 'kotak' + (s.datang ? ' selesai' : '');
    $('status-pulang').parentNode.className = 'kotak' + (s.pulang ? ' selesai' : '');
    terakhir = { datang: s.datang || null, pulang: s.pulang || null };
    $('tombol-datang').disabled = Boolean(s.datang) || sibuk;
    $('tombol-pulang').disabled = Boolean(s.pulang) || sibuk;
    $('peringatan-perangkat').hidden = s.perangkatSah !== false;
  }
  function kembaliKeMasuk(pesan) {
    hapus(KUNCI_SESI);
    tampilkan('masuk');
    pesanKe('pesan-masuk', pesan || '', 'galat');
    $('isi-pin').value = '';
  }

  // ---------- alur ----------
  function masuk(e) {
    e.preventDefault();
    if (sibuk) return;
    var kode = $('isi-kode').value.trim(), pin = $('isi-pin').value.trim();
    pesanKe('pesan-masuk', '');
    if (!/^[A-Za-z0-9_.-]{1,40}$/.test(kode)) { pesanKe('pesan-masuk', 'Isi kode pimpinan dengan benar.', 'galat'); return; }
    if (!/^[0-9]{6}$/.test(pin)) { pesanKe('pesan-masuk', 'PIN terdiri dari 6 angka.', 'galat'); return; }
    aturSibuk(true, 'Memeriksa…');
    panggil('masuk', { kode: kode, pin: pin, perangkat: idPerangkat() }).then(function (j) {
      aturSibuk(false);
      $('isi-pin').value = '';
      if (!j.ok) { pesanKe('pesan-masuk', j.pesan || 'Tidak dapat masuk.', 'galat'); return; }
      simpan(KUNCI_SESI, JSON.stringify({ kode: kode, token: j.token }));
      bukaUtama(kode, { tanggal: String(j.waktu || '').slice(0, 10), waktu: j.waktu, datang: null, pulang: null, perangkatSah: j.perangkatSah });
      muatStatus();
    });
  }
  function bukaUtama(kode, s) {
    $('nama-kode').textContent = kode;
    pesanKe('pesan-hasil', '');
    tampilkan('utama');
    perbaruiStatus(s);
  }
  function muatStatus(sesudah) {
    var s = bacaSesi(); if (!s) { kembaliKeMasuk(''); return; }
    aturSibuk(true, 'Memuat status…');
    panggil('status', { kode: s.kode, perangkat: idPerangkat(), token: s.token }).then(function (j) {
      aturSibuk(false);
      if (!j.ok) {
        if (j.kode === 'SESI_TIDAK_SAH') kembaliKeMasuk('Sesi berakhir. Masuk kembali.'); else pesanKe('pesan-hasil', j.pesan || 'Status tidak dapat dimuat.', 'galat');
        return;
      }
      perbaruiStatus(j);
      if (sesudah) sesudah();
    });
  }

  function ambilLokasi() {
    return new Promise(function (selesai) {
      if (!navigator.geolocation) { selesai({ galat: 'Peramban ini tidak mendukung lokasi.' }); return; }
      navigator.geolocation.getCurrentPosition(function (p) {
        selesai({ lat: p.coords.latitude, lng: p.coords.longitude, akurasi: p.coords.accuracy });
      }, function (g) {
        selesai({ galat: g && g.code === 1 ? 'Izin lokasi ditolak.' : 'Lokasi tidak dapat diambil.' });
      }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 });
    });
  }

  function kecilkanFoto(berkas) {
    return new Promise(function (selesai, gagal) {
      var url = URL.createObjectURL(berkas), gbr = new Image();
      gbr.onload = function () {
        try {
          var skala = Math.min(1, SISI_FOTO_MAKS / Math.max(gbr.naturalWidth, gbr.naturalHeight));
          var k = document.createElement('canvas');
          k.width = Math.max(1, Math.round(gbr.naturalWidth * skala)); k.height = Math.max(1, Math.round(gbr.naturalHeight * skala));
          k.getContext('2d').drawImage(gbr, 0, 0, k.width, k.height);
          URL.revokeObjectURL(url);
          var data = k.toDataURL('image/jpeg', MUTU_FOTO);
          selesai({ mime: 'image/jpeg', base64: data.slice(data.indexOf(',') + 1) });
        } catch (x) { URL.revokeObjectURL(url); gagal(x); }
      };
      gbr.onerror = function () { URL.revokeObjectURL(url); gagal(new Error('Foto tidak dapat dibaca.')); };
      gbr.src = url;
    });
  }

  function catat(jenis) {
    if (sibuk) return;
    var s = bacaSesi(); if (!s) { kembaliKeMasuk(''); return; }
    pesanKe('pesan-hasil', '');
    var fotoTerkirim = false;
    aturSibuk(true, 'Mengambil lokasi…');
    ambilLokasi().then(function (lok) {
      if (lok.galat && !window.confirm(lok.galat + '\n\nPresensi tetap dapat dicatat tanpa lokasi, tetapi akan ditandai untuk ditinjau. Lanjutkan tanpa lokasi?')) return { batal: true };
      if (!fotoDipilih) return { lok: lok, foto: null };
      aturSibuk(true, 'Menyiapkan foto…');
      return kecilkanFoto(fotoDipilih).then(function (foto) { return { lok: lok, foto: foto }; }, function () {
        return window.confirm('Foto selfie tidak dapat diproses. Lanjutkan tanpa foto?') ? { lok: lok, foto: null } : { batal: true };
      });
    }).then(function (siap) {
      if (siap.batal) { aturSibuk(false); pesanKe('pesan-hasil', 'Presensi dibatalkan. Belum ada yang dicatat.', 'peringatan'); return null; }
      aturSibuk(true, 'Mengirim presensi…');
      var data = { kode: s.kode, perangkat: idPerangkat(), token: s.token, jenis: jenis };
      if (!siap.lok.galat) { data.lat = siap.lok.lat; data.lng = siap.lok.lng; data.akurasi = siap.lok.akurasi; }
      fotoTerkirim = Boolean(siap.foto);
      if (siap.foto) data.selfie = siap.foto;
      return panggil('presensi', data);
    }).then(function (j) {
      if (!j) return;
      aturSibuk(false);
      if (j.ok) {
        // Selfie bersifat opsional: tanpa foto saja tidak membuat presensi ditinjau; lokasi tidak ada, perangkat belum terdaftar, atau foto yang gagal disimpan, ya.
        var tambahan = [];
        if (!j.lokasi) tambahan.push('tanpa lokasi');
        if (!j.perangkatSah) tambahan.push('perangkat belum terdaftar');
        if (fotoTerkirim && !j.selfie) tambahan.push('foto gagal disimpan');
        var ditinjau = tambahan.length > 0;
        if (!fotoTerkirim) tambahan.push('tanpa foto');
        pesanKe('pesan-hasil', 'Presensi ' + j.jenis + ' tercatat pukul ' + j.waktu + ' WITA' + (tambahan.length ? ' (' + tambahan.join(', ') + (ditinjau ? '; akan ditinjau Sekretaris' : '') + ')' : '') + '.', ditinjau ? 'peringatan' : 'sukses');
        $('isi-selfie').value = ''; fotoDipilih = null; $('pratinjau-selfie').hidden = true;
        muatStatus(function () { /* pesan hasil dipertahankan */ });
        return;
      }
      if (j.kode === 'SESI_TIDAK_SAH') { kembaliKeMasuk('Sesi berakhir. Masuk kembali.'); return; }
      pesanKe('pesan-hasil', j.pesan || 'Presensi gagal dicatat.', 'galat');
      if (j.kode === 'SUDAH_ADA') muatStatus();
    }).catch(function () {
      aturSibuk(false);
      pesanKe('pesan-hasil', 'Terjadi gangguan. Periksa status, lalu coba lagi.', 'galat');
    });
  }

  function pilihFoto() {
    var f = $('isi-selfie').files && $('isi-selfie').files[0];
    var img = $('pratinjau-selfie');
    if (img.dataset.url) { URL.revokeObjectURL(img.dataset.url); img.dataset.url = ''; }
    if (!f) { fotoDipilih = null; img.hidden = true; return; }
    fotoDipilih = f;
    var url = URL.createObjectURL(f); img.dataset.url = url; img.src = url; img.hidden = false;
  }

  function keluar() {
    hapus(KUNCI_SESI);
    $('isi-kode').value = ''; $('isi-pin').value = '';
    fotoDipilih = null; $('isi-selfie').value = ''; $('pratinjau-selfie').hidden = true;
    pesanKe('pesan-masuk', '');
    tampilkan('masuk');
  }

  function mulai() {
    if (!alamat()) { $('belum-diatur').hidden = false; return; }
    $('form-masuk').addEventListener('submit', masuk);
    $('tombol-datang').addEventListener('click', function () { catat('datang'); });
    $('tombol-pulang').addEventListener('click', function () { catat('pulang'); });
    $('tombol-segarkan').addEventListener('click', function () { pesanKe('pesan-hasil', ''); muatStatus(); });
    $('tombol-keluar').addEventListener('click', keluar);
    $('isi-selfie').addEventListener('change', pilihFoto);
    var s = bacaSesi();
    if (s) { bukaUtama(s.kode, { tanggal: '', waktu: '', datang: null, pulang: null, perangkatSah: true }); muatStatus(); } else tampilkan('masuk');
  }
  mulai();
}());
