/* Halaman aplikasi ponsel presensi pimpinan (GitHub Pages). Satu-satunya lawan bicara: aplikasi web Apps Script (alamat di konfigurasi.js).
   Tidak ada kunci rahasia di sini. Yang dikirim: kode, PIN (hanya saat masuk), token sesi, ID perangkat acak, lokasi, foto selfie, dan bukti passkey (masuk cepat; kunci pribadi tidak pernah keluar dari ponsel).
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
  var jenisPratinjau = null;      // 'datang' | 'pulang' selama layar pratinjau terbuka
  var lokasiKini = null;          // null = belum diminta; {menunggu:true}; {lat,lng,akurasi}; {galat}
  var nomorLokasi = 0;            // mengabaikan jawaban GPS yang sudah usang
  var AKURASI_RENDAH_M = 100;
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
    document.body.setAttribute('data-layar', layar);
    $('layar-masuk').hidden = layar !== 'masuk';
    $('layar-utama').hidden = layar !== 'utama';
    $('layar-pratinjau').hidden = layar !== 'pratinjau';
    $('hero').hidden = layar !== 'masuk';
    $('kepala').hidden = layar === 'masuk';
    if (layar === 'masuk') aturModeMasuk();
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
    ['tombol-segarkan', 'tombol-keluar', 'tombol-masuk', 'tombol-batal', 'tombol-ulang-lokasi', 'tombol-hapus-foto', 'isi-selfie', 'tombol-cepat', 'tautan-ganti', 'tombol-aktifkan-cepat', 'tombol-matikan-cepat'].forEach(function (id) { $(id).disabled = nilai; });
    $('tombol-datang').disabled = nilai || Boolean(terakhir.datang); // yang sudah tercatat hari ini tidak dapat dicatat lagi
    $('tombol-pulang').disabled = nilai || Boolean(terakhir.pulang);
    $('pesan-proses').textContent = nilai ? (keterangan || 'Memproses…') : '';
    if (nilai) $('tombol-kirim').disabled = true; else gambarPratinjau();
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
    if (s.masukCepat) terapkanInfoCepat(s.masukCepat);
  }
  function kembaliKeMasuk(pesan) {
    hapus(KUNCI_SESI);
    modeMasuk = 'cepat';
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
      bukaUtama(kode, { tanggal: String(j.waktu || '').slice(0, 10), waktu: j.waktu, datang: null, pulang: null, perangkatSah: j.perangkatSah, masukCepat: j.masukCepat });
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
        var kode = g && g.code;
        selesai({ galat: kode === 1 ? 'Izin lokasi ditolak. Aktifkan izin lokasi untuk situs ini di pengaturan peramban, lalu coba lagi.'
          : kode === 3 ? 'Lokasi terlalu lama didapat. Pindah ke tempat terbuka, pastikan GPS menyala, lalu coba lagi.'
          : 'Lokasi tidak dapat diambil. Pastikan GPS menyala, lalu coba lagi.' });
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

  // ---------- pratinjau sebelum kirim ----------
  function bukaPratinjau(jenis) {
    if (sibuk || !bacaSesi()) return;
    if (terakhir[jenis]) return;
    jenisPratinjau = jenis;
    kosongkanFoto();
    pesanKe('pesan-hasil', '');
    $('judul-pratinjau').textContent = 'Presensi ' + (jenis === 'datang' ? 'Datang' : 'Pulang');
    $('tombol-kirim').textContent = 'Kirim Presensi ' + (jenis === 'datang' ? 'Datang' : 'Pulang');
    tampilkan('pratinjau');
    mintaLokasi();
  }
  function mintaLokasi() {
    var no = ++nomorLokasi;
    lokasiKini = { menunggu: true };
    gambarPratinjau();
    ambilLokasi().then(function (lok) {
      if (no !== nomorLokasi || !jenisPratinjau) return; // layar sudah ditutup atau permintaan baru
      lokasiKini = lok;
      gambarPratinjau();
    });
  }
  function kelasKartu(id, kelas) { $(id).className = 'kartu ' + kelas; }
  function gambarPratinjau() {
    if (!jenisPratinjau || $('layar-pratinjau').hidden) return;
    var l = lokasiKini || { menunggu: true }, menunggu = Boolean(l.menunggu), adaLokasi = !menunggu && !l.galat;
    // lokasi
    if (menunggu) {
      kelasKartu('kartu-lokasi', 'menunggu'); $('lencana-lokasi').textContent = 'Mengambil…';
      $('teks-lokasi').textContent = 'Mengambil lokasi, mohon tunggu (paling lama 15 detik)…';
    } else if (l.galat) {
      kelasKartu('kartu-lokasi', 'gagal'); $('lencana-lokasi').textContent = 'Tidak ada';
      $('teks-lokasi').textContent = l.galat;
    } else if (l.akurasi > AKURASI_RENDAH_M) {
      kelasKartu('kartu-lokasi', 'rendah'); $('lencana-lokasi').textContent = 'Kurang akurat';
      $('teks-lokasi').textContent = 'Lokasi didapat, tetapi akurasi rendah (±' + Math.round(l.akurasi) + ' m). Pindah ke tempat terbuka lalu coba lagi bila perlu.';
    } else {
      kelasKartu('kartu-lokasi', 'ok'); $('lencana-lokasi').textContent = 'Didapat';
      $('teks-lokasi').textContent = 'Koordinat ' + l.lat.toFixed(5) + ', ' + l.lng.toFixed(5) + '\nAkurasi ±' + Math.round(l.akurasi) + '\u00a0m';
    }
    var peta = $('tautan-peta');
    if (adaLokasi) { peta.href = 'https://www.google.com/maps?q=' + encodeURIComponent(l.lat.toFixed(6) + ',' + l.lng.toFixed(6)); peta.hidden = false; } else { peta.hidden = true; peta.removeAttribute('href'); }
    $('tombol-ulang-lokasi').hidden = menunggu || (adaLokasi && l.akurasi <= AKURASI_RENDAH_M);
    // foto
    if (fotoDipilih) {
      kelasKartu('kartu-foto', 'ok'); $('lencana-foto').textContent = 'Siap';
      $('teks-foto').textContent = 'Foto akan dikirim bersama presensi (dikecilkan otomatis).';
    } else {
      kelasKartu('kartu-foto', 'kosong'); $('lencana-foto').textContent = 'Belum ada';
      $('teks-foto').textContent = 'Belum ada foto. Ambil foto selfie sebagai bukti kehadiran.';
    }
    $('tombol-ambil-foto').textContent = fotoDipilih ? 'Ganti foto' : 'Ambil foto';
    $('tombol-hapus-foto').hidden = !fotoDipilih;
    // peringatan: bukti kurang tidak menghalangi kirim, hanya menandai untuk ditinjau
    var kurang = [];
    if (!menunggu && l.galat) kurang.push('lokasi');
    if (!fotoDipilih) kurang.push('foto');
    var w = $('peringatan-bukti');
    if (menunggu || !kurang.length) { w.hidden = true; w.textContent = ''; } else {
      w.hidden = false;
      w.textContent = 'Presensi tetap dapat dikirim tanpa ' + kurang.join(' dan ') + ', tetapi akan ditandai untuk ditinjau Sekretaris.';
    }
    $('tombol-kirim').disabled = menunggu || sibuk;
  }
  function pilihFoto() {
    var f = $('isi-selfie').files && $('isi-selfie').files[0];
    var img = $('pratinjau-selfie');
    if (img.dataset.url) { URL.revokeObjectURL(img.dataset.url); img.dataset.url = ''; }
    if (!f) { fotoDipilih = null; img.hidden = true; gambarPratinjau(); return; }
    fotoDipilih = f;
    var url = URL.createObjectURL(f); img.dataset.url = url; img.src = url; img.hidden = false;
    gambarPratinjau();
  }
  function kosongkanFoto() {
    var img = $('pratinjau-selfie');
    if (img.dataset.url) { URL.revokeObjectURL(img.dataset.url); img.dataset.url = ''; }
    $('isi-selfie').value = ''; fotoDipilih = null; img.hidden = true; img.removeAttribute('src');
  }
  function tutupPratinjau() {
    nomorLokasi++; jenisPratinjau = null; lokasiKini = null;
    kosongkanFoto();
  }
  function batalPratinjau() {
    if (sibuk) return;
    tutupPratinjau();
    tampilkan('utama');
    pesanKe('pesan-hasil', 'Presensi dibatalkan. Belum ada yang dicatat.', 'peringatan');
  }

  function kirim() {
    if (sibuk || !jenisPratinjau || !lokasiKini || lokasiKini.menunggu) return;
    var s = bacaSesi(); if (!s) { tutupPratinjau(); kembaliKeMasuk(''); return; }
    var jenis = jenisPratinjau, lok = lokasiKini, fotoTerkirim = false;
    pesanKe('pesan-hasil', '');
    aturSibuk(true, fotoDipilih ? 'Menyiapkan foto…' : 'Mengirim presensi…');
    var siapFoto = fotoDipilih ? kecilkanFoto(fotoDipilih).then(function (foto) { return { foto: foto }; }, function () { return { gagalFoto: true }; }) : Promise.resolve({ foto: null });
    siapFoto.then(function (r) {
      if (r.gagalFoto) {
        // jangan mengirim diam-diam tanpa foto: lepas foto yang rusak dan biarkan pengguna memutuskan
        kosongkanFoto(); aturSibuk(false);
        var w = $('peringatan-bukti'); w.hidden = false; w.textContent = 'Foto tidak dapat diproses dan dilepas. Ambil foto lagi, atau tekan Kirim untuk mengirim tanpa foto (akan ditinjau).';
        return null;
      }
      aturSibuk(true, 'Mengirim presensi…');
      var data = { kode: s.kode, perangkat: idPerangkat(), token: s.token, jenis: jenis };
      if (!lok.galat) { data.lat = lok.lat; data.lng = lok.lng; data.akurasi = lok.akurasi; }
      fotoTerkirim = Boolean(r.foto);
      if (r.foto) data.selfie = r.foto;
      return panggil('presensi', data);
    }).then(function (j) {
      if (!j) return;
      aturSibuk(false);
      if (j.kode === 'SESI_TIDAK_SAH') { tutupPratinjau(); kembaliKeMasuk('Sesi berakhir. Masuk kembali.'); return; }
      tutupPratinjau();
      tampilkan('utama');
      if (j.ok) {
        // Bukti kurang (lokasi, foto, perangkat belum terdaftar, atau foto gagal disimpan) tidak menolak presensi, hanya menandainya untuk ditinjau.
        var tambahan = [];
        if (!j.lokasi) tambahan.push('tanpa lokasi');
        if (!j.perangkatSah) tambahan.push('perangkat belum terdaftar');
        if (!fotoTerkirim) tambahan.push('tanpa foto'); else if (!j.selfie) tambahan.push('foto gagal disimpan');
        var ditinjau = tambahan.length > 0;
        pesanKe('pesan-hasil', 'Presensi ' + j.jenis + ' tercatat pukul ' + j.waktu + ' WITA' + (ditinjau ? ' (' + tambahan.join(', ') + '; akan ditinjau Sekretaris)' : '') + '.', ditinjau ? 'peringatan' : 'sukses');
        muatStatus(function () { /* pesan hasil dipertahankan */ });
        return;
      }
      pesanKe('pesan-hasil', j.pesan || 'Presensi gagal dicatat.', 'galat');
      if (j.kode === 'SUDAH_ADA') muatStatus();
    }).catch(function () {
      aturSibuk(false);
      pesanKe('pesan-hasil', 'Terjadi gangguan. Periksa status, lalu coba lagi.', 'galat');
      tutupPratinjau(); tampilkan('utama');
    });
  }

  // ---------- masuk cepat dengan wajah, sidik jari, atau kunci layar (passkey WebAuthn; tanda tangan diperiksa di Apps Script) ----------
  var KUNCI_CEPAT = 'akd.cepat';
  var cepatDidukung = Boolean(window.PublicKeyCredential && navigator.credentials && navigator.credentials.create && navigator.credentials.get);
  var infoCepat = { diizinkan: false, aktif: false };
  var modeMasuk = 'cepat';        // 'cepat' | 'pin' (hanya berarti bila passkey sudah didaftarkan di ponsel ini)

  function bacaCepat() {
    try { var c = JSON.parse(baca(KUNCI_CEPAT)); return c && typeof c.kode === 'string' && typeof c.id === 'string' ? c : null; } catch (x) { return null; }
  }
  function keB64url(buf) {
    var b = new Uint8Array(buf), s = '';
    for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function dariB64url(teks) {
    var s = String(teks).replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    var r = atob(s), b = new Uint8Array(r.length);
    for (var i = 0; i < r.length; i++) b[i] = r.charCodeAt(i);
    return b;
  }
  function bitaDariTeks(teks) { return new TextEncoder().encode(teks); }
  function pesanGalatCepat(g, kegiatan) {
    if (g && g.name === 'NotAllowedError') return 'Verifikasi dibatalkan atau tidak berhasil. Coba lagi' + (kegiatan === 'masuk' ? ', atau masuk dengan kode dan PIN.' : '.');
    if (g && g.name === 'InvalidStateError') return 'Ponsel ini sudah memiliki passkey untuk akun ini. Coba lagi bila perlu.';
    return 'Verifikasi wajah atau sidik jari tidak dapat dilakukan di ponsel ini.' + (kegiatan === 'masuk' ? ' Masuk dengan kode dan PIN.' : '');
  }
  function aturModeMasuk(mode) {
    modeMasuk = mode || modeMasuk;
    var c = bacaCepat(), ada = Boolean(c) && cepatDidukung, cepat = ada && modeMasuk !== 'pin';
    $('blok-cepat').hidden = !cepat;
    $('form-masuk').hidden = cepat;
    $('tautan-ganti').hidden = !ada;
    $('tautan-ganti').textContent = cepat ? 'Masuk dengan kode dan PIN' : 'Masuk dengan wajah / sidik jari';
    if (ada && !cepat && !$('isi-kode').value) $('isi-kode').value = c.kode;
  }
  function gantiModeMasuk() { pesanKe('pesan-masuk', ''); aturModeMasuk(modeMasuk === 'cepat' ? 'pin' : 'cepat'); }

  function masukCepat() {
    var c = bacaCepat();
    if (sibuk) return;
    if (!c || !cepatDidukung) { aturModeMasuk('pin'); return; }
    pesanKe('pesan-masuk', '');
    aturSibuk(true, 'Menyiapkan verifikasi…');
    panggil('tantang', { kode: c.kode, perangkat: idPerangkat(), tujuan: 'masuk' }).then(function (t) {
      if (!t.ok) return t;
      aturSibuk(true, 'Verifikasi wajah, sidik jari, atau kunci layar…');
      return navigator.credentials.get({ publicKey: {
        challenge: bitaDariTeks(t.tantang), rpId: location.hostname, userVerification: 'required', timeout: 60000,
        allowCredentials: [{ type: 'public-key', id: dariB64url(t.idKredensial), transports: ['internal'] }]
      } }).then(function (cred) {
        var r = cred.response;
        aturSibuk(true, 'Masuk…');
        return panggil('masukPasskey', { kode: c.kode, perangkat: idPerangkat(), tantang: t.tantang, idKredensial: keB64url(cred.rawId), clientData: keB64url(r.clientDataJSON), authData: keB64url(r.authenticatorData), tanda: keB64url(r.signature) });
      }, function (g) { return { ok: false, kode: 'DIBATALKAN', pesan: pesanGalatCepat(g, 'masuk') }; });
    }).then(function (j) {
      aturSibuk(false);
      if (j.ok) {
        simpan(KUNCI_SESI, JSON.stringify({ kode: c.kode, token: j.token }));
        bukaUtama(c.kode, { tanggal: String(j.waktu || '').slice(0, 10), waktu: j.waktu, datang: null, pulang: null, perangkatSah: j.perangkatSah, masukCepat: j.masukCepat });
        muatStatus();
        return;
      }
      if (j.kode === 'MASUK_CEPAT_TIDAK_ADA' || j.kode === 'MASUK_CEPAT_MATI') { hapus(KUNCI_CEPAT); aturModeMasuk('pin'); }
      pesanKe('pesan-masuk', j.pesan || 'Masuk cepat gagal. Masuk dengan kode dan PIN.', 'galat');
    });
  }

  function gambarKartuCepat() {
    var tampil = cepatDidukung && infoCepat.diizinkan;
    $('kartu-cepat').hidden = !tampil;
    if (!tampil) return;
    var aktif = Boolean(bacaCepat()) && infoCepat.aktif;
    $('kartu-cepat').className = 'kartu ' + (aktif ? 'ok' : 'kosong');
    $('lencana-cepat').textContent = aktif ? 'Aktif' : 'Belum aktif';
    $('tombol-aktifkan-cepat').hidden = aktif;
    $('tombol-matikan-cepat').hidden = !aktif;
  }
  function terapkanInfoCepat(info) {
    if (!info || typeof info !== 'object') return;
    infoCepat = { diizinkan: info.diizinkan === true, aktif: info.aktif === true };
    if (!infoCepat.aktif && bacaCepat()) hapus(KUNCI_CEPAT); // dicabut di Google (reset perangkat, PIN baru): catatan di ponsel ikut dihapus
    gambarKartuCepat();
  }

  function aktifkanCepat() {
    var s = bacaSesi();
    if (sibuk || !s || !cepatDidukung) return;
    var idBaru = null;
    pesanKe('pesan-cepat', '');
    aturSibuk(true, 'Menyiapkan…');
    panggil('tantang', { kode: s.kode, perangkat: idPerangkat(), token: s.token, tujuan: 'daftar' }).then(function (t) {
      if (!t.ok) return t;
      aturSibuk(true, 'Ikuti petunjuk di ponsel untuk memverifikasi…');
      return navigator.credentials.create({ publicKey: {
        challenge: bitaDariTeks(t.tantang), rp: { id: location.hostname, name: 'Presensi Pimpinan' },
        user: { id: bitaDariTeks(s.kode), name: s.kode, displayName: s.kode },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        attestation: 'none', timeout: 60000
      } }).then(function (cred) {
        var r = cred.response;
        idBaru = keB64url(cred.rawId);
        aturSibuk(true, 'Menyimpan…');
        return panggil('daftarPasskey', { kode: s.kode, perangkat: idPerangkat(), token: s.token, tantang: t.tantang, idKredensial: idBaru, clientData: keB64url(r.clientDataJSON), attestationObject: keB64url(r.attestationObject) });
      }, function (g) { return { ok: false, kode: 'DIBATALKAN', pesan: pesanGalatCepat(g, 'daftar') }; });
    }).then(function (j) {
      aturSibuk(false);
      if (j.kode === 'SESI_TIDAK_SAH') { kembaliKeMasuk('Sesi berakhir. Masuk kembali.'); return; }
      if (j.ok && idBaru) {
        simpan(KUNCI_CEPAT, JSON.stringify({ kode: s.kode, id: idBaru }));
        terapkanInfoCepat(j.masukCepat);
        pesanKe('pesan-cepat', 'Masuk cepat aktif. Lain kali cukup verifikasi wajah atau sidik jari.', 'sukses');
        return;
      }
      pesanKe('pesan-cepat', j.pesan || 'Masuk cepat tidak dapat diaktifkan.', 'galat');
    });
  }
  function matikanCepat() {
    var s = bacaSesi();
    if (sibuk || !s) return;
    pesanKe('pesan-cepat', '');
    aturSibuk(true, 'Mematikan masuk cepat…');
    panggil('hapusPasskey', { kode: s.kode, perangkat: idPerangkat(), token: s.token }).then(function (j) {
      aturSibuk(false);
      if (j.kode === 'SESI_TIDAK_SAH') { hapus(KUNCI_CEPAT); kembaliKeMasuk('Sesi berakhir. Masuk kembali.'); return; }
      if (!j.ok) { pesanKe('pesan-cepat', j.pesan || 'Tidak dapat mematikan masuk cepat.', 'galat'); return; }
      hapus(KUNCI_CEPAT);
      terapkanInfoCepat(j.masukCepat);
      pesanKe('pesan-cepat', 'Masuk cepat dimatikan. Masuk berikutnya memakai kode dan PIN.', 'peringatan');
    });
  }

  function keluar() {
    hapus(KUNCI_SESI);
    modeMasuk = 'cepat';
    $('isi-kode').value = ''; $('isi-pin').value = '';
    tutupPratinjau();
    pesanKe('pesan-masuk', '');
    tampilkan('masuk');
  }

  function mulai() {
    Array.prototype.forEach.call(document.querySelectorAll('img.logo-kpu'), function (g) { g.addEventListener('error', function () { g.hidden = true; }); });
    if (!alamat()) { document.body.setAttribute('data-layar', 'masuk'); $('belum-diatur').hidden = false; $('hero').hidden = false; return; }
    $('form-masuk').addEventListener('submit', masuk);
    $('tombol-datang').addEventListener('click', function () { bukaPratinjau('datang'); });
    $('tombol-pulang').addEventListener('click', function () { bukaPratinjau('pulang'); });
    $('tombol-kirim').addEventListener('click', kirim);
    $('tombol-batal').addEventListener('click', batalPratinjau);
    $('tombol-ulang-lokasi').addEventListener('click', mintaLokasi);
    $('tombol-hapus-foto').addEventListener('click', function () { kosongkanFoto(); gambarPratinjau(); });
    $('tombol-lihat-pin').addEventListener('click', function () {
      var terlihat = $('isi-pin').type === 'text';
      $('isi-pin').type = terlihat ? 'password' : 'text';
      $('ikon-mata').hidden = !terlihat; $('ikon-mata-coret').hidden = terlihat;
      $('tombol-lihat-pin').setAttribute('aria-pressed', terlihat ? 'false' : 'true');
      $('tombol-lihat-pin').setAttribute('aria-label', terlihat ? 'Tampilkan PIN' : 'Sembunyikan PIN');
    });
    $('tombol-segarkan').addEventListener('click', function () { pesanKe('pesan-hasil', ''); muatStatus(); });
    $('tombol-keluar').addEventListener('click', keluar);
    $('tombol-cepat').addEventListener('click', masukCepat);
    $('tautan-ganti').addEventListener('click', gantiModeMasuk);
    $('tombol-aktifkan-cepat').addEventListener('click', aktifkanCepat);
    $('tombol-matikan-cepat').addEventListener('click', matikanCepat);
    if (cepatDidukung && window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable) {
      window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(function (ok) { cepatDidukung = ok === true; aturModeMasuk(); gambarKartuCepat(); }, function () { /* tetap */ });
    }
    $('isi-selfie').addEventListener('change', pilihFoto);
    var s = bacaSesi();
    if (s) { bukaUtama(s.kode, { tanggal: '', waktu: '', datang: null, pulang: null, perangkatSah: true }); muatStatus(); } else tampilkan('masuk');
  }
  mulai();
}());
