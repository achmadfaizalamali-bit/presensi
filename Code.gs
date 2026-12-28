const SHEETS = {
  Users: ['nip','nama','jabatan','salt','hash','face','token'],
  Lokasi: ['id','nama','lat','lng','radius'],
  Ket: ['tanggal','nip','sesi','ket'],
  Izin: ['id','diajukan','nip','nama','jenis','mulai','selesai','alasan','bukti','status'],
  Presensi: ['waktu','tanggal','nip','nama','jenis','lokasi','jarak','lat','lng','selisihWajah','foto']
};

// Jalankan sekali dari editor
function setup() {
  const ss = SpreadsheetApp.getActive();
  for (const n in SHEETS) {
    const s = ss.getSheetByName(n) || ss.insertSheet(n);
    s.getRange(1, 1, 1, SHEETS[n].length).setValues([SHEETS[n]]);
  }
  folderFoto();
  Logger.log(hariLibur(Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM')));
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'hapusLama')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('hapusLama').timeBased().everyDays(1).atHour(1).create();
}

// Otomatis tiap hari: hapus presensi dan foto yang berumur lebih dari 5 tahun
function hapusLama() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 5);
    const batas = Utilities.formatDate(d, 'Asia/Jakarta', 'yyyy-MM-dd');
    const lama = rows('Presensi').filter(p => String(p.tanggal) < batas);
    rows('Izin').filter(z => String(z.selesai) < batas).reverse().forEach(z => {
      const m = /[-\w]{25,}/.exec(String(z.bukti));
      if (m) try { DriveApp.getFileById(m[0]).setTrashed(true); } catch (e) { console.warn(e.message); }
      sheet('Izin').deleteRow(z._row);
    });
    rows('Ket').filter(k => String(k.tanggal) < batas).reverse().forEach(k => sheet('Ket').deleteRow(k._row));
    lama.reverse().forEach(p => {
      const m = /[-\w]{25,}/.exec(String(p.foto));
      if (m) try { DriveApp.getFileById(m[0]).setTrashed(true); } catch (e) { console.warn(e.message); }
      sheet('Presensi').deleteRow(p._row);
    });
  } finally {
    lock.releaseLock();
  }
}
function bacaLogo(id) {
  if (!id) return '';
  try {
    return 'data:image/png;base64,' + Utilities.base64Encode(DriveApp.getFileById(id).getBlob().getBytes());
  } catch (e) { return ''; }
}
function gantiLogo(dataUrl) {
  const p = PropertiesService.getScriptProperties(), lama = p.getProperty('LOGO_ID');
  if (dataUrl) {
    const m = /^data:image\/png;base64,([A-Za-z0-9+\/=]{1,800000})$/.exec(dataUrl);
    if (!m) fail('Logo tidak valid atau terlalu besar');
    p.setProperty('LOGO_ID', folderFoto().createFile(Utilities.newBlob(Utilities.base64Decode(m[1]), 'image/png', 'logo.png')).getId());
  } else p.deleteProperty('LOGO_ID');
  if (lama) try { DriveApp.getFileById(lama).setTrashed(true); } catch (e) { console.warn(e.message); }
}
const kantor = () => {
  const p = PropertiesService.getScriptProperties();
  return {nama: p.getProperty('KANTOR_NAMA') || '', alamat: p.getProperty('KANTOR_ALAMAT') || '',
    logo: bacaLogo(p.getProperty('LOGO_ID'))};
};

function folderFoto() {
  const p = PropertiesService.getScriptProperties();
  let id = p.getProperty('FOLDER_FOTO');
  if (!id) p.setProperty('FOLDER_FOTO', id = DriveApp.createFolder('Foto Presensi').getId());
  return DriveApp.getFolderById(id);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const q = JSON.parse(e.postData.contents);
    // Cek perubahan: ringan, tanpa antrean kunci
    if (q.action === 'versi') return out({ok: true, v: CacheService.getScriptCache().get('versi') || '0'});
    lock.waitLock(20000);
    const hasil = ({login: login, logout: logout, absen: absen, info: info, ajukan: ajukan}[q.action] || admin)(q);
    if (['data', 'rekap', 'info', 'login', 'logout', 'sesiAdmin', 'keluarAdmin'].indexOf(q.action) < 0) tandaiBerubah();
    return out(Object.assign({ok: true}, hasil));
  } catch (err) {
    return out({ok: false, error: err.message});
  } finally {
    lock.releaseLock();
  }
}
const tandaiBerubah = () => CacheService.getScriptCache().put('versi', String(Date.now()), 21600);
// Berjalan otomatis jika isi Sheet diedit manual
function onEdit() { tandaiBerubah(); }
const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
const sheet = n => SpreadsheetApp.getActive().getSheetByName(n);
const rows = n => sheet(n).getDataRange().getValues().slice(1)
  .map((r, i) => SHEETS[n].reduce((o, k, c) => (o[k] = r[c], o), {_row: i + 2}));
// Teks diberi awalan ' agar NIP panjang tidak berubah dan formula tidak dieksekusi
const clean = a => a.map(v => typeof v === 'string' ? "'" + v : v);
function fail(m) { throw new Error(m); }
const hash = (pin, salt) => Utilities.base64Encode(
  Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + pin));

function guard(key, valid) {
  const c = CacheService.getScriptCache(), n = Number(c.get(key) || 0);
  if (n >= 5) fail('Terlalu banyak percobaan, tunggu 10 menit');
  if (!valid) { c.put(key, String(n + 1), 600); fail('Data masuk salah'); }
  c.remove(key);
}
const validFace = f => Array.isArray(f) && f.length === 128 && f.every(Number.isFinite);

function admin(q) {
  const secret = PropertiesService.getScriptProperties().getProperty('ADMIN_PASS');
  if (!secret) fail('ADMIN_PASS belum dibuat');
  // Sesi admin 30 hari; batal jika logout atau ADMIN_PASS diganti
  const props = PropertiesService.getScriptProperties();
  const tanda = exp => 'T.' + exp + '.' + hash(secret + exp, props.getProperty('ADMIN_EPOCH') || '0');
  if (String(q.pass).indexOf('T.') === 0) {
    const exp = Number(String(q.pass).split('.')[1]);
    if (!(exp > Date.now()) || q.pass !== tanda(exp)) fail('Sesi berakhir, silakan login lagi');
  } else guard('admin', q.pass === secret);
  if (q.action === 'sesiAdmin') return {token: tanda(Date.now() + 30 * 864e5)};
  if (q.action === 'keluarAdmin') { props.setProperty('ADMIN_EPOCH', String(Date.now())); return {}; }

  if (q.action === 'hapusLogo') {
    gantiLogo('');
    return {};
  }
  if (q.action === 'saveKantor') {
    if (!q.nama || !q.alamat) fail('Nama dan alamat kantor wajib diisi');
    PropertiesService.getScriptProperties().setProperties({KANTOR_NAMA: q.nama, KANTOR_ALAMAT: q.alamat});
    if (q.logo) gantiLogo(q.logo);
    return {};
  }
  if (q.action === 'saveSesi') {
    const s = q.sesi;
    if (!Array.isArray(s) || s.length < 1 || s.length > 10 || new Set(s).size !== s.length ||
        !s.every(n => /^[\w ]{1,40}$/.test(n))) fail('Isi 1-10 nama absen yang berbeda (huruf/angka)');
    PropertiesService.getScriptProperties().setProperty('SESI', JSON.stringify(s));
    PropertiesService.getScriptProperties().setProperty('JAM', JSON.stringify(q.jam || {}));
    return {};
  }
  if (q.action === 'putus') {
    const z = rows('Izin').find(z => z.id === q.id);
    if (!z || z.status !== 'Menunggu' || ['Disetujui', 'Ditolak'].indexOf(q.status) < 0) fail('Pengajuan tidak bisa diproses');
    sheet('Izin').getRange(z._row, 10).setValue(q.status);
    return {};
  }
  if (q.action === 'saveKet') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.tanggal) || daftarSesi().indexOf(q.sesi) < 0 ||
        !rows('Users').some(u => String(u.nip) === q.nip)) fail('Data keterangan tidak valid');
    const lama = rows('Ket').find(k => k.tanggal === q.tanggal && String(k.nip) === q.nip && k.sesi === q.sesi);
    if (lama) sheet('Ket').deleteRow(lama._row);
    if (q.ket) sheet('Ket').appendRow(clean([q.tanggal, q.nip, q.sesi, String(q.ket).slice(0, 100)]));
    return {};
  }
  if (q.action === 'data') return {
    kantor: kantor(),
    sesi: daftarSesi(),
    jam: jamSesi(),
    izin: rows('Izin').sort((a, b) => (b.status === 'Menunggu') - (a.status === 'Menunggu') || b._row - a._row).slice(0, 200),
    users: rows('Users').map(u => ({nip: String(u.nip), nama: u.nama, jabatan: u.jabatan})),
    lokasi: rows('Lokasi'),
    presensi: rows('Presensi').slice(-200).reverse()
  };
  if (q.action === 'saveUser') {
    const old = rows('Users').find(u => String(u.nip) === q.nip);
    if (!q.nip || !q.nama) fail('NIP dan nama wajib diisi');
    if (q.isNew && old) fail('NIP sudah terdaftar');
    if (!q.isNew && !old) fail('Karyawan tidak ditemukan');
    if ((!old || q.pin) && !/^\d{6,12}$/.test(q.pin)) fail('PIN harus 6-12 angka');
    if ((!old || q.face) && !validFace(q.face)) fail('Data wajah tidak valid');
    const salt = q.pin ? Utilities.getUuid() : old.salt;
    const row = clean([q.nip, q.nama, q.jabatan, salt,
      q.pin ? hash(q.pin, salt) : old.hash,
      q.face ? JSON.stringify(q.face) : old.face,
      q.pin ? '' : old.token]);
    if (old) sheet('Users').getRange(old._row, 1, 1, row.length).setValues([row]);
    else sheet('Users').appendRow(row);
  } else if (q.action === 'rekap') {
    const log = rows('Presensi').filter(p => String(p.tanggal).indexOf(q.bulan + '-') === 0);
    const detail = log.map(p => [p.tanggal, String(p.waktu).slice(11), String(p.nip), p.nama, p.jenis, p.lokasi, p.jarak]);
    const izin = {};
    rows('Izin').filter(z => z.status === 'Disetujui').forEach(z => {
      for (let t = new Date(z.mulai + 'T00:00:00Z'); t.toISOString().slice(0, 10) <= z.selesai; t.setUTCDate(t.getUTCDate() + 1)) {
        const tgl = t.toISOString().slice(0, 10);
        if (tgl.indexOf(q.bulan + '-') === 0) izin[z.nip + '|' + tgl] = [tgl, '-', String(z.nip), z.nama, z.jenis, '-', '-'];
      }
    });
    const daftar = Object.values(izin);
    detail.push.apply(detail, daftar);
    const ket = rows('Ket').filter(k => String(k.tanggal).indexOf(q.bulan + '-') === 0)
      .map(k => [k.tanggal, String(k.nip), k.sesi, k.ket]);
    ket.forEach(k => {
      const u = rows('Users').find(u => String(u.nip) === k[1]);
      detail.push([k[0], '-', k[1], u ? u.nama : '-', k[2] + ': ' + k[3], '-', '-']);
    });
    detail.sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1]));
    return {ket: ket, kantor: kantor(), libur: hariLibur(q.bulan), detail: detail, rekap: rows('Users').map(u => {
      const milik = log.filter(p => String(p.nip) === String(u.nip));
      const hadir = Array.from(new Set(milik.map(p => p.tanggal)));
      const lengkap = hadir.filter(t => daftarSesi().every(s => milik.some(p => p.tanggal === t && p.jenis === s))).length;
      const jumlah = j => daftar.filter(d => d[2] === String(u.nip) && d[4] === j).length;
      return [String(u.nip), u.nama, hadir.length, lengkap, hadir.length - lengkap, jumlah('Cuti Tahunan'), jumlah('Sakit'), jumlah('Izin Pribadi'), jumlah('Dinas Luar')];
    })};
  } else if (q.action === 'delUser') {
    const u = rows('Users').find(u => String(u.nip) === q.nip);
    if (u) sheet('Users').deleteRow(u._row);
  } else if (q.action === 'saveLoc') {
    const lat = Number(q.lat), lng = Number(q.lng), radius = Number(q.radius);
    if (!q.nama || q.lat === '' || q.lng === '' || !(Math.abs(lat) <= 90) ||
        !(Math.abs(lng) <= 180) || !(radius > 0)) fail('Lengkapi data lokasi');
    const old = rows('Lokasi').find(l => l.id === q.id);
    const row = clean([old ? old.id : Utilities.getUuid(), q.nama, lat, lng, radius]);
    if (old) sheet('Lokasi').getRange(old._row, 1, 1, 5).setValues([row]);
    else sheet('Lokasi').appendRow(row);
  } else if (q.action === 'delLoc') {
    const l = rows('Lokasi').find(l => l.id === q.id);
    if (l) sheet('Lokasi').deleteRow(l._row);
  } else fail('Aksi tidak dikenal');
  return {};
}

function meter(a, b, c, d) {
  const r = x => x * Math.PI / 180;
  const h = Math.sin(r(c - a) / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(r(d - b) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

function login(q) {
  const u = rows('Users').find(u => String(u.nip) === q.nip);
  guard('u_' + q.nip, u && hash(q.pin, u.salt) === u.hash);
  const token = Utilities.getUuid() + Utilities.getUuid();
  sheet('Users').getRange(u._row, 7).setValue(hash(token, 'sesi'));
  return {token: token, nama: u.nama};
}
function session(token) {
  const h = hash(String(token), 'sesi');
  return rows('Users').find(u => u.token === h) || fail('Sesi berakhir, silakan login lagi');
}
function logout(q) {
  const h = hash(String(q.token), 'sesi');
  const u = rows('Users').find(u => u.token === h);
  if (u) sheet('Users').getRange(u._row, 7).setValue('');
  return {};
}

const daftarSesi = () => JSON.parse(PropertiesService.getScriptProperties().getProperty('SESI') || '["Masuk","Pulang"]');
const jamSesi = () => JSON.parse(PropertiesService.getScriptProperties().getProperty('JAM') || '{}');
function info(q) {
  const u = session(q.token);
  const tgl = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
  return {profil: {nama: u.nama, nip: String(u.nip), jabatan: u.jabatan}, sesi: daftarSesi(), jam: jamSesi(), hari: rows('Presensi').filter(p => String(p.nip) === String(u.nip) && p.tanggal === tgl).map(p => p.jenis), lokasi: rows('Lokasi'), izin: rows('Izin').filter(z => String(z.nip) === String(u.nip)).slice(-20).reverse()};
}
function ajukan(q) {
  const u = session(q.token), tglOk = t => /^\d{4}-\d{2}-\d{2}$/.test(t);
  if (['Sakit', 'Izin Pribadi', 'Cuti Tahunan', 'Dinas Luar'].indexOf(q.jenis) < 0 || !tglOk(q.mulai) || !tglOk(q.selesai) || q.selesai < q.mulai || !q.alasan)
    fail('Lengkapi jenis, tanggal, dan alasan dengan benar');
  if ((new Date(q.selesai) - new Date(q.mulai)) / 864e5 > 92) fail('Maksimal 3 bulan per pengajuan');
  if (rows('Izin').some(z => String(z.nip) === String(u.nip) && z.status !== 'Ditolak' && z.mulai <= q.selesai && z.selesai >= q.mulai))
    fail('Sudah ada pengajuan pada tanggal tersebut');
  let bukti = '';
  if (q.bukti) {
    const m = /^data:(image\/jpeg|image\/png|application\/pdf);base64,([A-Za-z0-9+\/=]{1,4200000})$/.exec(q.bukti);
    if (!m) fail('Bukti harus JPG, PNG, atau PDF maksimal 3 MB');
    bukti = folderFoto().createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1],
      'bukti_' + u.nip + '_' + q.mulai + '.' + m[1].split('/')[1])).getUrl();
  }
  sheet('Izin').appendRow(clean([Utilities.getUuid(), Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm'),
    String(u.nip), u.nama, q.jenis, q.mulai, q.selesai, q.alasan.slice(0, 300), bukti, 'Menunggu']));
  return {};
}

// Hari libur dan hari besar dari kalender publik Google
function hariLibur(bulan) {
  const cache = CacheService.getScriptCache(), simpan = cache.get('libur_' + bulan);
  if (simpan) return JSON.parse(simpan);
  try {
    const ics = UrlFetchApp.fetch('https://calendar.google.com/calendar/ical/' +
      encodeURIComponent('id.indonesian#holiday@group.v.calendar.google.com') + '/public/basic.ics')
      .getContentText().replace(/\r?\n[ \t]/g, '');
    const hasil = ics.split('BEGIN:VEVENT').slice(1).map(e => {
      const d = /DTSTART[^:\n]*:(\d{4})(\d{2})(\d{2})/.exec(e), n = /SUMMARY:(.*)/.exec(e);
      return d && n ? [d[1] + '-' + d[2] + '-' + d[3], n[1].trim().replace(/\\(.)/g, '$1')] : null;
    }).filter(x => x && x[0].indexOf(bulan + '-') === 0).sort();
    cache.put('libur_' + bulan, JSON.stringify(hasil), 21600);
    return hasil;
  } catch (e) {
    console.warn(e.message);
    return [['-', 'Data kalender gagal dimuat']];
  }
}

// Pencocokan wajah dan jarak dihitung di server
function absen(q) {
  const u = session(q.token);
  q.nip = String(u.nip);
  if (daftarSesi().indexOf(q.jenis) < 0) fail('Jenis presensi salah');
  const hariIni = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd');
  if (rows('Izin').some(z => String(z.nip) === q.nip && z.status === 'Disetujui' && z.mulai <= hariIni && z.selesai >= hariIni))
    fail('Anda sedang cuti atau izin hari ini');
  if (!validFace(q.face)) fail('Data wajah tidak valid');
  const ref = JSON.parse(u.face);
  const diff = Math.sqrt(ref.reduce((s, v, i) => s + (v - q.face[i]) ** 2, 0));
  if (diff > 0.5) fail('Wajah tidak cocok');
  if (!Number.isFinite(q.lat) || !Number.isFinite(q.lng) || !(q.acc <= 100))
    fail('GPS kurang akurat, pindah ke tempat terbuka');
  const near = rows('Lokasi').map(l => ({l, d: meter(q.lat, q.lng, l.lat, l.lng)}))
    .sort((a, b) => (a.d - a.l.radius) - (b.d - b.l.radius))[0];
  if (!near) fail('Admin belum mengatur lokasi');
  if (near.d > near.l.radius) fail('Di luar area presensi (' + Math.round(near.d) + ' m dari ' + near.l.nama + ')');
  const now = new Date();
  const tgl = Utilities.formatDate(now, 'Asia/Jakarta', 'yyyy-MM-dd');
  const jam = Utilities.formatDate(now, 'Asia/Jakarta', 'HH:mm:ss');
  if (rows('Presensi').some(p => String(p.nip) === q.nip && p.tanggal === tgl && p.jenis === q.jenis))
    fail('Anda sudah presensi ' + q.jenis.toLowerCase() + ' hari ini');
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+\/=]{1000,300000})$/.exec(q.foto);
  if (!m) fail('Foto bukti tidak valid');
  const foto = folderFoto().createFile(Utilities.newBlob(Utilities.base64Decode(m[1]), 'image/jpeg',
    q.nip + '_' + tgl + '_' + q.jenis + '.jpg')).getUrl();
  sheet('Presensi').appendRow(clean([tgl + ' ' + jam, tgl, q.nip, u.nama, q.jenis,
    near.l.nama, Math.round(near.d), q.lat, q.lng, Number(diff.toFixed(3)), foto]));
  return {message: 'Presensi ' + q.jenis.toLowerCase() + ' berhasil, ' + u.nama + ' (' + jam + ' WIB)'};
}
