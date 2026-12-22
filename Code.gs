// Backend Absensi: tempel di Google Sheet > Ekstensi > Apps Script
const TZ = 'Asia/Jakarta';
const H = {
  Users: ['id','name','nip','jabatan','username','role','salt','hash','face'],
  Absensi: ['id','userId','name','date','time','sessionId','sessionName','status','distance','officeName','photo','lat','lng'],
  Izin: ['id','userId','name','type','date','reason','status','proof'],
  Sesi: ['id','name','start','end','color'],
  Setting: ['key','value']
};
function sheet(n) { return SpreadsheetApp.getActive().getSheetByName(n); }
function read(n) {
  const v = sheet(n).getDataRange().getDisplayValues().slice(1);
  return v.map(r => Object.fromEntries(H[n].map((k, i) => [k, r[i]])));
}
function write(n, rows) {
  const s = sheet(n);
  if (s.getLastRow() > 1) s.getRange(2, 1, s.getLastRow() - 1, H[n].length).clearContent();
  if (rows.length) put(s, 2, rows.map(o => H[n].map(k => o[k] ?? '')));
}
function add(n, o) { const s = sheet(n); put(s, s.getLastRow() + 1, [H[n].map(k => o[k] ?? '')]); }
function put(s, row, v) {
  const extra = row + v.length - 1 - s.getMaxRows();
  if (extra > 0) s.insertRowsAfter(s.getMaxRows(), extra);
  s.getRange(row, 1, v.length, v[0].length).setNumberFormat('@').setValues(v); }
function clean(t) { return String(t ?? '').replace(/'/g, '’').replace(/[<>"`\\]/g, '').replace(/^[=+\-@\s]+/, '').slice(0, 300); }
function hash(p, salt) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + p, Utilities.Charset.UTF_8));
}
function need(c, msg) { if (!c) throw new Error(msg); }

// Jalankan dari editor. Membuat tab dan mengatur ulang akun admin.
function setup() {
  const ss = SpreadsheetApp.getActive();
  Object.keys(H).forEach(n => { if (!ss.getSheetByName(n)) put(ss.insertSheet(n), 1, [H[n]]); });
  if (!read('Sesi').length) write('Sesi', [
    { id: 'masuk', name: 'Absen Masuk', start: '06:30', end: '08:00', color: 'primary' },
    { id: 'pulang', name: 'Absen Pulang', start: '15:30', end: '17:30', color: 'emerald' }]);
  const users = read('Users');
  let a = users.find(u => u.role === 'admin');
  if (!a) users.push(a = { id: 1, name: 'Administrator', role: 'admin' });
  a.username = 'admin';
  a.salt = Utilities.getUuid();
  a.hash = hash('ADMIN123', a.salt); // ganti di sini lalu jalankan setup lagi
  write('Users', users);
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'hapusDataLama').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('hapusDataLama').timeBased().everyDays(1).atHour(1).inTimezone(TZ).create();
}

// Otomatis tiap hari: hapus absensi, izin, dan fotonya yang lebih dari 5 tahun
function hapusDataLama() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const d = new Date();
    d.setFullYear(d.getFullYear() - 5);
    const batas = Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
    [['Absensi', 'photo'], ['Izin', 'proof']].forEach(([tab, kolom]) => {
      const rows = read(tab), sisa = rows.filter(r => r.date >= batas);
      if (sisa.length === rows.length) return;
      rows.filter(r => r.date < batas && r[kolom]).forEach(r => {
        try { DriveApp.getFileById(r[kolom]).setTrashed(true); } catch (e) { console.log(e.message); }
      });
      write(tab, sisa);
    });
  } finally { lock.releaseLock(); }
}
function settings() {
  const m = Object.fromEntries(read('Setting').map(r => [r.key, r.value]));
  return { appName: m.appName || 'PresensiKu',
    office: m.office ? JSON.parse(m.office) : { name: 'Kantor Pusat Banyuwangi', lat: -8.2192, lng: 114.3691, radius: 100 } };
}
function folder() {
  const it = DriveApp.getFoldersByName('Foto Absensi');
  return it.hasNext() ? it.next() : DriveApp.createFolder('Foto Absensi');
}
function saveImage(url, name) {
  const m = String(url).match(/^data:image\/jpeg;base64,(.+)$/);
  need(m && m[1].length < 2000000, 'Foto tidak valid');
  return folder().createFile(Utilities.newBlob(Utilities.base64Decode(m[1]), 'image/jpeg', name + '.jpg')).getId();
}

// Kode kantor: berubah tiap 60 detik
function officeCode(slot) {
  const p = PropertiesService.getScriptProperties();
  let key = p.getProperty('codeKey');
  if (!key) p.setProperty('codeKey', key = Utilities.getUuid());
  const b = Utilities.computeHmacSha256Signature(String(slot), key);
  return String(((b[0] & 127) * 16777216 + (b[1] & 255) * 65536 + (b[2] & 255) * 256 + (b[3] & 255)) % 1000000).padStart(6, '0');
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
    return json(Object.assign({ ok: true }, route(JSON.parse(e.postData.contents))));
  } catch (err) {
    return json({ ok: false, error: err.message });
  } finally { lock.releaseLock(); }
}
function json(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function route(q) {
  const cache = CacheService.getScriptCache();
  if (q.action === 'login') {
    const name = String(q.username).trim().toLowerCase(), key = 'fail_' + name.slice(0, 50);
    const fails = Number(cache.get(key) || 0);
    need(fails < 5, 'Terlalu banyak percobaan. Tunggu 15 menit.');
    const u = read('Users').find(x => x.username === name);
    if (!u || hash(q.password, u.salt) !== u.hash) { cache.put(key, String(fails + 1), 900); need(false, 'Username atau password salah'); }
    const token = Utilities.getUuid();
    cache.put(token, u.id, 21600);
    return { token };
  }
  const users = read('Users');
  const me = users.find(u => u.id === cache.get(String(q.token)));
  need(me, 'Sesi berakhir, silakan login ulang');
  const admin = me.role === 'admin', onlyAdmin = () => need(admin, 'Khusus admin');
  const pub = u => ({ id: Number(u.id), name: u.name, nip: u.nip, jabatan: u.jabatan, username: u.username });
  const mine = r => admin || r.userId === me.id;
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');

  switch (q.action) {
    case 'data': return Object.assign(settings(), {
      me: Object.assign(pub(me), { role: me.role }), sessions: read('Sesi'),
      users: admin ? users.filter(u => u.role !== 'admin').map(pub) : [pub(me)],
      records: read('Absensi').filter(mine).reverse().map(r => Object.assign(r, { name: (users.find(u => u.id === r.userId) || r).name, id: Number(r.id), distance: Number(r.distance) })),
      leaves: read('Izin').filter(mine).reverse().map(r => Object.assign(r, { name: (users.find(u => u.id === r.userId) || r).name, id: Number(r.id) }))
    });
    case 'kode': {
      onlyAdmin();
      const now = Math.floor(Date.now() / 1000);
      return { kode: officeCode(Math.floor(now / 60)), left: 60 - now % 60 };
    }
    case 'absen': {
      need(!admin, 'Admin tidak absen');
      const s = read('Sesi').find(x => x.id === q.sessionId);
      need(s, 'Sesi tidak ada');
      const time = Utilities.formatDate(new Date(), TZ, 'HH:mm');
      need(time >= s.start, 'Sesi belum dibuka');
      need(!read('Absensi').some(r => r.userId === me.id && r.date === today && r.sessionId === s.id), 'Sudah absen sesi ini');
      const key = 'kode_' + me.id, wrong = Number(cache.get(key) || 0), slot = Math.floor(Date.now() / 60000);
      need(wrong < 5, 'Terlalu banyak kode salah. Tunggu 15 menit.');
      if (q.kode !== officeCode(slot) && q.kode !== officeCode(slot - 1)) { cache.put(key, String(wrong + 1), 900); need(false, 'Kode kantor salah atau kedaluwarsa'); }
      need(Number.isFinite(q.lat) && Number.isFinite(q.lng) && q.acc <= 100, 'Akurasi GPS kurang');
      const o = settings().office, rad = x => x * Math.PI / 180;
      const a = Math.sin(rad(q.lat - o.lat) / 2) ** 2 + Math.cos(rad(o.lat)) * Math.cos(rad(q.lat)) * Math.sin(rad(q.lng - o.lng) / 2) ** 2;
      const distance = Math.round(12742000 * Math.asin(Math.sqrt(a)));
      need(distance <= o.radius, 'Di luar radius kantor (' + distance + ' m)');
      const d = q.descriptor;
      need(Array.isArray(d) && d.length === 128 && d.every(Number.isFinite), 'Data wajah tidak valid');
      if (me.face) {
        const f = JSON.parse(me.face);
        need(Math.sqrt(f.reduce((t, v, i) => t + (v - d[i]) ** 2, 0)) < 0.5, 'Wajah tidak cocok');
      }
      const photo = saveImage(q.photo, today + '_' + me.username + '_' + s.id);
      if (!me.face) { me.face = JSON.stringify(d); write('Users', users); }
      const status = time > s.end ? 'Terlambat' : 'Tepat Waktu';
      add('Absensi', { id: Date.now(), userId: me.id, name: me.name, date: today, time, sessionId: s.id, sessionName: s.name,
        status, distance, officeName: o.name, photo, lat: q.lat, lng: q.lng });
      return { message: s.name + ' tercatat (' + status + ')' };
    }
    case 'izin': {
      need(/^\d{4}-\d\d-\d\d$/.test(q.date) && clean(q.reason), 'Lengkapi tanggal dan alasan');
      add('Izin', { id: Date.now(), userId: me.id, name: me.name, type: clean(q.type), date: q.date, reason: clean(q.reason),
        status: 'Menunggu', proof: q.proof ? saveImage(q.proof, 'bukti_' + me.username + '_' + q.date) : '' });
      return {};
    }
    case 'foto': {
      const owns = read('Absensi').some(r => r.photo === q.id && mine(r)) || read('Izin').some(r => r.proof === q.id && mine(r));
      need(owns, 'Foto tidak ditemukan');
      return { src: 'data:image/jpeg;base64,' + Utilities.base64Encode(DriveApp.getFileById(q.id).getBlob().getBytes()) };
    }
    case 'statusIzin': {
      onlyAdmin();
      const rows = read('Izin'), r = rows.find(x => x.id === String(q.id));
      need(r, 'Data tidak ada'); r.status = clean(q.status); write('Izin', rows); return {};
    }
    case 'saveSessions':
      onlyAdmin();
      need(q.sessions.length && q.sessions.every(s => /^\d\d:\d\d$/.test(s.start) && s.end > s.start), 'Jam selesai harus setelah jam mulai');
      write('Sesi', q.sessions.map(s => Object.fromEntries(H.Sesi.map(k => [k, clean(s[k])])))); return {};
    case 'saveSettings': {
      onlyAdmin();
      const o = q.office;
      write('Setting', [{ key: 'appName', value: clean(q.appName) },
        { key: 'office', value: JSON.stringify({ name: clean(o.name), lat: Number(o.lat), lng: Number(o.lng), radius: Number(o.radius) }) }]);
      return {};
    }
    case 'saveUser': {
      onlyAdmin();
      let u = users.find(x => x.id === String(q.id));
      const username = clean(q.username).toLowerCase(), name = clean(q.name), pass = String(q.password || '');
      need(name && username, 'Nama dan username wajib');
      need(!users.some(x => x !== u && (x.username === username || x.name === name)), 'Nama atau username sudah dipakai');
      need(pass.length >= 6 || (u && !pass), 'Password minimal 6 karakter');
      if (!u) users.push(u = { id: String(Date.now()), role: 'user' });
      Object.assign(u, { name, username, nip: clean(q.nip), jabatan: clean(q.jabatan) });
      if (pass) { u.salt = Utilities.getUuid(); u.hash = hash(pass, u.salt); }
      write('Users', users); return {};
    }
    case 'deleteUser':
      onlyAdmin();
      write('Users', users.filter(u => u.id !== String(q.id) || u.role === 'admin')); return {};
  }
  throw new Error('Aksi tidak dikenal');
}
