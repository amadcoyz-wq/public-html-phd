const REQUIRED_PLACEHOLDERS = [
  '#TUJUAN_PIMPINAN', '#JENIS_PHD', '#TENTANG', '#Tanggal_Bag_Hukum',
  '#No_Surat_Bag_Hukum', '#Tanggal_Surat_Masuk', '#No_Surat_Masuk'
];
const MAX_TEMPLATE_BYTES = 10_000_000;
const MAX_FIELD_LENGTH = 10_000;
const TOKEN_TTL_SECONDS = 20 * 60;
const MONTHS = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const EXPECTED_PERMOHONAN_HEADER = [
  'NOMOR REGISTER', 'TANGGAL INPUT', 'ASAL DINAS', 'TANGGAL SURAT',
  'NOMOR SURAT', 'JENIS PHD', 'JUDUL PRODUK HUKUM'
];
const REQUIRED_SPREADSHEET_TABS = ['PERMOHONAN KOREKSI', 'SK SELESAI', 'BOOKING TANGGAL'];
let googleAccessTokenCache = new Map();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin'
    }
  });
}

function cleanString(value) {
  return String(value ?? '').trim();
}

function normalize(value) {
  return cleanString(value).replace(/\s+/gu, ' ').toLocaleLowerCase('id-ID');
}

function toTitleCase(value) {
  const text = cleanString(value).replace(/\\s+/gu, ' ').toLocaleLowerCase('id-ID');
  const titled = text.replace(/(^|[\\s([{/-])([\\p{L}\\p{N}])/gu, (_, separator, character) => `${separator}${character.toLocaleUpperCase('id-ID')}`);
  // Preserve common Indonesian government abbreviations used in legal-product titles.
  return titled.replace(/\\b(APBD|APBN|ASN|BLUD|BUMD|BUMN|DPRD|KORPRI|NIP|NIK|NPWP|OPD|PHD|PNS|PPPK|POLRI|RSUD|SKPD|SOP|SPJ|SPM|TNI|TPP|UUD)\\b/giu, match => match.toLocaleUpperCase('id-ID'));
}

function toDocumentText(jenis) {
  const value = normalize(jenis);
  if (/^(?:surat\s+)?(?:keputusan|sk)\s+(?:sekretaris\s+daerah|sekda)$/u.test(value)) {
    return 'Keputusan Sekretaris Daerah Kab. HST';
  }
  if (/^(?:surat\s+)?(?:keputusan|sk)\s+bupati$/u.test(value)) {
    // Exact wording requested for the Bupati decree.
    return 'Keputusan Bupati Kabupaten Hulu Sungai Tengah';
  }
  throw new Error('Jenis PHD tidak dikenali. Nilai yang didukung: Surat Keputusan Bupati atau Surat Keputusan Sekretaris Daerah.');
}

function parseDateToIso(value) {
  const text = cleanString(value);
  if (!text) return '';
  let m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return validIso(Number(m[1]), Number(m[2]), Number(m[3]));
  m = text.match(/^(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})$/);
  if (m) return validIso(Number(m[3]), Number(m[2]), Number(m[1]));
  m = text.match(/^(\d{1,2})\s+([\p{L}]+)\s+(\d{4})$/u);
  if (m) {
    const month = MONTHS.findIndex(x => x.toLocaleLowerCase('id-ID') === m[2].toLocaleLowerCase('id-ID')) + 1;
    if (month) return validIso(Number(m[3]), month, Number(m[1]));
  }
  throw new Error('Format tanggal pada kolom TANGGAL BERKAS NAIK tidak dikenali. Penyimpanan judul dibatalkan agar data lain tidak berubah.');
}

function validIso(year, month, day) {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
    throw new Error('Tanggal pada ADMIN PHD tidak valid. Penyimpanan judul dibatalkan.');
  }
  return `${String(year).padStart(4,'0')}-${String(month).padStart(2,'0')}-${String(day).padStart(2,'0')}`;
}

function toIndonesianDate(value) {
  const text = cleanString(value);
  if (!text) return '';
  try {
    const iso = parseDateToIso(text);
    if (!iso) return text;
    const [year, month, day] = iso.split('-').map(Number);
    return `${day} ${MONTHS[month - 1]} ${year}`;
  } catch {
    return text;
  }
}

function mapRow(row, rowNumber) {
  if (!Array.isArray(row) || row.length < 7) {
    throw new Error('Data register ADMIN PHD tidak memuat tujuh kolom A:G yang diperlukan.');
  }
  const register = cleanString(row[0]);
  if (!/^[1-9]\d*$/.test(register)) throw new Error('Format Nomor Register pada ADMIN PHD tidak sesuai.');
  const jenis = cleanString(row[5]);
  let jenisDocument = '';
  try { jenisDocument = toDocumentText(jenis); } catch { /* validation occurs when generating the RTF */ }

  return {
    record: {
      register,
      asal_dinas: cleanString(row[2]),
      jenis_phd: jenis,
      jenis_phd_document: jenisDocument,
      tanggal_surat_masuk: toIndonesianDate(cleanString(row[3])),
      nomor_surat_masuk: cleanString(row[4]),
      tentang: cleanString(row[6])
    },
    // Token hanya menyimpan identitas baris dan judul awal untuk pemeriksaan konflik.
    // Kolom privat peneliti, kontak, token QR, dan status tidak ikut disalin.
    snapshot: {
      rowNumber: Number(rowNumber),
      judulProdukHukum: String(row[6] ?? '')
    }
  };
}

function mapLeader(skpd) {
  const name = cleanString(skpd).replace(/\s+/gu, ' ');
  const key = normalize(name);
  const special = new Map([
    [normalize('Sekretariat DPRD Kab. HST'), ['Sekretaris DPRD Kab. HST', 'Jabatan khusus Sekretariat DPRD.']],
    [normalize('Inspektorat Daerah Kab HST'), ['Inspektur Kab. HST', 'Jabatan khusus Inspektorat Daerah.']],
    [normalize('RSUD H. Damanhuri Barabai'), ['Direktur RSUD H. Damanhuri Barabai', 'Jabatan khusus RSUD.']]
  ]);
  if (special.has(key)) {
    const [value, note] = special.get(key);
    return { value, note, needsManual: false };
  }
  const district = name.match(/^Kecamatan\s+(.+)$/iu);
  if (district) return { value: `Camat ${district[1].trim()}`, note: 'Aturan kecamatan: Camat + nama kecamatan.', needsManual: false };
  if (/^(Dinas|Badan|Bagian)\s+/iu.test(name)) {
    return { value: `Kepala ${name}`, note: 'Aturan umum: Kepala + nama instansi lengkap.', needsManual: false };
  }
  if (key === normalize('Satuan Polisi Pamong Praja dan Pemadam Kebakaran')) {
    return { value: '', note: 'Sebutan pimpinan untuk Satuan Polisi Pamong Praja belum ditetapkan. Isi secara manual.', needsManual: true };
  }
  return { value: '', note: 'Nama SKPD belum memiliki aturan otomatis. Sebutan pimpinan dapat diisi manual.', needsManual: true };
}

function hasBalancedRtfGroups(rtf) {
  let depth = 0;
  for (let i = 0; i < rtf.length; i++) {
    const ch = rtf[i];
    if (ch === '\\') {
      if (i + 1 < rtf.length && rtf[i + 1] === "'") i += Math.min(3, rtf.length - i - 1);
      else if (i + 1 < rtf.length) i++;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function inspectRtf(rtf) {
  const errors = [];
  const isRtf = /^\s*\{\\rtf\d*/u.test(rtf);
  if (!isRtf) errors.push('File tidak memiliki header RTF yang valid.');
  if (new TextEncoder().encode(rtf).length > MAX_TEMPLATE_BYTES) errors.push('Ukuran template melebihi batas 10 MB.');
  const balanced = hasBalancedRtfGroups(rtf);
  if (!balanced) errors.push('Struktur kurung kurawal RTF tidak seimbang.');
  const counts = Object.fromEntries(REQUIRED_PLACEHOLDERS.map(p => [p, rtf.split(p).length - 1]));
  const missing = Object.entries(counts).filter(([, count]) => count === 0).map(([p]) => p);
  const found = [...new Set([...rtf.matchAll(/#([A-Za-z][A-Za-z0-9_]*)/gu)].map(m => `#${m[1]}`))];
  const unknown = found.filter(p => !REQUIRED_PLACEHOLDERS.includes(p));
  if (missing.length) errors.push(`Placeholder wajib belum ditemukan: ${missing.join(', ')}.`);
  if (unknown.length) errors.push(`Ada placeholder yang belum memiliki pemetaan: ${unknown.join(', ')}.`);
  return { valid: errors.length === 0, isRtf, balancedGroups: balanced, missingPlaceholders: missing, unknownPlaceholders: unknown, counts, errors };
}

function escapeRtf(text) {
  const normalized = String(text).replace(/\r\n?/gu, '\n');
  let out = '';
  for (const point of normalized) {
    const units = [];
    const cp = point.codePointAt(0);
    if (cp <= 0xFFFF) units.push(cp);
    else {
      const n = cp - 0x10000;
      units.push(0xD800 + (n >> 10), 0xDC00 + (n & 0x3FF));
    }
    for (const unit of units) {
      if (unit === 0x5C) out += '\\\\';
      else if (unit === 0x7B) out += '\\{';
      else if (unit === 0x7D) out += '\\}';
      else if (unit === 0x0A) out += '\\line ';
      else if (unit === 0x09) out += '\\tab ';
      else if (unit >= 0x20 && unit <= 0x7E) out += String.fromCharCode(unit);
      else if (unit < 0x20) continue;
      else out += `\\u${unit > 32767 ? unit - 65536 : unit}?`;
    }
  }
  return out;
}

function renderRtf(rtf, data) {
  const inspection = inspectRtf(rtf);
  if (!inspection.valid) throw new Error(`Template RTF tidak lolos validasi: ${inspection.errors.join(' ')}`);
  const requiredData = ['jenis_phd','tujuan_pimpinan','tentang','tanggal_bag_hukum','nomor_surat_bag_hukum','tanggal_surat_masuk','nomor_surat_masuk'];
  for (const key of requiredData) {
    if (!Object.hasOwn(data, key) || cleanString(data[key]) === '') throw new Error(`Data wajib belum diisi: ${key}.`);
    if (String(data[key]).length > MAX_FIELD_LENGTH) throw new Error(`Data terlalu panjang: ${key}.`);
  }
  const replacements = {
    '#TUJUAN_PIMPINAN': String(data.tujuan_pimpinan),
    '#JENIS_PHD': toDocumentText(data.jenis_phd),
    '#TENTANG': toTitleCase(data.tentang),
    '#Tanggal_Bag_Hukum': String(data.tanggal_bag_hukum),
    '#No_Surat_Bag_Hukum': String(data.nomor_surat_bag_hukum),
    '#Tanggal_Surat_Masuk': String(data.tanggal_surat_masuk),
    '#No_Surat_Masuk': String(data.nomor_surat_masuk)
  };
  const pattern = /#(?:TUJUAN_PIMPINAN|JENIS_PHD|TENTANG|Tanggal_Bag_Hukum|No_Surat_Bag_Hukum|Tanggal_Surat_Masuk|No_Surat_Masuk)/gu;
  // Only substituted placeholder text becomes Arial 12 pt. The nested RTF group
  // inherits surrounding bold/underline formatting and restores the template style after each value.
  const rendered = rtf.replace(pattern, match => `{\\f1\\fs24 ${escapeRtf(replacements[match])}}`);
  const leftover = rendered.match(/#([A-Za-z][A-Za-z0-9_]*)/u);
  if (leftover) throw new Error(`Masih ada placeholder yang belum terganti: ${leftover[0]}`);
  if (!hasBalancedRtfGroups(rendered)) throw new Error('Hasil pemrosesan memiliki struktur RTF yang tidak seimbang.');
  return rendered;
}

function base64UrlEncode(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/gu, '');
}
function base64UrlDecode(value) {
  const padded = value.replace(/-/gu, '+').replace(/_/gu, '/') + '='.repeat((4 - value.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
async function deriveTokenKey(secret) {
  if (!secret) throw new Error('SESSION_SIGNING_SECRET belum dipasang pada Cloudflare Worker.');
  const material = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return crypto.subtle.importKey('raw', material, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function signToken(payload, secret) {
  // AES-GCM encrypts and authenticates the snapshot. Private researcher fields
  // therefore do not become readable when the browser holds the token.
  const key = await deriveTokenKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(payload))
  ));
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.length);
  return base64UrlEncode(combined);
}
async function verifyToken(token, secret) {
  if (!secret || typeof token !== 'string' || token.length > 12000) throw new Error('Sesi register tidak valid. Muat ulang Nomor Register.');
  try {
    const bytes = base64UrlDecode(token);
    if (bytes.length < 29) throw new Error('invalid token');
    const iv = bytes.slice(0, 12);
    const ciphertext = bytes.slice(12);
    const key = await deriveTokenKey(secret);
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const payload = JSON.parse(new TextDecoder().decode(plaintext));
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) throw new Error('expired');
    return payload;
  } catch {
    throw new Error('Sesi register tidak valid atau sudah kedaluwarsa. Muat ulang Nomor Register.');
  }
}

function getSpreadsheetId(env) {
  const id = cleanString(env.ADMIN_PHD_SPREADSHEET_ID);
  if (!/^[A-Za-z0-9_-]{10,}$/.test(id)) {
    throw new Error('Variable ADMIN_PHD_SPREADSHEET_ID belum diisi dengan ID Spreadsheet ADMIN PHD yang benar.');
  }
  return id;
}

function pemToBytes(pem) {
  const base64 = String(pem || '')
    .replace(/-----BEGIN PRIVATE KEY-----/gu, '')
    .replace(/-----END PRIVATE KEY-----/gu, '')
    .replace(/\\n/gu, '\n')
    .replace(/\s/gu, '');
  if (!base64) throw new Error('Secret GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY belum dipasang.');
  let binary;
  try { binary = atob(base64); }
  catch { throw new Error('Format GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY tidak valid.'); }
  return Uint8Array.from(binary, char => char.charCodeAt(0));
}

async function getGoogleAccessToken(env) {
  const email = cleanString(env.GOOGLE_SERVICE_ACCOUNT_EMAIL);
  const privateKeyPem = String(env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY || '').replace(/\\n/gu, '\n');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email)) {
    throw new Error('Variable GOOGLE_SERVICE_ACCOUNT_EMAIL belum diisi dengan email service account.');
  }
  if (!privateKeyPem.trim()) throw new Error('Secret GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY belum dipasang.');

  const cacheDigest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email + privateKeyPem));
  const cacheKey = base64UrlEncode(new Uint8Array(cacheDigest));
  const now = Math.floor(Date.now() / 1000);
  const cached = googleAccessTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > now + 60) return cached.accessToken;

  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const claims = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
    iss: email,
    scope: 'https://www.googleapis.com/auth/spreadsheets',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600
  })));
  const unsigned = `${header}.${claims}`;
  let signingKey;
  try {
    signingKey = await crypto.subtle.importKey(
      'pkcs8', pemToBytes(privateKeyPem),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']
    );
  } catch {
    throw new Error('Private key service account tidak dapat dibaca. Pastikan menggunakan kunci JSON tipe RSA PKCS#8.');
  }
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signingKey, new TextEncoder().encode(unsigned));
  const assertion = `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`;
  const outboundFetch = env.OUTBOUND_FETCH || fetch;
  let response;
  try {
    response = await outboundFetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion
      })
    });
  } catch {
    throw new Error('Tidak dapat menghubungi layanan autentikasi Google.');
  }
  let result;
  try { result = await response.json(); }
  catch { throw new Error('Respons autentikasi Google tidak valid.'); }
  if (!response.ok || !result.access_token) {
    const detail = cleanString(result.error_description || result.error || result.message);
    throw new Error(detail ? `Autentikasi Google gagal: ${detail}` : `Autentikasi Google gagal (HTTP ${response.status}).`);
  }
  const expiresIn = Math.max(60, Number(result.expires_in || 3600));
  googleAccessTokenCache.set(cacheKey, { accessToken: result.access_token, expiresAt: now + expiresIn });
  return result.access_token;
}

async function googleSheetsRequest(env, method, apiPath, body) {
  const spreadsheetId = getSpreadsheetId(env);
  const accessToken = await getGoogleAccessToken(env);
  const outboundFetch = env.OUTBOUND_FETCH || fetch;
  let response;
  try {
    response = await outboundFetch(`https://sheets.googleapis.com${apiPath}`, {
      method,
      headers: {
        authorization: `Bearer ${accessToken}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json; charset=utf-8' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
  } catch {
    throw new Error('Tidak dapat menghubungi Google Sheets API. Periksa koneksi Cloudflare Worker.');
  }
  let result;
  try { result = await response.json(); }
  catch { throw new Error('Google Sheets API mengirim respons yang tidak dapat dibaca.'); }
  if (!response.ok) {
    const detail = cleanString(result.error?.message || result.error_description || result.message);
    if (response.status === 403) {
      throw new Error('Google Sheets menolak akses. Pastikan Google Sheets API aktif dan Spreadsheet ADMIN PHD sudah dibagikan sebagai Editor kepada email service account.');
    }
    if (response.status === 404) throw new Error('Spreadsheet atau tab ADMIN PHD tidak ditemukan. Periksa ADMIN_PHD_SPREADSHEET_ID dan nama tab.');
    throw new Error(detail ? `Google Sheets API gagal: ${detail}` : `Google Sheets API gagal (HTTP ${response.status}).`);
  }
  return result;
}

async function getSheetValues(env, range) {
  const spreadsheetId = getSpreadsheetId(env);
  const encodedRange = encodeURIComponent(range);
  const query = new URLSearchParams({ valueRenderOption: 'FORMATTED_VALUE' });
  return googleSheetsRequest(env, 'GET', `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodedRange}?${query}`);
}

async function updateSingleCell(env, range, value) {
  const spreadsheetId = getSpreadsheetId(env);
  const encodedRange = encodeURIComponent(range);
  const query = new URLSearchParams({ valueInputOption: 'RAW', includeValuesInResponse: 'true' });
  return googleSheetsRequest(env, 'PUT', `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodedRange}?${query}`, {
    majorDimension: 'ROWS',
    values: [[value]]
  });
}

async function pingGoogleSheets(env) {
  getSpreadsheetId(env);
  const spreadsheetId = getSpreadsheetId(env);
  const query = new URLSearchParams({ fields: 'sheets.properties.title' });
  const metadata = await googleSheetsRequest(env, 'GET', `/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?${query}`);
  const tabs = (metadata.sheets || []).map(sheet => cleanString(sheet.properties?.title));
  const missingTabs = REQUIRED_SPREADSHEET_TABS.filter(name => !tabs.includes(name));
  if (missingTabs.length) throw new Error(`Tab ADMIN PHD tidak ditemukan: ${missingTabs.join(', ')}.`);

  const headerResult = await getSheetValues(env, "'PERMOHONAN KOREKSI'!A1:G1");
  const header = (headerResult.values?.[0] || []).map(value => cleanString(value).toUpperCase());
  const mismatch = EXPECTED_PERMOHONAN_HEADER.findIndex((value, index) => header[index] !== value);
  if (mismatch >= 0) {
    throw new Error(`Header PERMOHONAN KOREKSI kolom ${mismatch + 1} tidak sesuai. Pembacaan dan penulisan dihentikan tanpa mengubah Spreadsheet.`);
  }
  return { success: true, message: 'Koneksi Google Sheets ADMIN PHD berhasil. Struktur kolom A:G pada PERMOHONAN KOREKSI sesuai. Tab SK SELESAI dan BOOKING TANGGAL juga terdeteksi.' };
}

async function readPermohonanRows(env) {
  const result = await getSheetValues(env, "'PERMOHONAN KOREKSI'!A2:G");
  return Array.isArray(result.values) ? result.values : [];
}

async function saveTitleToColumnG(env, register, rowNumber, oldTitle, newTitle) {
  if (!Number.isInteger(rowNumber) || rowNumber < 2) throw new Error('Posisi baris register tidak valid. Muat ulang data.');

  // Baca hanya A:G untuk memastikan register dan judul belum berubah sejak lookup.
  const current = await getSheetValues(env, "'PERMOHONAN KOREKSI'!A2:G");
  const rows = Array.isArray(current.values) ? current.values : [];
  const matches = [];
  rows.forEach((row, index) => {
    if (cleanString(row[0]) === register) matches.push({ rowNumber: index + 2, row });
  });
  if (matches.length !== 1) throw new Error('Register tidak lagi unik pada ADMIN PHD. Perubahan judul dibatalkan.');
  const match = matches[0];
  if (match.rowNumber !== rowNumber) throw new Error('Posisi baris register berubah sejak data dimuat. Muat ulang Nomor Register sebelum menyimpan judul.');
  if (String(match.row[6] ?? '') !== oldTitle) throw new Error('Judul pada ADMIN PHD sudah berubah sejak data dimuat. Muat ulang register sebelum menyimpan perubahan.');

  // Satu-satunya operasi tulis adalah values.update pada satu sel kolom G.
  const range = `'PERMOHONAN KOREKSI'!G${rowNumber}`;
  const updated = await updateSingleCell(env, range, newTitle);
  const returnedValue = updated.updatedData?.values?.[0]?.[0];
  if (Number(updated.updatedCells) !== 1 || String(returnedValue ?? '') !== newTitle) {
    throw new Error('Google Sheets belum mengonfirmasi pembaruan satu sel kolom G. Periksa kembali register sebelum mencoba ulang.');
  }
  return { updatedRange: updated.updatedRange || range, updatedCells: Number(updated.updatedCells) };
}

async function readJson(request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 20_000) throw new Error('Ukuran permintaan terlalu besar.');
  return await request.json();
}
function verifySameOrigin(request) {
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).origin !== new URL(request.url).origin) {
    return false;
  }
  return true;
}
function requireReadEnabled(env) {
  if (String(env.ALLOW_DATA_REGISTER_READ || '').toLowerCase() !== 'true') {
    throw new Error('Pembacaan data belum diaktifkan. Aktifkan ALLOW_DATA_REGISTER_READ pada konfigurasi Worker.');
  }
}

async function apiHandler(request, env, url) {
  const path = url.pathname;
  const googleConfigured = Boolean(
    env.ADMIN_PHD_SPREADSHEET_ID && env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
    env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
  );
  if (path === '/api/health' && request.method === 'GET') {
    return json({
      success: true,
      app: 'Public HTML Nota Dinas',
      version: '2.3.1',
      googleSheetsConfigured: googleConfigured,
      readEnabled: String(env.ALLOW_DATA_REGISTER_READ || '').toLowerCase() === 'true',
      titleWriteEnabled: String(env.ALLOW_TITLE_WRITE || '').toLowerCase() === 'true'
    });
  }
  if (request.method !== 'POST') return json({ success: false, message: 'Metode tidak diizinkan.' }, 405);
  if (!verifySameOrigin(request)) return json({ success: false, message: 'Permintaan lintas situs ditolak.' }, 403);

  try {
    const body = await readJson(request);
    if (path === '/api/ping') {
      const result = await pingGoogleSheets(env);
      return json(result);
    }

    if (path === '/api/register/lookup') {
      requireReadEnabled(env);
      const register = cleanString(body.register);
      if (!/^[1-9]\d*$/.test(register)) return json({ success: false, message: 'Nomor Register wajib berupa angka sesuai kolom A ADMIN PHD.' }, 422);
      const rows = await readPermohonanRows(env);
      const matches = [];
      rows.forEach((row, index) => {
        if (Array.isArray(row) && cleanString(row[0]) === register) {
          const padded = Array.from({ length: 7 }, (_, column) => row[column] ?? '');
          matches.push({ row: padded, rowNumber: index + 2 });
        }
      });
      if (matches.length === 0) return json({ success: false, message: 'Nomor Register tidak ditemukan pada ADMIN PHD.' }, 404);
      if (matches.length > 1) return json({ success: false, message: 'Nomor Register tercatat lebih dari satu kali. Periksa ADMIN PHD sebelum mencetak.' }, 409);
      const mapped = mapRow(matches[0].row, matches[0].rowNumber);
      const payload = { register, record: mapped.record, snapshot: mapped.snapshot, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS };
      const token = await signToken(payload, env.SESSION_SIGNING_SECRET);
      return json({ success: true, message: 'Data permohonan berhasil dimuat langsung dari Google Sheets ADMIN PHD.', record: mapped.record, snapshotToken: token });
    }

    if (path === '/api/register/title') {
      requireReadEnabled(env);
      if (String(env.ALLOW_TITLE_WRITE || '').toLowerCase() !== 'true') {
        throw new Error('Penyimpanan judul masih dikunci. Aktifkan ALLOW_TITLE_WRITE setelah koneksi Google Sheets diuji dan Spreadsheet dibagikan kepada service account.');
      }
      const register = cleanString(body.register);
      const title = cleanString(body.title);
      if (!/^[1-9]\d*$/.test(register)) return json({ success: false, message: 'Nomor Register tidak valid. Muat ulang data permohonan.' }, 422);
      if (!title || title.length > 2000 || title.startsWith('=')) return json({ success: false, message: 'Judul Produk Hukum wajib diisi, maksimal 2.000 karakter, dan tidak boleh diawali tanda rumus.' }, 422);
      const session = await verifyToken(body.snapshotToken, env.SESSION_SIGNING_SECRET);
      if (session.register !== register || !session.snapshot || !session.record) throw new Error('Sesi register tidak sesuai. Muat ulang data permohonan.');
      const snapshot = session.snapshot;
      const oldTitle = String(snapshot.judulProdukHukum ?? '');
      if (title === oldTitle.trim()) {
        const token = await signToken({ ...session, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS }, env.SESSION_SIGNING_SECRET);
        return json({ success: true, changed: false, message: 'Judul tidak berubah. Tidak ada sel yang diperbarui pada ADMIN PHD.', record: session.record, snapshotToken: token });
      }
      const writeResult = await saveTitleToColumnG(env, register, Number(snapshot.rowNumber), oldTitle, title);
      const newSnapshot = { ...snapshot, judulProdukHukum: title };
      const newRecord = { ...session.record, tentang: title };
      const newToken = await signToken({ register, record: newRecord, snapshot: newSnapshot, exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS }, env.SESSION_SIGNING_SECRET);
      return json({
        success: true,
        changed: true,
        updatedRange: writeResult.updatedRange,
        updatedCells: writeResult.updatedCells,
        message: `Judul berhasil diperbarui. Hanya kolom G pada ${writeResult.updatedRange} yang ditulis; kolom lain tidak dikirim atau diubah.`,
        record: newRecord,
        snapshotToken: newToken
      });
    }

    if (path === '/api/document/rtf') {
      const session = await verifyToken(body.snapshotToken, env.SESSION_SIGNING_SECRET);
      if (!session.record || !session.snapshot) throw new Error('Data register tidak tersedia. Muat ulang Nomor Register.');
      const title = cleanString(body.title);
      if (title !== String(session.record.tentang ?? '') || title !== String(session.snapshot.judulProdukHukum ?? '')) {
        throw new Error('Judul telah diubah tetapi belum berhasil disimpan ke ADMIN PHD. Simpan perubahan judul terlebih dahulu.');
      }
      const tujuan = cleanString(body.tujuan_pimpinan);
      const tanggalBag = cleanString(body.tanggal_bag_hukum);
      const nomorBag = cleanString(body.nomor_surat_bag_hukum);
      if (!tujuan || !tanggalBag || !nomorBag) throw new Error('Tujuan Pimpinan, Tanggal Bagian Hukum, dan Nomor Surat Bagian Hukum wajib diisi.');
      if (tujuan.length > MAX_FIELD_LENGTH || tanggalBag.length > 100 || nomorBag.length > 200) throw new Error('Salah satu isian terlalu panjang.');
      const templateUrl = new URL('/templates/NOTA_DINAS.rtf', url);
      const templateResponse = await env.ASSETS.fetch(new Request(templateUrl));
      if (!templateResponse.ok) throw new Error('Template Nota Dinas RTF tidak ditemukan pada paket Worker.');
      const template = await templateResponse.text();
      const rendered = renderRtf(template, {
        jenis_phd: session.record.jenis_phd,
        tujuan_pimpinan: tujuan,
        tentang: session.record.tentang,
        tanggal_bag_hukum: tanggalBag,
        nomor_surat_bag_hukum: nomorBag,
        tanggal_surat_masuk: session.record.tanggal_surat_masuk,
        nomor_surat_masuk: session.record.nomor_surat_masuk
      });
      const safeRegister = session.register.replace(/[^A-Za-z0-9_-]/gu, '-') || 'register';
      return new Response(rendered, {
        status: 200,
        headers: {
          'content-type': 'application/rtf; charset=utf-8',
          'content-disposition': `attachment; filename=\"Nota_Dinas_Register_${safeRegister}.rtf\"`,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff'
        }
      });
    }

    return json({ success: false, message: 'Endpoint API tidak ditemukan.' }, 404);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Terjadi kesalahan pada Public HTML.';
    return json({ success: false, message }, 400);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return apiHandler(request, env, url);
    if (request.method !== 'GET' && request.method !== 'HEAD') return json({ success: false, message: 'Metode tidak diizinkan.' }, 405);
    if (!env.ASSETS) return new Response('Binding ASSETS belum dikonfigurasi.', { status: 500 });
    return env.ASSETS.fetch(request);
  }
};

export const __test = {
  toDocumentText, parseDateToIso, toIndonesianDate, mapRow, mapLeader,
  inspectRtf, renderRtf, escapeRtf, hasBalancedRtfGroups, signToken, verifyToken,
  getGoogleAccessToken, googleSheetsRequest, pingGoogleSheets, readPermohonanRows, saveTitleToColumnG
};
