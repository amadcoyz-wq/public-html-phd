import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import worker, { __test, TitleRequestQueue } from '../src/index.js';

const template = await readFile(new URL('../public/templates/NOTA_DINAS.rtf', import.meta.url), 'utf8');
const wranglerConfig = JSON.parse(await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'));
const secret = 'test-session-secret-please-change-before-deploy';
const spreadsheetId = 'test-spreadsheet-id-1234567890';
const row = [
  '245', '15/12/2026 08:00', 'Dinas Pendidikan', '14/12/2026',
  '420/123/Disdik/2026', 'SURAT KEPUTUSAN BUPATI',
  'Penetapan Tim Pengelola Kegiatan Pendidikan', 'Pemohon Uji', '08123456789',
  'https://example.invalid/qr', 'DALAM PROSES KOREKSI', '', '', 'token-qr-private', ''
];
const header = [
  'NOMOR REGISTER', 'TANGGAL INPUT', 'ASAL DINAS', 'TANGGAL SURAT',
  'NOMOR SURAT', 'JENIS PHD', 'JUDUL PRODUK HUKUM'
];

function request(path, payload, method = 'POST', extraHeaders = {}) {
  const headers = new Headers({ 'content-type': 'application/json', origin: 'https://public.example' });
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
  return new Request(`https://public.example${path}`, {
    method, headers,
    body: method === 'POST' ? JSON.stringify(payload ?? {}) : undefined
  });
}

async function loginAsAdmin(env) {
  const response = await worker.fetch(request('/api/admin/login', { password: '2468' }), env);
  const result = await response.json();
  assert.equal(response.status, 200, result.message);
  const setCookie = response.headers.get('set-cookie') || '';
  assert.match(setCookie, /HttpOnly/u);
  assert.match(setCookie, /Secure/u);
  assert.match(setCookie, /SameSite=Strict/u);
  return setCookie.split(';')[0];
}


function makeMemoryKV() {
  const values = new Map();
  return {
    values,
    async get(key, options = {}) {
      const value = values.get(key);
      if (value === undefined) return null;
      if (options === 'json' || options?.type === 'json') return JSON.parse(value);
      return value;
    },
    async put(key, value) {
      values.set(key, String(value));
    },
    async delete(key) {
      values.delete(key);
    }
  };
}

async function makeGoogleEnv(options = {}) {
  const pair = await crypto.subtle.generateKey({
    name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256'
  }, true, ['sign', 'verify']);
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
  const pem = `-----BEGIN PRIVATE KEY-----\n${Buffer.from(pkcs8).toString('base64').match(/.{1,64}/gu).join('\n')}\n-----END PRIVATE KEY-----`;
  const calls = [];
  const env = {
    ADMIN_PHD_SPREADSHEET_ID: spreadsheetId,
    GOOGLE_SERVICE_ACCOUNT_EMAIL: 'public-html-test@sample-project.iam.gserviceaccount.com',
    GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: pem,
    SESSION_SIGNING_SECRET: secret,
    ADMIN_PASSWORD: '2468',
    ADMIN_LOGIN_LIMITER: options.loginLimiter || { limit: async () => ({ success: true }) },
    ALLOW_DATA_REGISTER_READ: 'true',
    ALLOW_TITLE_WRITE: options.allowTitleWrite ? 'true' : 'false',
    ASSETS: { fetch: async () => new Response(template, { status: 200 }) },
    ...(options.withKV ? { TEMPLATES_KV: makeMemoryKV() } : {}),
    OUTBOUND_FETCH: async (url, init = {}) => {
      const parsed = new URL(url);
      calls.push({ url: String(url), method: init.method || 'GET', body: init.body || null, headers: init.headers || {} });
      if (parsed.hostname === 'oauth2.googleapis.com') {
        const form = new URLSearchParams(init.body);
        assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
        assert.ok(form.get('assertion'));
        return new Response(JSON.stringify({ access_token: 'mock-google-access-token', expires_in: 3600 }), { status: 200 });
      }
      if (parsed.hostname !== 'sheets.googleapis.com') throw new Error(`Unexpected host: ${parsed.hostname}`);
      assert.equal(new Headers(init.headers).get('authorization'), 'Bearer mock-google-access-token');
      const method = init.method || 'GET';
      const decodedPath = decodeURIComponent(parsed.pathname);
      if (method === 'GET' && decodedPath.endsWith(`/spreadsheets/${spreadsheetId}`)) {
        return new Response(JSON.stringify({ sheets: [
          { properties: { title: 'PERMOHONAN KOREKSI' } },
          { properties: { title: 'SK SELESAI' } },
          { properties: { title: 'BOOKING TANGGAL' } }
        ] }), { status: 200 });
      }
      if (method === 'GET' && decodedPath.includes('/values/')) {
        const range = decodedPath.split('/values/')[1];
        if (range === "'PERMOHONAN KOREKSI'!A1:G1") return new Response(JSON.stringify({ values: [header] }), { status: 200 });
        if (range === "'PERMOHONAN KOREKSI'!A2:G") return new Response(JSON.stringify({ values: [row.slice(0, 7)] }), { status: 200 });
      }
      if (method === 'PUT' && decodedPath.includes('/values/')) {
        const body = JSON.parse(init.body);
        const range = decodedPath.split('/values/')[1];
        return new Response(JSON.stringify({
          updatedRange: range,
          updatedRows: 1,
          updatedColumns: 1,
          updatedCells: 1,
          updatedData: { values: [[body.values[0][0]]] }
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { message: `Unexpected request ${method} ${decodedPath}` } }), { status: 500 });
    }
  };
  return { env, calls };
}


test('konfigurasi menunjuk Spreadsheet produksi, membatasi login, dan membatasi penulisan judul pada persetujuan', () => {
  assert.equal(wranglerConfig.vars.ADMIN_PHD_SPREADSHEET_ID, '1yhrRFJBzsmn1P536pMIx1I243erXhealF0mpYijmmXo');
  assert.equal(wranglerConfig.vars.ALLOW_DATA_REGISTER_READ, 'true');
  assert.equal(wranglerConfig.vars.ALLOW_TITLE_WRITE, 'true');
  assert.equal(wranglerConfig.keep_vars, true);
  assert.deepEqual(wranglerConfig.kv_namespaces, [{ binding: 'TEMPLATES_KV', id: 'e3ecbe394d5a4ea8bd6d5f9066e84ef4' }]);
  assert.deepEqual(wranglerConfig.assets.run_worker_first, ['/api/*']);
  assert.equal(wranglerConfig.assets.html_handling, 'auto-trailing-slash');
  assert.equal(wranglerConfig.ratelimits[0].name, 'ADMIN_LOGIN_LIMITER');
  assert.equal(wranglerConfig.ratelimits[0].simple.limit, 5);
  assert.equal(wranglerConfig.ratelimits[0].simple.period, 60);
  assert.equal(wranglerConfig.durable_objects.bindings[0].class_name, 'TitleRequestQueue');
  assert.deepEqual(wranglerConfig.migrations[0].new_sqlite_classes, ['TitleRequestQueue']);
  assert.equal(wranglerConfig.ratelimits[1].name, 'TITLE_REQUEST_LIMITER');
});

test('login administrator hanya memakai password dan membuat sesi 8 jam', async () => {
  const { env } = await makeGoogleEnv();
  const response = await worker.fetch(request('/api/admin/login', { password: '2468' }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.authenticated, true);
  const cookie = response.headers.get('set-cookie') || '';
  assert.match(cookie, /^__Host-public_html_admin_session=/u);
  assert.match(cookie, /Max-Age=28800/u);
  assert.match(cookie, /HttpOnly/u);
  assert.match(cookie, /Secure/u);
  assert.match(cookie, /SameSite=Strict/u);
});

test('login menolak password yang salah dan tidak memerlukan username', async () => {
  const { env } = await makeGoogleEnv();
  const response = await worker.fetch(request('/api/admin/login', { password: '0000' }), env);
  const result = await response.json();
  assert.equal(response.status, 401);
  assert.equal(result.success, false);
  assert.match(result.message, /Password ADMIN tidak sesuai/u);
});

test('login gagal tertutup jika rate limiter belum tersedia', async () => {
  const { env } = await makeGoogleEnv();
  delete env.ADMIN_LOGIN_LIMITER;
  const response = await worker.fetch(request('/api/admin/login', { password: '2468' }), env);
  assert.equal(response.status, 503);
});

test('login gagal jika SESSION_SIGNING_SECRET belum dikonfigurasi', async () => {
  const { env } = await makeGoogleEnv();
  delete env.SESSION_SIGNING_SECRET;
  const response = await worker.fetch(request('/api/admin/login', { password: '2468' }), env);
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /SESSION_SIGNING_SECRET/u);
});

test('login membatasi percobaan password dan memeriksa same-origin', async () => {
  const { env } = await makeGoogleEnv({ loginLimiter: { limit: async () => ({ success: false }) } });
  const limited = await worker.fetch(request('/api/admin/login', { password: '2468' }), env);
  assert.equal(limited.status, 429);
  const crossOrigin = new Request('https://public.example/api/admin/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: 'https://attacker.example' },
    body: JSON.stringify({ password: '2468' })
  });
  const rejected = await worker.fetch(crossOrigin, env);
  assert.equal(rejected.status, 403);
});

test('status sesi administrator dan logout bekerja melalui cookie HttpOnly', async () => {
  const { env } = await makeGoogleEnv();
  const unauthenticated = await worker.fetch(request('/api/admin/session', undefined, 'GET'), env);
  assert.equal(unauthenticated.status, 401);
  const cookie = await loginAsAdmin(env);
  const authenticated = await worker.fetch(request('/api/admin/session', undefined, 'GET', { cookie }), env);
  assert.equal(authenticated.status, 200);
  assert.equal((await authenticated.json()).authenticated, true);
  const logout = await worker.fetch(request('/api/admin/logout', {}, 'POST', { cookie }), env);
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get('set-cookie') || '', /Max-Age=0/u);
});

test('sesi administrator terikat pada password dan signing secret privat', async () => {
  const { env } = await makeGoogleEnv();
  const cookie = await loginAsAdmin(env);
  env.SESSION_SIGNING_SECRET = 'changed-signing-secret';
  const response = await worker.fetch(request('/api/admin/session', undefined, 'GET', { cookie }), env);
  assert.equal(response.status, 401);
});

test('Worker meneruskan rute Pengaturan ke aset tanpa menulis ulang index.html', async () => {
  let requestedPath = '';
  const response = await worker.fetch(new Request('https://public.example/pengaturan/'), {
    ASSETS: { fetch: async request => {
      requestedPath = new URL(request.url).pathname;
      return new Response('halaman pengaturan', { status: 200 });
    } }
  });
  assert.equal(response.status, 200);
  assert.equal(requestedPath, '/pengaturan/');
  assert.equal(await response.text(), 'halaman pengaturan');
});


test('dashboard administrator menolak akses tanpa sesi aktif', async () => {
  const { env } = await makeGoogleEnv();
  const response = await worker.fetch(request('/api/admin/dashboard', undefined, 'GET'), env);
  assert.equal(response.status, 401);
});

test('dashboard administrator memuat status sistem, template, dan aturan SKPD setelah login', async () => {
  const { env } = await makeGoogleEnv();
  const cookie = await loginAsAdmin(env);
  const response = await worker.fetch(request('/api/admin/dashboard', undefined, 'GET', { cookie }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.version, '2.8.0');
  assert.equal(result.system.googleSheetsConfigured, true);
  assert.equal(result.system.readEnabled, true);
  assert.equal(result.system.titleWriteEnabled, false);
  assert.equal(result.template.available, true);
  assert.equal(result.template.valid, true);
  assert.equal(result.template.replacementFormat.font, 'Arial');
  assert.equal(result.template.replacementFormat.fontSizePt, 12);
  assert.equal(result.system.templateStorageConfigured, false);
  assert.equal(result.mappings.special.length, 3);
  assert.equal(result.mappings.general.length, 2);
});

test('validasi file template RTF memerlukan sesi administrator dan tidak menyimpan file', async () => {
  const { env } = await makeGoogleEnv();
  const denied = await worker.fetch(request('/api/admin/template/validate', { filename: 'uji.rtf', content: template }), env);
  assert.equal(denied.status, 401);
  const cookie = await loginAsAdmin(env);
  const response = await worker.fetch(request('/api/admin/template/validate', { filename: 'uji.rtf', content: template }, 'POST', { cookie }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.validation.valid, true);
  assert.equal(result.saved, false);
  assert.equal(result.replacementFormat.font, 'Arial');
  assert.equal(result.replacementFormat.fontSizePt, 12);
  assert.equal(result.validation.counts['#TENTANG'] > 0, true);
});

test('validasi template menandai RTF yang tidak memiliki placeholder wajib', async () => {
  const { env } = await makeGoogleEnv();
  const cookie = await loginAsAdmin(env);
  const response = await worker.fetch(request('/api/admin/template/validate', {
    filename: 'tidak-lengkap.rtf',
    content: '{\\rtf1\nDokumen tanpa placeholder wajib}'
  }, 'POST', { cookie }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.validation.valid, false);
  assert.ok(result.validation.missingPlaceholders.includes('#TENTANG'));
});

test('uji pemetaan SKPD hanya dapat digunakan administrator', async () => {
  const { env } = await makeGoogleEnv();
  const denied = await worker.fetch(request('/api/admin/skpd/preview', { skpd: 'Kecamatan Barabai' }), env);
  assert.equal(denied.status, 401);
  const cookie = await loginAsAdmin(env);
  const response = await worker.fetch(request('/api/admin/skpd/preview', { skpd: 'Kecamatan Barabai' }, 'POST', { cookie }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.value, 'Camat Barabai');
  assert.equal(result.needsManual, false);
});


test('riwayat template hanya dapat dibaca oleh administrator', async () => {
  const { env } = await makeGoogleEnv({ withKV: true });
  const denied = await worker.fetch(request('/api/admin/template/history', undefined, 'GET'), env);
  assert.equal(denied.status, 401);
  const cookie = await loginAsAdmin(env);
  const response = await worker.fetch(request('/api/admin/template/history', undefined, 'GET', { cookie }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.storageConfigured, true);
  assert.equal(result.versions.length, 1);
  assert.equal(result.versions[0].id, 'builtin-static');
  assert.equal(result.versions[0].isActive, true);
});

test('upload kandidat RTF menyimpan salinan awal dan tidak langsung mengubah template aktif', async () => {
  const { env } = await makeGoogleEnv({ withKV: true });
  const cookie = await loginAsAdmin(env);
  const candidate = template.replace('NOTA DINAS', 'NOTA DINAS TEMPLATE KANDIDAT');
  const response = await worker.fetch(new Request('https://public.example/api/admin/template/upload', {
    method: 'POST',
    headers: {
      origin: 'https://public.example',
      cookie,
      'content-type': 'application/rtf',
      'x-template-filename': encodeURIComponent('Template Baru.rtf')
    },
    body: candidate
  }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.success, true);
  assert.equal(result.activated, false);
  const historyResponse = await worker.fetch(request('/api/admin/template/history', undefined, 'GET', { cookie }), env);
  const history = await historyResponse.json();
  assert.equal(history.versions.length, 2);
  assert.equal(history.versions[0].status, 'Kandidat · belum aktif');
  assert.equal(history.versions[1].isActive, true);
  const active = await worker.fetch(request('/api/admin/template/backup', undefined, 'GET', { cookie }), env);
  assert.equal(await active.text(), template);
});

test('upload template menolak file tidak valid tanpa menulis ke KV', async () => {
  const { env } = await makeGoogleEnv({ withKV: true });
  const cookie = await loginAsAdmin(env);
  const response = await worker.fetch(new Request('https://public.example/api/admin/template/upload', {
    method: 'POST',
    headers: { origin: 'https://public.example', cookie, 'content-type': 'application/rtf', 'x-template-filename': 'bad.rtf' },
    body: '{\\rtf1 dokumen tidak memiliki placeholder}'
  }), env);
  assert.equal(response.status, 422);
  assert.equal(env.TEMPLATES_KV.values.size, 0);
});

test('aktivasi kandidat RTF mengganti template pencetakan tanpa mengubah kop atau data Spreadsheet', async () => {
  const { env, calls } = await makeGoogleEnv({ withKV: true });
  const cookie = await loginAsAdmin(env);
  const candidate = template.replace('NOTA DINAS', 'NOTA DINAS TEMPLATE AKTIF');
  const upload = await worker.fetch(new Request('https://public.example/api/admin/template/upload', {
    method: 'POST',
    headers: { origin: 'https://public.example', cookie, 'content-type': 'application/rtf', 'x-template-filename': 'template-aktif.rtf' },
    body: candidate
  }), env);
  const uploaded = await upload.json();
  const activation = await worker.fetch(request('/api/admin/template/activate', { id: uploaded.version.id }, 'POST', { cookie }), env);
  const activated = await activation.json();
  assert.equal(activation.status, 200);
  assert.equal(activated.changed, true);
  const backup = await worker.fetch(request('/api/admin/template/backup', undefined, 'GET', { cookie }), env);
  assert.equal(await backup.text(), candidate);

  const lookupResponse = await worker.fetch(request('/api/register/lookup', { register: '245' }), env);
  const lookup = await lookupResponse.json();
  const document = await worker.fetch(request('/api/document/rtf', {
    snapshotToken: lookup.snapshotToken,
    title: 'Judul Uji Template Aktif',
    tujuan_pimpinan: 'Kepala Dinas Pendidikan',
    tanggal_bag_hukum: '15 Desember 2026',
    nomor_surat_bag_hukum: '180/123/ND/KUM/2026'
  }), env);
  assert.equal(document.status, 200);
  const rendered = await document.text();
  assert.match(rendered, /NOTA DINAS TEMPLATE AKTIF/u);
  assert.match(rendered, /Keputusan Bupati Kabupaten Hulu Sungai Tengah/u);
  assert.equal(calls.filter(call => call.method === 'PUT').length, 0);
});

test('pemulihan versi template mengembalikan template sebelumnya', async () => {
  const { env } = await makeGoogleEnv({ withKV: true });
  const cookie = await loginAsAdmin(env);
  const candidate = template.replace('NOTA DINAS', 'NOTA DINAS TEMPLATE KEDUA');
  const upload = await worker.fetch(new Request('https://public.example/api/admin/template/upload', {
    method: 'POST',
    headers: { origin: 'https://public.example', cookie, 'content-type': 'application/rtf', 'x-template-filename': 'template-kedua.rtf' },
    body: candidate
  }), env);
  const uploaded = await upload.json();
  await worker.fetch(request('/api/admin/template/activate', { id: uploaded.version.id }, 'POST', { cookie }), env);
  const historyResponse = await worker.fetch(request('/api/admin/template/history', undefined, 'GET', { cookie }), env);
  const history = await historyResponse.json();
  const previous = history.versions.find(item => item.id !== uploaded.version.id);
  const restore = await worker.fetch(request('/api/admin/template/restore', { id: previous.id }, 'POST', { cookie }), env);
  assert.equal(restore.status, 200);
  const backup = await worker.fetch(request('/api/admin/template/backup', undefined, 'GET', { cookie }), env);
  assert.equal(await backup.text(), template);
});

test('upload kandidat ditolak apabila binding KV belum dikonfigurasi', async () => {
  const { env } = await makeGoogleEnv();
  const cookie = await loginAsAdmin(env);
  const response = await worker.fetch(new Request('https://public.example/api/admin/template/upload', {
    method: 'POST',
    headers: { origin: 'https://public.example', cookie, 'content-type': 'application/rtf' },
    body: template
  }), env);
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /Workers KV belum terhubung/u);
});

test('pemetaan jenis PHD sesuai redaksi yang disepakati', () => {
  assert.equal(__test.toDocumentText('SURAT KEPUTUSAN BUPATI'), 'Keputusan Bupati Kabupaten Hulu Sungai Tengah');
  assert.equal(__test.toDocumentText('SK Sekretaris Daerah'), 'Keputusan Sekretaris Daerah Kab. HST');
  assert.throws(() => __test.toDocumentText('Peraturan Bupati'), /Jenis PHD tidak dikenali/);
});

test('template RTF terbaru memiliki seluruh placeholder wajib dan struktur seimbang', () => {
  const result = __test.inspectRtf(template);
  assert.equal(result.valid, true, result.errors.join(' '));
  assert.equal(result.counts['#JENIS_PHD'], 5);
  assert.equal(result.counts['#JENIS_PHD_PERIHAL'], 1);
  assert.equal(result.counts['#TUJUAN_PIMPINAN'], 2);
});

test('mesin RTF mengganti seluruh placeholder dan mempertahankan struktur', () => {
  const rendered = __test.renderRtf(template, {
    jenis_phd: 'SURAT KEPUTUSAN BUPATI',
    tujuan_pimpinan: 'Kepala Dinas Pendidikan',
    tentang: 'Pengujian {RTF} dan tanda \\ khusus',
    tanggal_bag_hukum: '15 Desember 2026',
    nomor_surat_bag_hukum: '180/123/ND/KUM/2026',
    tanggal_surat_masuk: '14 Desember 2026',
    nomor_surat_masuk: '420/123/Disdik/2026'
  });
  assert.equal(__test.hasBalancedRtfGroups(rendered), true);
  const expectedFormattedValues = Object.values(__test.inspectRtf(template).counts).reduce((sum, count) => sum + count, 0);
  assert.equal((rendered.match(/\{\\f1\\fs24 /gu) || []).length, expectedFormattedValues);
  assert.match(rendered, /\{\\f1\\fs24 Kepala Dinas Pendidikan\}/u);
  assert.match(rendered, /\{\\f1\\fs24 Keputusan Bupati Kabupaten Hulu Sungai Tengah\}/u);
  assert.equal(/#(?:TUJUAN_PIMPINAN|JENIS_PHD(?:_PERIHAL)?|TENTANG|Tanggal_Bag_Hukum|No_Surat_Bag_Hukum|Tanggal_Surat_Masuk|No_Surat_Masuk)/u.test(rendered), false);
  assert.match(rendered, /Keputusan Bupati Kabupaten Hulu Sungai Tengah/u);
  assert.ok(rendered.includes('Pengujian \\{RTF\\}'));
});

test('#TENTANG menghasilkan Title Case', () => {
  const rendered = __test.renderRtf(template, {
    jenis_phd: 'SURAT KEPUTUSAN BUPATI',
    tujuan_pimpinan: 'Kepala Dinas Pendidikan',
    tentang: 'PENETAPAN TIM PENGELOLA KEGIATAN PENDIDIKAN',
    tanggal_bag_hukum: '15 Desember 2026',
    nomor_surat_bag_hukum: '180/123/ND/KUM/2026',
    tanggal_surat_masuk: '14 Desember 2026',
    nomor_surat_masuk: '420/123/Disdik/2026'
  });
  assert.ok(rendered.includes('{\\f1\\fs24 Penetapan Tim Pengelola Kegiatan Pendidikan}'));
  assert.equal(rendered.includes('PENETAPAN TIM PENGELOLA KEGIATAN PENDIDIKAN'), false);
});

test('#TUJUAN_PIMPINAN hanya mengubah Dinas, Badan, dan Bagian ke Title Case pada RTF dan menjaga kata dan serta lainnya tetap', () => {
  for (const [input, expected] of [
    ['KEPALA DINAS PENDIDIKAN DAN KEBUDAYAAN', 'Kepala Dinas Pendidikan dan Kebudayaan'],
    ['dinas kesehatan', 'Dinas Kesehatan'],
    ['KEPALA BADAN PENGELOLA KEUANGAN DAN ASET DAERAH', 'Kepala Badan Pengelola Keuangan dan Aset Daerah'],
    ['KEPALA BAGIAN HUKUM SETDA KAB. HST', 'Kepala Bagian Hukum Setda Kab. HST'],
    ['KEPALA BAGIAN PENGADAAN BARANG DAN JASA SETDA KAB. HST', 'Kepala Bagian Pengadaan Barang dan Jasa Setda Kab. HST'],
    ['CAMAT BARABAI', 'CAMAT BARABAI'],
    ['sekretaris dprd kab. hst', 'sekretaris dprd kab. hst'],
    ['Direktur RSUD H. Damanhuri Barabai', 'Direktur RSUD H. Damanhuri Barabai'],
    ['Kepala Satpol PP', 'Kepala Satpol PP']
  ]) {
    const rendered = __test.renderRtf(template, {
      jenis_phd: 'SURAT KEPUTUSAN BUPATI',
      tujuan_pimpinan: input,
      tentang: 'Penetapan Tim',
      tanggal_bag_hukum: '15 Desember 2026',
      nomor_surat_bag_hukum: '180/123/ND/KUM/2026',
      tanggal_surat_masuk: '14 Desember 2026',
      nomor_surat_masuk: '420/123/Disdik/2026'
    });
    assert.equal(rendered.match(new RegExp(`\\{\\\\f1\\\\fs24 ${expected.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\}`, 'g'))?.length, 2);
  }
});

test('pemetaan jabatan SKPD sesuai aturan khusus dan umum', () => {
  assert.equal(__test.mapLeader('Sekretariat DPRD Kab. HST').value, 'Sekretaris DPRD Kab. HST');
  assert.equal(__test.mapLeader('Inspektorat Daerah Kab. HST').value, 'Inspektur Kab. HST');
  assert.equal(__test.mapLeader('Inspektorat Daerah Kab HST').value, 'Inspektur Kab. HST');
  assert.equal(__test.mapLeader('RSUD H. Damanhuri Barabai').value, 'Direktur RSUD H. Damanhuri Barabai');
  assert.equal(__test.mapLeader('Kecamatan Barabai').value, 'Camat Barabai');
  assert.equal(__test.mapLeader('Kecamatan BARABAI').value, 'Camat BARABAI');
  assert.equal(__test.mapLeader('Dinas Pendidikan').value, 'Kepala Dinas Pendidikan');
  assert.equal(__test.mapLeader('BAGIAN PEMERINTAHAN').value, 'Kepala BAGIAN PEMERINTAHAN');
  assert.equal(__test.mapLeader('BADAN PENGELOLA KEUANGAN DAN ASET DAERAH').value, 'Kepala BADAN PENGELOLA KEUANGAN DAN ASET DAERAH');
});

test('aturan khusus Referensi SKPD tetap dipertahankan persis pada hasil cetak RTF', async () => {
  const { env } = await makeGoogleEnv();
  const skpdStore = new Map();
  env.TITLE_REQUESTS = {
    idFromName: name => name,
    get(id) {
      return {
        async fetch(req) {
          const url = new URL(req.url);
          if (url.pathname === '/references') {
            const body = await req.json();
            if (body.action === 'save') {
              skpdStore.set('rows', [{ skpd: body.skpd, jabatan: body.jabatan }]);
              return new Response(JSON.stringify({ success: true, editable: true, revision: 1, rows: skpdStore.get('rows') }), { headers: { 'content-type': 'application/json' } });
            }
            return new Response(JSON.stringify({ success: true, editable: true, revision: skpdStore.has('rows') ? 1 : 0, rows: skpdStore.get('rows') || [] }), { headers: { 'content-type': 'application/json' } });
          }
          return new Response(JSON.stringify({ success: false }), { status: 404 });
        }
      };
    }
  };
  const cookie = await loginAsAdmin(env);
  await worker.fetch(request('/api/admin/skpd/save', { action: 'save', revision: 0, skpd: 'Dinas Pekerjaan Umum dan Penataan Ruang', jabatan: 'Kepala Dinas PUPR Kab. HST' }, 'POST', { cookie }), env);
  const lookup = await (await worker.fetch(request('/api/register/lookup', { register: '245' }), env)).json();
  const rtfResponse = await worker.fetch(request('/api/document/rtf', {
    snapshotToken: lookup.snapshotToken,
    title: 'Penetapan Tim',
    tujuan_pimpinan: 'Kepala Dinas PUPR Kab. HST',
    tanggal_bag_hukum: '17 Desember 2026',
    nomor_surat_bag_hukum: '180/1/ND/KUM/2026'
  }), env);
  assert.equal(rtfResponse.status, 200);
  const rendered = await rtfResponse.text();
  assert.equal(rendered.match(/\{\\f1\\fs24 Kepala Dinas PUPR Kab\. HST\}/g)?.length, 2);
});

test('ping memeriksa akses Google Sheets dan keberadaan tab tanpa menulis data', async () => {
  const { env, calls } = await makeGoogleEnv();
  const response = await worker.fetch(request('/api/ping', {}), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.success, true);
  assert.match(result.message, /A:G pada PERMOHONAN KOREKSI/u);
  assert.match(result.message, /BOOKING TANGGAL juga terdeteksi/u);
  const headerReads = calls.filter(call => call.method === 'GET').map(call => decodeURIComponent(new URL(call.url).pathname));
  assert.ok(headerReads.some(path => path.includes("'PERMOHONAN KOREKSI'!A1:G1")));
  assert.equal(headerReads.some(path => path.includes("'PERMOHONAN KOREKSI'!A1:O1")), false);
  assert.equal(calls.filter(call => call.method === 'PUT').length, 0);
});

test('lookup mengambil register langsung dari Google Sheets dan tidak mengirim field privat ke browser', async () => {
  const { env, calls } = await makeGoogleEnv();
  const response = await worker.fetch(request('/api/register/lookup', { register: '245' }), env);
  const result = await response.json();
  assert.equal(response.status, 200);
  assert.equal(result.record.register, '245');
  assert.equal(JSON.stringify(result).includes('token-qr-private'), false);
  assert.equal(result.record.asal_dinas, 'Dinas Pendidikan');
  assert.equal(result.record.jenis_phd_document, 'Keputusan Bupati Kabupaten Hulu Sungai Tengah');
  assert.ok(result.snapshotToken);
  assert.equal(JSON.stringify(result).includes('token-qr-private'), false);
  assert.equal(JSON.stringify(result).includes('kontak_peneliti'), false);
  const readRanges = calls.filter(call => call.method === 'GET').map(call => decodeURIComponent(new URL(call.url).pathname));
  assert.ok(readRanges.some(path => path.includes("'PERMOHONAN KOREKSI'!A2:G")));
  assert.equal(readRanges.some(path => path.includes("'PERMOHONAN KOREKSI'!A2:O")), false);
});


function makeQueueStore() {
  const data = new Map();
  const storage = {
    async get(key) { return structuredClone(data.get(key)); },
    async put(key, value) { for (const [k,v] of typeof key === 'string' ? [[key,value]] : Object.entries(key)) data.set(k, structuredClone(v)); },
    async delete(key) { data.delete(key); },
    async list(options) { let keys = [...data.keys()].filter(k=>k.startsWith(options.prefix)).sort(); if(options.reverse) keys.reverse(); return new Map(keys.slice(0,options.limit).map(k=>[k, structuredClone(data.get(k))])); },
    async transaction(fn) { return fn(storage); }
  };
  return storage;
}
async function queueEnv({ enabled = true, done = true, booking = true } = {}) {
  const { env, calls } = await makeGoogleEnv({ allowTitleWrite: enabled });
  const data = {
    'PERMOHONAN KOREKSI': [header, row.slice(0,7)],
    'SK SELESAI': [['NOMOR REGISTER','NOMOR PRODUK HUKUM','TANGGAL PENETAPAN','JUDUL PRODUK HUKUM','SUDAH DITANDATANGANI'], ...(done ? [['245','188.4/123','16/12/2026',row[6],'YA']] : [])],
    'BOOKING TANGGAL': [['KODE BOOKING','TANGGAL PERMINTAAN','JENIS PHD','ASAL DINAS','JUDUL PRODUK HUKUM','TANGGAL BOOKING','NOMOR REGISTER','STATUS BOOKING','CATATAN','NOMOR PRODUK HUKUM'], ...(booking ? [['B1','15/12/2026',row[5],row[2],row[6],'16/12/2026','245','TERPAKAI','','188.4/123']] : [])],
    'RIWAYAT PERUBAHAN JUDUL SK': [['WAKTU PERUBAHAN','NOMOR REGISTER','JENIS PHD','NOMOR PRODUK HUKUM','JUDUL LAMA PADA REGISTER','JUDUL LAMA PADA SK SELESAI','JUDUL BARU','JUMLAH BOOKING DIPERBARUI','PETUGAS','ALASAN PERUBAHAN']]
  };
  const names = Object.keys(data), original = env.OUTBOUND_FETCH;
  const writes = [];
  env.OUTBOUND_FETCH = async (url, init={}) => {
    const path = decodeURIComponent(new URL(url).pathname), method=init.method || 'GET';
    if (path.endsWith(':batchUpdate') && method === 'POST') {
      const requests=JSON.parse(init.body).requests; writes.push(requests);
      for (const req of requests) {
        if(req.updateCells) { const {start,rows} = req.updateCells; data[names[start.sheetId]][start.rowIndex][start.columnIndex] = rows[0].values[0].userEnteredValue.stringValue; }
        if(req.appendCells) { data[names[req.appendCells.sheetId]].push(req.appendCells.rows[0].values.map(v=>v.userEnteredValue.stringValue ?? v.userEnteredValue.numberValue)); }
      }
      return Response.json({replies:requests.map(()=>({}))});
    }
    if (path.endsWith('/spreadsheets/'+spreadsheetId)) return Response.json({sheets:names.map((title,sheetId)=>({properties:{title,sheetId}}))});
    for(const name of names) if(path.includes("/values/'"+name+"'!")) {
      const range=path.split('!').pop(); const values=range.startsWith('A2') ? data[name].slice(1) : range.endsWith('1') ? data[name].slice(0,1) : data[name];
      return Response.json({values});
    }
    return original(url,init);
  };
  const queue = new TitleRequestQueue({storage:makeQueueStore()},env);
  env.TITLE_REQUESTS={idFromName:()=>1,get:()=>queue};
  env.TITLE_REQUEST_LIMITER={limit:async()=>({success:true})};
  return {env, data, writes, calls};
}
async function submitTitle(env, title='Judul baru yang diajukan') {
  const lookup=await (await worker.fetch(request('/api/register/lookup',{register:'245'}),env)).json();
  return worker.fetch(request('/api/register/title-request',{register:'245',title,reason:'Koreksi penulisan',snapshotToken:lookup.snapshotToken}),env);
}
async function decide(env,id,decision,cookie) {
  return worker.fetch(request('/api/admin/title-requests/decide',{id,decision},'POST',cookie ? {cookie} : {}),env);
}
test('pengajuan publik tidak menulis Spreadsheet dan direct write ditutup',async()=>{
  const {env,writes}=await queueEnv();
  const response=await submitTitle(env); assert.equal(response.status,200);
  const entry=await response.json(); assert.ok(entry.id); assert.equal(writes.length,0);
  assert.equal((await decide(env,entry.id,'approve')).status,401);
  const cookie=await loginAsAdmin(env);
  assert.equal((await worker.fetch(request('/api/register/title',{},'POST',{cookie}),env)).status,403);
  assert.equal((await submitTitle(env)).status,400);
  assert.equal(writes.length,0);
});
test('administrator menyetujui satu batch judul register, SK SELESAI, booking, dan audit',async()=>{
  const {env,data,writes}=await queueEnv();
  const entry=await (await submitTitle(env)).json(); assert.ok(entry.id);
  const cookie=await loginAsAdmin(env);
  const res=await decide(env,entry.id,'approve',cookie); const result=await res.json(); assert.equal(res.status,200,result.message);
  assert.equal(writes.length,1);
  assert.deepEqual(writes[0].slice(0,3).map(r=>r.updateCells.start.columnIndex),[6,3,4]);
  assert.equal(data['PERMOHONAN KOREKSI'][1][6],'Judul baru yang diajukan');
  assert.equal(data['SK SELESAI'][1][3],'Judul baru yang diajukan');
  assert.equal(data['BOOKING TANGGAL'][1][4],'Judul baru yang diajukan');
  assert.equal(data['RIWAYAT PERUBAHAN JUDUL SK'][1][6],'Judul baru yang diajukan');
  assert.equal((await decide(env,entry.id,'approve',cookie)).status,400);
  assert.equal(writes.length,1);
});
test('tanpa SK selesai dan booking hanya register dan audit ditulis',async()=>{
  const {env,writes}=await queueEnv({done:false,booking:false});
  const entry=await (await submitTitle(env)).json();
  const cookie=await loginAsAdmin(env);
  const res=await decide(env,entry.id,'approve',cookie);assert.equal(res.status,200);
  assert.equal(writes[0].length,2);
});
test('penolakan tidak menulis Spreadsheet',async()=>{
  const {env,writes}=await queueEnv();
  const entry=await (await submitTitle(env)).json();
  const cookie=await loginAsAdmin(env);
  assert.equal((await decide(env,entry.id,'reject',cookie)).status,200);
  assert.equal(writes.length,0);
});
test('judul yang berubah setelah pengajuan membatalkan batch',async()=>{
  const {env,data,writes}=await queueEnv();
  const entry=await (await submitTitle(env)).json();
  data['SK SELESAI'][1][3]='Judul berubah';
  const cookie=await loginAsAdmin(env);
  assert.equal((await decide(env,entry.id,'approve',cookie)).status,409);
  assert.equal(writes.length,0);
});
test('ALLOW_TITLE_WRITE false tetap menerima pengajuan tetapi menolak persetujuan',async()=>{
  const {env,writes}=await queueEnv({enabled:false});
  const entry=await (await submitTitle(env)).json();assert.ok(entry.id);
  const cookie=await loginAsAdmin(env);
  const res=await decide(env,entry.id,'approve',cookie);assert.equal(res.status,400);
  assert.match((await res.json()).message,/dikunci/);
  assert.equal(writes.length,0);
});

test('pembuatan RTF tetap publik dan menerima judul sementara tanpa menyimpan ke Spreadsheet', async () => {
  const { env, calls } = await makeGoogleEnv();
  const lookupResponse = await worker.fetch(request('/api/register/lookup', { register: '245' }), env);
  const lookup = await lookupResponse.json();
  const temporaryTitle = 'Judul Sementara untuk Dicetak';
  const response = await worker.fetch(request('/api/document/rtf', {
    snapshotToken: lookup.snapshotToken,
    title: temporaryTitle,
    tujuan_pimpinan: 'Kepala Dinas Pendidikan',
    tanggal_bag_hukum: '15 Desember 2026',
    nomor_surat_bag_hukum: '180/123/ND/KUM/2026'
  }), env);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /application\/rtf/u);
  const rendered = await response.text();
  assert.match(rendered, /Keputusan Bupati Kabupaten Hulu Sungai Tengah/u);
  assert.ok(rendered.includes('Judul Sementara Untuk Dicetak'));
  assert.equal(__test.hasBalancedRtfGroups(rendered), true);
  assert.equal(calls.filter(call => call.method === 'PUT').length, 0);
});


test('Perihal Bupati dan Sekda sesuai redaksi, termasuk template KV lama', () => {
  const legacy = template.replace('#JENIS_PHD_PERIHAL', '#JENIS_PHD');
  assert.equal(__test.inspectRtf(legacy).valid, true);
  const common = {
    tujuan_pimpinan: 'Kepala Dinas Pendidikan',
    tentang: 'PENETAPAN PEJABAT PELAKSANA TEKNIS KEGIATAN (PPTK) DAN APBD',
    tanggal_bag_hukum: '17 Desember 2026',
    nomor_surat_bag_hukum: 'UJI-RTF/001',
    tanggal_surat_masuk: '5 Januari 2026',
    nomor_surat_masuk: '050/01-ND/RENKEU/2026'
  };
  for (const source of [template, legacy]) {
    const bupati = __test.renderRtf(source, {...common, jenis_phd: 'SURAT KEPUTUSAN BUPATI'});
    assert.equal(bupati.match(/Keputusan Bupati Hulu Sungai Tengah/g)?.length, 1);
    assert.equal(bupati.match(/Keputusan Bupati Kabupaten Hulu Sungai Tengah/g)?.length, 5);
    assert.ok(bupati.includes('(PPTK) Dan APBD'));
    assert.equal(bupati.includes('Pptk'), false);
    const sekda = __test.renderRtf(source, {...common, jenis_phd: 'SURAT KEPUTUSAN SEKRETARIS DAERAH'});
    assert.equal(sekda.match(/Keputusan Sekretaris Daerah Kab\. HST/g)?.length, 6);
    assert.equal(/#JENIS_PHD/u.test(sekda), false);
  }
});

test('placeholder Perihal tidak dihitung sebagai placeholder isi dan unknown tetap ditolak', () => {
  const invalid = template.replaceAll(/#JENIS_PHD(?!_PERIHAL)/g, '#JENIS_PHD_PERIHAL');
  assert.equal(__test.inspectRtf(invalid).valid, false);
  assert.ok(__test.inspectRtf(invalid).missingPlaceholders.includes('#JENIS_PHD'));
  assert.ok(__test.inspectRtf(template.replace('#JENIS_PHD_PERIHAL', '#JENIS_PHD_TYPO')).unknownPlaceholders.includes('#JENIS_PHD_TYPO'));
});

test('UI pengaturan menyimpan seluruh elemen yang dirujuk JavaScript dan panel menu', async () => {
  const html = await readFile(new URL('../public/pengaturan/index.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/assets/settings.js', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'ID DOM harus unik');
  for (const match of script.matchAll(/\$\('([^']+)'\)/g)) {
    assert.ok(ids.includes(match[1]), 'Elemen hilang: ' + match[1]);
  }
  for (const name of ['overview','titles','template','skpd','jabatan']) {
    assert.ok(html.includes('data-dashboard-tab="' + name + '"'));
    assert.ok(html.includes('data-dashboard-panel="' + name + '"'));
    assert.ok(html.includes('aria-controls="panel-' + name + '"'));
  }
  assert.ok(html.includes('class="dashboard-workspace"'));
  assert.ok(html.includes('class="system-pane"'));
  assert.ok(html.includes('class="management-pane"'));
  assert.equal(html.includes('Tahap pengembangan v2.5.0'), false);
});

test('UI cetak klasik mempertahankan ID DOM dan akses pengaturan', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  const css = await readFile(new URL('../public/assets/app.css', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'ID DOM harus unik');
  for (const match of script.matchAll(/\$\('([^']+)'\)/g)) {
    assert.ok(ids.includes(match[1]), 'Elemen hilang: ' + match[1]);
  }
  assert.ok(html.includes('href="/pengaturan/"'));
  assert.ok(css.includes('Tahoma'));
  assert.ok(css.includes('#D4D0C8'));
  assert.ok(css.includes('#F0F0F0'));
  assert.ok(!/\b(?:animation|transition)\s*:/iu.test(css));
});

test('Tautan Portal UMUM otomatis memuat tepat satu register yang valid', async () => {
  const script = await readFile(new URL('../public/assets/app.js', import.meta.url), 'utf8');
  const {runInNewContext} = await import('node:vm');
  const start = script.indexOf('function getLinkedRegister(search)');
  const end = script.indexOf('async function loadRecord()', start);
  assert.ok(start >= 0 && end > start);
  const getLinkedRegister = runInNewContext(script.slice(start, end) + ';getLinkedRegister', {URLSearchParams});
  assert.equal(getLinkedRegister('?register=442'), '442');
  for (const search of ['', '?register=0', '?register=abc', '?register=442&register=3', '?register=4%26x%3D1', '?register=' + '1'.repeat(41)]) assert.equal(getLinkedRegister(search), '');
  assert.match(script, /if \(linkedRegister\) \{\s*fields\.register\.value = linkedRegister;\s*loadRecord\(\);/);
  assert.ok(script.includes('if (fields.register.value.trim() !== register) return;'));
});

test('Penyesuaian Nota Dinas berada setelah Identifikasi dan sebelum Data Permohonan', async () => {
  const html = await readFile(new URL('../public/index.html', import.meta.url), 'utf8');
  const headings = [...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map(match => match[1]);
  assert.deepEqual(headings, ['Identifikasi Permohonan', 'Penyesuaian Nota Dinas', 'Data Permohonan', 'Tujuan Pimpinan', 'Pratinjau Informasi']);
});

function ruleFixture() {
  const storage = new Map(); storage.put = storage.set;
  const store = new TitleRequestQueue({storage},{});
  const env = {ADMIN_PASSWORD:'2468',SESSION_SIGNING_SECRET:secret,
    ADMIN_LOGIN_LIMITER:{limit:async()=>({success:true})},
    TITLE_REQUESTS:{idFromName:name=>name,get(id){
      assert.equal(id,'public-html-skpd-v1');
      return store;
    }}};
  return {env,storage};
}
const rule = {action:'save',revision:0,skpd:'Dinas Pendidikan',jabatan:'Pimpinan Uji'};
const rulePath = '/api/admin/skpd/save';
const ruleList = env => worker.fetch(request('/api/skpd-rules',null,'GET'),env).then(r=>r.json());

test('Aturan SKPD hanya bisa diubah admin dari situs yang sama',async()=>{
  const {env} = ruleFixture();
  assert.equal((await worker.fetch(request(rulePath,rule),env)).status,401);
  const cookie = await loginAsAdmin(env);
  assert.equal((await worker.fetch(request(rulePath,rule,'POST',{cookie,origin:'https://other.example'}),env)).status,403);
  assert.equal((await worker.fetch(request(rulePath,null,'GET',{cookie}),env)).status,405);
  assert.deepEqual((await ruleList(env)).rows,[]);
});

test('Pemetaan SKPD disimpan, diuji, diperbarui tanpa duplikasi dan dipulihkan',async()=>{
  const {env} = ruleFixture();
  const cookie = await loginAsAdmin(env);
  const send = body=>worker.fetch(request(rulePath,body,'POST',{cookie}),env);
  const preview = ()=>worker.fetch(request('/api/admin/skpd/preview',{skpd:rule.skpd},'POST',{cookie}),env).then(r=>r.json());
  assert.equal((await send(rule)).status,200);
  assert.equal((await preview()).value,rule.jabatan);
  await send({...rule,skpd:' dinas   pendidikan ',jabatan:'Baru',revision:1});
  assert.equal((await preview()).value,'Baru');
  assert.equal((await ruleList(env)).rows.length,1);
  assert.equal((await send({...rule,revision:2,action:'remove'})).status,200);
  assert.equal((await preview()).value,'Kepala Dinas Pendidikan');
  assert.equal((await ruleList(env)).rows.length,0);
});

test('Dua penulis pada revisi yang sama tidak saling menimpa',async()=>{
  const {env} = ruleFixture();
  const cookie = await loginAsAdmin(env);
  const results = await Promise.all([rule,{...rule,jabatan:'Lain'}].map(body=>worker.fetch(request(rulePath,body,'POST',{cookie}),env)));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  assert.equal((await ruleList(env)).revision,1);
});

test('Nama kosong, nilai nonteks, terlalu panjang dan markup ditolak',async()=>{
  const {env} = ruleFixture();
  const cookie = await loginAsAdmin(env);
  for (const jabatan of ['  ',false,'a'.repeat(201),'<tag>']) {
    assert.equal((await worker.fetch(request(rulePath,{...rule,jabatan},'POST',{cookie}),env)).status,422);
  }
});

test('Tanpa penyimpanan, aturan bawaan tetap tersedia dalam mode baca',async()=>{
  const {env} = ruleFixture();
  delete env.TITLE_REQUESTS;
  const cookie = await loginAsAdmin(env);
  assert.equal((await ruleList(env)).editable,false);
  assert.equal((await worker.fetch(request(rulePath,rule,'POST',{cookie}),env)).status,503);
});

test('POST publik menolak header Origin: null atau tidak valid dengan 403 tanpa crash 500', async () => {
  const { env } = await makeGoogleEnv();
  for (const origin of ['null', 'not-a-valid-url']) {
    const res = await worker.fetch(new Request('https://public.example/api/ping', {
      method: 'POST',
      headers: { origin, 'content-type': 'application/json' },
      body: '{}'
    }), env);
    assert.equal(res.status, 403);
    const data = await res.json();
    assert.equal(data.success, false);
  }
});

test('renderRtf tetap berjalan saat isi judul atau nomor surat mengandung tanda # diikuti huruf', () => {
  const rendered = __test.renderRtf(template, {
    jenis_phd: 'SURAT KEPUTUSAN BUPATI',
    tujuan_pimpinan: 'Kepala Dinas Pendidikan',
    tentang: 'PERUBAHAN #A1 DAN REVISI #Bagian',
    tanggal_bag_hukum: '17 Desember 2026',
    nomor_surat_bag_hukum: '180/#ND-01/KUM/2026',
    tanggal_surat_masuk: '5 Januari 2026',
    nomor_surat_masuk: '050/#Rev2/DIK/2026'
  });
  assert.ok(rendered.includes('#A1'));
  assert.ok(rendered.includes('#Bagian'));
  assert.ok(rendered.includes('#ND-01'));
  assert.ok(rendered.includes('#Rev2'));
  assert.equal(__test.hasBalancedRtfGroups(rendered), true);
});
