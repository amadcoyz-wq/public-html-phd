const REQUIRED_PLACEHOLDERS = [
  '#TUJUAN_PIMPINAN', '#JENIS_PHD', '#TENTANG', '#Tanggal_Bag_Hukum',
  '#No_Surat_Bag_Hukum', '#Tanggal_Surat_Masuk', '#No_Surat_Masuk'
];
const PERIHAL_PLACEHOLDER = '#JENIS_PHD_PERIHAL';
const PLACEHOLDER_PATTERN = /#[A-Za-z][A-Za-z0-9_]*/gu;
const MAX_TEMPLATE_BYTES = 10_000_000;
const MAX_FIELD_LENGTH = 10_000;
const TOKEN_TTL_SECONDS = 20 * 60;
const ADMIN_SESSION_COOKIE = '__Host-public_html_admin_session';
const ADMIN_SESSION_SECONDS = 8 * 60 * 60;
const ADMIN_PIN_PATTERN = /^\d{4}$/;
const MONTHS = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
const EXPECTED_PERMOHONAN_HEADER = [
  'NOMOR REGISTER', 'TANGGAL INPUT', 'ASAL DINAS', 'TANGGAL SURAT',
  'NOMOR SURAT', 'JENIS PHD', 'JUDUL PRODUK HUKUM'
];
const REQUIRED_SPREADSHEET_TABS = ['PERMOHONAN KOREKSI', 'SK SELESAI', 'BOOKING TANGGAL'];
let googleAccessTokenCache = new Map();

function json(data, status = 200, extraHeaders = {}) {
  const headers = new Headers({
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store, no-cache, must-revalidate, max-age=0',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin'
  });
  for (const [key, value] of Object.entries(extraHeaders)) headers.set(key, value);
  return new Response(JSON.stringify(data), { status, headers });
}

function cleanString(value) {
  return String(value ?? '').trim();
}

function normalize(value) {
  return cleanString(value).replace(/\s+/gu, ' ').toLocaleLowerCase('id-ID');
}

function toTitleCase(value) {
  const text = cleanString(value).replace(/\s+/gu, ' ').toLocaleLowerCase('id-ID');
  const titled = text.replace(/(^|[^\p{L}\p{N}])([\p{L}\p{N}])/gu, (_, separator, character) => separator + character.toLocaleUpperCase('id-ID'));
  // Preserve common Indonesian government abbreviations used in legal-product titles.
  return titled.replace(/\b(APBD|APBN|ASN|BLUD|BUMD|BUMN|DPRD|HST|KORPRI|NIP|NIK|NPWP|OPD|PHD|PNS|PPPK|PPTK|POLRI|RTF|RSUD|SKPD|SOP|SPJ|SPM|TNI|TPP|UUD)\b/giu, match => match.toLocaleUpperCase('id-ID'));
}

function formatTujuanPimpinan(value, { preserveCase = false } = {}) {
  const text = String(value);
  if (preserveCase) return text;
  if (/^\s*(?:Kepala\s+)?(?:Dinas|Badan|Bagian)(?:\s|$)/iu.test(text)) {
    return toTitleCase(text).replace(/(?<=\s)Dan\b/gu, 'dan');
  }
  return text;
}

function toDocumentText(jenis) {
  const value = normalize(jenis);
  if (/^(?:surat\s+)?(?:keputusan|sk)\s+(?:sekretaris\s+daerah|sekda)$/u.test(value)) {
    return 'Keputusan Sekretaris Daerah Kab. HST';
  }
  if (/^(?:surat\s+)?(?:keputusan|sk)\s+bupati$/u.test(value)) {
    // Preserve the existing wording in the body of the Nota Dinas.
    return 'Keputusan Bupati Kabupaten Hulu Sungai Tengah';
  }
  throw new Error('Jenis PHD tidak dikenali. Nilai yang didukung: Surat Keputusan Bupati atau Surat Keputusan Sekretaris Daerah.');
}

function toPerihalDocumentText(jenis) {
  const documentText = toDocumentText(jenis);
  return documentText === 'Keputusan Bupati Kabupaten Hulu Sungai Tengah'
    ? 'Keputusan Bupati Hulu Sungai Tengah'
    : documentText;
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
  if (!/^[1-9]\d*(?:\/\d{4})?$/.test(register)) throw new Error('Format Nomor Register pada ADMIN PHD tidak sesuai.');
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
    [normalize('Inspektorat Daerah Kab. HST'), ['Inspektur Kab. HST', 'Jabatan khusus Inspektorat Daerah.']],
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
  const allTokens = [...rtf.matchAll(PLACEHOLDER_PATTERN)].map(match => match[0]);
  const counts = Object.fromEntries(REQUIRED_PLACEHOLDERS.map(p => [p, allTokens.filter(token => token === p).length]));
  const missing = REQUIRED_PLACEHOLDERS.filter(p => counts[p] === 0);
  if (allTokens.includes(PERIHAL_PLACEHOLDER)) counts[PERIHAL_PLACEHOLDER] = allTokens.filter(token => token === PERIHAL_PLACEHOLDER).length;
  const found = [...new Set(allTokens)];
  const unknown = found.filter(p => !REQUIRED_PLACEHOLDERS.includes(p) && p !== PERIHAL_PLACEHOLDER);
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
    '#TUJUAN_PIMPINAN': formatTujuanPimpinan(data.tujuan_pimpinan, { preserveCase: data.preserveTujuanCase === true }),
    '#JENIS_PHD': toDocumentText(data.jenis_phd),
    [PERIHAL_PLACEHOLDER]: toPerihalDocumentText(data.jenis_phd),
    '#TENTANG': toTitleCase(data.tentang),
    '#Tanggal_Bag_Hukum': String(data.tanggal_bag_hukum),
    '#No_Surat_Bag_Hukum': String(data.nomor_surat_bag_hukum),
    '#Tanggal_Surat_Masuk': String(data.tanggal_surat_masuk),
    '#No_Surat_Masuk': String(data.nomor_surat_masuk)
  };
  // Older KV templates use #JENIS_PHD in both Perihal and the body.
  // In these templates the Perihal token is the last #JENIS_PHD before #TENTANG.
  // Explicit templates need no positional fallback.
  let legacyPerihalOffset = -1;
  if (!inspection.counts[PERIHAL_PLACEHOLDER]) {
    const titleOffset = rtf.indexOf('#TENTANG');
    for (const match of rtf.matchAll(PLACEHOLDER_PATTERN)) {
      if (match.index >= titleOffset) break;
      if (match[0] === '#JENIS_PHD') legacyPerihalOffset = match.index;
    }
  }
  // Only substituted placeholder text becomes Arial 12 pt.
  // The nested RTF group preserves the surrounding template style.
  const rendered = rtf.replace(PLACEHOLDER_PATTERN, (match, offset) => {
    const key = offset === legacyPerihalOffset ? PERIHAL_PLACEHOLDER : match;
    if (!Object.hasOwn(replacements, key)) {
      throw new Error(`Masih ada placeholder yang belum terganti: ${match}`);
    }
    return '{\\f1\\fs24 ' + escapeRtf(replacements[key]) + '}';
  });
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

function getCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  const prefix = name + '=';
  for (const part of header.split(';')) {
    const item = part.trim();
    if (item.startsWith(prefix)) return item.slice(prefix.length);
  }
  return '';
}

function verifySameOriginPost(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

async function adminSessionSigningKey(passwordSecret, sessionSecret) {
  if (!sessionSecret) throw new Error('SESSION_SIGNING_SECRET belum dikonfigurasi.');
  const material = new TextEncoder().encode(passwordSecret + '\u0000' + sessionSecret + '\u0000PUBLIC_HTML_ADMIN_SESSION_V1');
  return crypto.subtle.importKey(
    'raw', material, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']
  );
}

async function createAdminSessionToken(passwordSecret, sessionSecret) {
  const now = Math.floor(Date.now() / 1000);
  const nonce = new Uint8Array(16);
  crypto.getRandomValues(nonce);
  const payload = {
    sub: 'public-html-admin',
    iat: now,
    exp: now + ADMIN_SESSION_SECONDS,
    nonce: base64UrlEncode(nonce)
  };
  const body = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await adminSessionSigningKey(passwordSecret, sessionSecret);
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  return body + '.' + base64UrlEncode(signature);
}

async function verifyAdminSession(request, env) {
  const passwordSecret = String(env.ADMIN_PASSWORD || '');
  const sessionSecret = String(env.SESSION_SIGNING_SECRET || '');
  if (!ADMIN_PIN_PATTERN.test(passwordSecret) || !sessionSecret) return false;
  const token = getCookie(request, ADMIN_SESSION_COOKIE);
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(parts[0])));
    const now = Math.floor(Date.now() / 1000);
    if (payload.sub !== 'public-html-admin' || !Number.isFinite(payload.exp) || !Number.isFinite(payload.iat)) return false;
    if (payload.exp <= now || payload.iat > now + 60) return false;
    if (payload.exp - payload.iat > ADMIN_SESSION_SECONDS + 5) return false;
    if (typeof payload.nonce !== 'string' || !payload.nonce) return false;
    const key = await adminSessionSigningKey(passwordSecret, sessionSecret);
    return await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlDecode(parts[1]),
      new TextEncoder().encode(parts[0])
    );
  } catch {
    return false;
  }
}

async function passwordMatches(candidate, configured) {
  const encoder = new TextEncoder();
  const [candidateHash, configuredHash] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(candidate)),
    crypto.subtle.digest('SHA-256', encoder.encode(configured))
  ]);
  const a = new Uint8Array(candidateHash);
  const b = new Uint8Array(configuredHash);
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a[i] ^ b[i];
  return difference === 0;
}

async function handleAdminAuthRequest(request, env, url) {
  if (url.pathname === '/api/admin/session' && request.method === 'GET') {
    const authenticated = await verifyAdminSession(request, env);
    return authenticated
      ? json({ success: true, authenticated: true })
      : json({ success: false, authenticated: false, message: 'Sesi administrator tidak aktif. Masuk melalui halaman Pengaturan.' }, 401);
  }

  if (url.pathname === '/api/admin/login' && request.method === 'POST') {
    if (!verifySameOriginPost(request)) return json({ success: false, message: 'Permintaan login tidak diizinkan.' }, 403);

    if (!env.ADMIN_LOGIN_LIMITER || typeof env.ADMIN_LOGIN_LIMITER.limit !== 'function') {
      return json({ success: false, message: 'Perlindungan percobaan password belum aktif. Periksa binding ADMIN_LOGIN_LIMITER di Cloudflare.' }, 503);
    }

    const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown-ip';
    const userAgent = request.headers.get('User-Agent') || 'unknown-agent';
    const rateKeyBytes = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(clientIp + '\u0000' + userAgent)
    );
    const rateKey = Array.from(new Uint8Array(rateKeyBytes), byte => byte.toString(16).padStart(2, '0')).join('');
    let rateResult;
    try {
      rateResult = await env.ADMIN_LOGIN_LIMITER.limit({ key: rateKey });
    } catch {
      return json({ success: false, message: 'Layanan pembatasan percobaan password sedang tidak tersedia. Coba kembali nanti.' }, 503);
    }
    if (!rateResult || rateResult.success !== true) {
      return json({ success: false, message: 'Terlalu banyak percobaan password. Silakan tunggu sekitar 1 menit sebelum mencoba kembali.' }, 429, { 'Retry-After': '60' });
    }

    const configuredPassword = String(env.ADMIN_PASSWORD || '');
    if (!ADMIN_PIN_PATTERN.test(configuredPassword)) {
      return json({ success: false, message: 'Password ADMIN belum dikonfigurasi dengan benar. Atur Secret ADMIN_PASSWORD sama dengan password ADMIN pada portal-umum-phd.' }, 503);
    }

    let payload;
    try {
      const length = Number(request.headers.get('content-length') || 0);
      if (length > 4096) return json({ success: false, message: 'Permintaan login terlalu besar.' }, 413);
      const raw = await request.text();
      if (new TextEncoder().encode(raw).length > 4096) return json({ success: false, message: 'Permintaan login terlalu besar.' }, 413);
      payload = JSON.parse(raw);
    } catch {
      return json({ success: false, message: 'Format permintaan password tidak valid.' }, 400);
    }

    const password = String(payload && payload.password || '').trim();
    const valid = ADMIN_PIN_PATTERN.test(password) && await passwordMatches(password, configuredPassword);
    if (!valid) {
      await new Promise(resolve => setTimeout(resolve, 350));
      return json({ success: false, message: 'Password ADMIN tidak sesuai. Silakan coba kembali.' }, 401);
    }

    const sessionSecret = String(env.SESSION_SIGNING_SECRET || '');
    if (!sessionSecret) {
      return json({ success: false, message: 'SESSION_SIGNING_SECRET belum dikonfigurasi pada Worker Public HTML.' }, 503);
    }
    const token = await createAdminSessionToken(configuredPassword, sessionSecret);
    const cookie = `${ADMIN_SESSION_COOKIE}=${token}; Max-Age=${ADMIN_SESSION_SECONDS}; Path=/; HttpOnly; Secure; SameSite=Strict`;
    return json(
      { success: true, authenticated: true, message: 'Autentikasi Pengaturan berhasil.' },
      200,
      { 'Set-Cookie': cookie }
    );
  }

  if (url.pathname === '/api/admin/logout' && request.method === 'POST') {
    if (!verifySameOriginPost(request)) return json({ success: false, message: 'Permintaan logout tidak diizinkan.' }, 403);
    const cookie = `${ADMIN_SESSION_COOKIE}=; Max-Age=0; Path=/; HttpOnly; Secure; SameSite=Strict`;
    return json({ success: true, message: 'Anda telah keluar dari Pengaturan.' }, 200, { 'Set-Cookie': cookie });
  }

  return json({ success: false, message: 'Endpoint autentikasi administrator tidak ditemukan.' }, 404);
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

async function readJson(request) {
  const length = Number(request.headers.get('content-length') || 0);
  if (length > 20_000) throw new Error('Ukuran permintaan terlalu besar.');
  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > 20_000) throw new Error('Ukuran permintaan terlalu besar.');
  return JSON.parse(raw);
}
function verifySameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}
function requireReadEnabled(env) {
  if (String(env.ALLOW_DATA_REGISTER_READ || '').toLowerCase() !== 'true') {
    throw new Error('Pembacaan data belum diaktifkan. Aktifkan ALLOW_DATA_REGISTER_READ pada konfigurasi Worker.');
  }
}



const TITLE_HEADERS = {
  'PERMOHONAN KOREKSI': EXPECTED_PERMOHONAN_HEADER,
  'SK SELESAI': ['NOMOR REGISTER','NOMOR PRODUK HUKUM','TANGGAL PENETAPAN','JUDUL PRODUK HUKUM','SUDAH DITANDATANGANI'],
  'BOOKING TANGGAL': ['KODE BOOKING','TANGGAL PERMINTAAN','JENIS PHD','ASAL DINAS','JUDUL PRODUK HUKUM','TANGGAL BOOKING','NOMOR REGISTER','STATUS BOOKING','CATATAN','NOMOR PRODUK HUKUM'],
  'RIWAYAT PERUBAHAN JUDUL SK': ['WAKTU PERUBAHAN','NOMOR REGISTER','JENIS PHD','NOMOR PRODUK HUKUM','JUDUL LAMA PADA REGISTER','JUDUL LAMA PADA SK SELESAI','JUDUL BARU','JUMLAH BOOKING DIPERBARUI','PETUGAS','ALASAN PERUBAHAN']
};
function titleWriteEnabled(env) {
  return String(env.ALLOW_TITLE_WRITE || '').toLowerCase() === 'true';
}
function titleQueue(env) {
  if (!env.TITLE_REQUESTS) throw new Error('Penyimpanan pengajuan belum tersedia.');
  return env.TITLE_REQUESTS.get(env.TITLE_REQUESTS.idFromName('admin-phd-title-requests'));
}
async function callTitleQueue(env, operation, body = {}) {
  return titleQueue(env).fetch(new Request('https://internal.invalid/' + operation, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  }));
}
function completedTabForJenis(jenis) {
  return /^(?:surat\s+)?(?:keputusan|sk)\s+(?:sekretaris\s+daerah|sekda)$/i.test(cleanString(jenis))
    ? 'SK SELESAI SEKDA'
    : 'SK SELESAI';
}
async function readTitleTable(env, tab, endColumn, headerOnly = false) {
  const result = await getSheetValues(env, "'" + tab + "'!A1:" + endColumn + (headerOnly ? '1' : ''));
  const rows = result.values || [];
  const expected = TITLE_HEADERS[tab] || (tab === 'SK SELESAI SEKDA' ? TITLE_HEADERS['SK SELESAI'] : null);
  if (!expected || expected.some((header, i) => cleanString(rows[0]?.[i]).toUpperCase() !== header)) {
    throw new Error('Struktur kolom ' + tab + ' tidak sesuai; perubahan dihentikan.');
  }
  return rows.slice(1).map((row, i) => ({ row: row.map(value => String(value ?? '')), rowNumber: i + 2 }));
}
async function buildTitlePlan(env, register) {
  const [registrations, bookings] = await Promise.all([
    readTitleTable(env, 'PERMOHONAN KOREKSI', 'G'),
    readTitleTable(env, 'BOOKING TANGGAL', 'J'),
    readTitleTable(env, 'RIWAYAT PERUBAHAN JUDUL SK', 'J', true)
  ]);
  const regs = registrations.filter(item => cleanString(item.row[0]) === register);
  if (regs.length !== 1) throw new Error('Nomor register tidak unik atau tidak ditemukan. Periksa ADMIN PHD.');
  const reg = regs[0];
  const completedTab = completedTabForJenis(reg.row[5]);
  const completed = await readTitleTable(env, completedTab, 'E');
  const done = completed.filter(item => cleanString(item.row[0]) === register);
  const booking = bookings.filter(item => cleanString(item.row[6]) === register);
  if (done.length > 1) throw new Error('Nomor register tidak unik atau tidak ditemukan. Periksa ADMIN PHD.');
  if (booking.some(item => normalize(item.row[2]) !== normalize(reg.row[5]) || normalize(item.row[3]) !== normalize(reg.row[2]))) {
    throw new Error('Identitas booking tidak sesuai dengan register. Periksa melalui ADMIN PHD.');
  }
  const target = (tab, item, index) => ({ tab, rowNumber: item.rowNumber, columnIndex: index, oldTitle: item.row[index] ?? '' });
  return {
    identity: reg.row.slice(0, 6),
    oldTitle: reg.row[6] ?? '',
    completedTitle: done[0]?.row[3] ?? '',
    productNumber: done[0]?.row[1] ?? '',
    completed: done.length === 1,
    targets: [
      target('PERMOHONAN KOREKSI', reg, 6),
      ...done.map(item => target(completedTab, item, 3)),
      ...booking.map(item => target('BOOKING TANGGAL', item, 4))
    ],
    relatedIdentity: [...done.map(item => item.row.slice(0, 3)), ...booking.map(item => [item.row[0], item.row[2], item.row[3], item.row[6], item.row[9] ?? ''])]
  };
}
async function applyTitlePlan(env, entry, markWriting) {
  requireReadEnabled(env);
  if (!titleWriteEnabled(env)) throw new Error('Persetujuan masih dikunci oleh ALLOW_TITLE_WRITE.');
  const plan = await buildTitlePlan(env, entry.register);
  if (JSON.stringify(plan) !== JSON.stringify(entry.plan)) throw new Error('Data register, SK selesai, atau booking telah berubah. Ajukan kembali setelah memuat data terbaru.');
  const id = encodeURIComponent(getSpreadsheetId(env));
  const metadata = await googleSheetsRequest(env, 'GET', '/v4/spreadsheets/' + id + '?fields=sheets.properties(sheetId,title)');
  const ids = new Map((metadata.sheets || []).map(s => [s.properties.title, s.properties.sheetId]));
  const requiredTabs = new Set([...Object.keys(TITLE_HEADERS), ...plan.targets.map(t => t.tab)]);
  for (const tab of requiredTabs) if (!Number.isInteger(ids.get(tab))) throw new Error('Sheet ' + tab + ' tidak ditemukan.');
  const cell = value => ({ userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: String(value) } });
  const requests = plan.targets.map(t => ({
    updateCells: { start: { sheetId: ids.get(t.tab), rowIndex: t.rowNumber - 1, columnIndex: t.columnIndex },
      rows: [{ values: [cell(entry.newTitle)] }], fields: 'userEnteredValue' }
  }));
  const timeZone = cleanString(env.APP_TIME_ZONE) || 'Asia/Makassar';
  let date;
  try {
    date = new Intl.DateTimeFormat('id-ID', { timeZone, dateStyle: 'short', timeStyle: 'medium' }).format(new Date());
  } catch {
    date = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Makassar', dateStyle: 'short', timeStyle: 'medium' }).format(new Date());
  }
  const audit = [date, entry.register, plan.identity[5], plan.productNumber, plan.oldTitle, plan.completedTitle, entry.newTitle,
    plan.targets.filter(t => t.tab === 'BOOKING TANGGAL').length, 'Administrator Public HTML PHD', 'Pengajuan ' + entry.id + ': ' + entry.reason];
  requests.push({ appendCells: { sheetId: ids.get('RIWAYAT PERUBAHAN JUDUL SK'), rows: [{ values: audit.map(cell) }], fields: 'userEnteredValue' } });
  // Semua perubahan dan audit dikirim dalam satu batch; jangan ulang otomatis apabila hasil tidak pasti.
  await markWriting();
  const result = await googleSheetsRequest(env, 'POST', '/v4/spreadsheets/' + id + ':batchUpdate', { requests });
  if (!Array.isArray(result.replies) || result.replies.length !== requests.length) throw new Error('Hasil batch belum terkonfirmasi. Periksa Spreadsheet dan riwayat secara manual.');
  const verified = await buildTitlePlan(env, entry.register);
  if (verified.targets.length !== plan.targets.length || verified.targets.some((t, i) => t.tab !== plan.targets[i].tab || t.rowNumber !== plan.targets[i].rowNumber || t.oldTitle !== entry.newTitle)) {
    throw new Error('Verifikasi hasil belum cocok. Periksa Spreadsheet dan riwayat secara manual.');
  }
  return { updatedCells: plan.targets.length };
}

// Satu Durable Object menyimpan antrean secara konsisten dan menserialkan keputusan administrator.
// Use an independent object ID. Its queue serializes revisions without blocking title approvals.
async function referenceRequest(env, change) {
  if (!env.TITLE_REQUESTS) {
    return change ? json({success:false,message:'Penyimpanan referensi belum aktif.'},503)
      : json({success:true,editable:false,revision:0,rows:[]});
  }
  try {
    const binding = env.TITLE_REQUESTS;
    const store = binding.get(binding.idFromName('public-html-skpd-v1'));
    return await store.fetch(new Request('https://internal.invalid/references', {
      method:'POST', body:JSON.stringify(change || {})
    }));
  } catch {
    return json({success:false,message:'Referensi SKPD tidak dapat dimuat. Coba lagi.'},503);
  }
}

async function handleReferences(storage, input) {
  const key = 'references:v1';
  const current = await storage.get(key) || {revision:0,rows:[]};
  const respond = data => json({success:true,editable:true,...data});
  if (!Object.hasOwn(input,'action')) return respond(current);
  if (input.revision !== current.revision) {
    return json({success:false,message:'Daftar telah berubah. Perbarui daftar sebelum mengedit kembali.'},409);
  }
  const valid = value => typeof value === 'string' && value.trim() && value.length <= 200 &&
    !/[<>\u0000-\u001f\u007f]/u.test(value) && !/^[=+#@]/u.test(value.trim());
  if (!['save','remove'].includes(input.action) || !valid(input.skpd) ||
      (input.action === 'save' && !valid(input.jabatan))) {
    return json({success:false,message:'Nama SKPD dan jabatan harus berupa teks hingga 200 karakter.'},422);
  }
  const skpd = input.skpd.trim().replace(/\s+/gu,' ');
  const rows = current.rows.filter(row => normalize(row.skpd) !== normalize(skpd));
  if (input.action === 'remove' && rows.length === current.rows.length)
    return json({success:false,message:'Aturan khusus tidak ditemukan.'},404);
  if (input.action === 'save') rows.push({skpd,jabatan:input.jabatan.trim().replace(/\s+/gu,' ')});
  const next = {revision:current.revision+1,rows};
  if (new TextEncoder().encode(JSON.stringify(next)).length > 110000)
    return json({success:false,message:'Kapasitas referensi penuh. Hapus aturan lama lebih dahulu.'},422);
  await storage.put(key,next);
  return respond(next);
}

export class TitleRequestQueue {
  constructor(ctx, env) { this.storage = ctx.storage; this.env = env; this.tail = Promise.resolve(); }
  fetch(request) {
    const operation = this.tail.then(() => this.handle(request));
    this.tail = operation.catch(() => {});
    return operation;
  }
  async handle(request) {
    try {
      const operation = new URL(request.url).pathname;
      const body = await request.json();
      if (operation === '/references') return await handleReferences(this.storage, body);
      if (operation === '/submit') {
        const duplicate = await this.storage.get('register:' + body.register);
        if (duplicate) throw new Error('Register ini sudah memiliki pengajuan yang menunggu keputusan atau pemeriksaan.');
        const plan = await buildTitlePlan(this.env, body.register);
        if (cleanString(plan.identity[2]) !== body.asalDinas || cleanString(plan.identity[5]) !== body.jenisPhd || cleanString(plan.identity[4]) !== body.nomorSurat || plan.oldTitle !== body.oldTitle || plan.targets[0].rowNumber !== body.rowNumber || plan.oldTitle.trim() === body.newTitle) {
          throw new Error('Judul tidak berubah atau data sudah berubah. Muat ulang register.');
        }
        const id = Date.now().toString(36) + '-' + crypto.randomUUID();
        const entry = { id, register: body.register, newTitle: body.newTitle, reason: body.reason, plan, createdAt: new Date().toISOString(), status: 'pending' };
        await this.storage.put({ ['pending:' + id]: entry, ['register:' + body.register]: id });
        return json({ success: true, id, message: 'Pengajuan diterima. Judul database belum berubah; menunggu keputusan administrator.' });
      }
      if (operation === '/list') {
        const pending = await this.storage.list({ prefix: 'pending:', limit: 100 });
        const history = await this.storage.list({ prefix: 'history:', reverse: true, limit: 50 });
        return json({ success: true, pending: Array.from(pending.values()), history: Array.from(history.values()), writeEnabled: titleWriteEnabled(this.env) });
      }
      if (operation === '/resolve') {
        const id = cleanString(body.id);
        const pendingKey = 'pending:' + id, historyKey = 'history:' + id;
        const entry = await this.storage.get(pendingKey) || await this.storage.get(historyKey);
        if (!entry || !['needs_review','processing'].includes(entry.status)) throw new Error('Pengajuan tidak memerlukan pemeriksaan.');
        if (body.confirmed !== true || await this.storage.get('register:' + entry.register) !== id) throw new Error('Konfirmasi pemeriksaan manual diperlukan.');
        entry.status = 'reconciled'; entry.reconciledAt = new Date().toISOString();
        await this.storage.transaction(async txn => {
          await txn.put(historyKey, entry);
          await txn.delete(pendingKey);
          await txn.delete('register:' + entry.register);
        });
        return json({ success: true, message: 'Pemeriksaan manual dicatat. Tidak ada perubahan Spreadsheet.' });
      }
      if (operation === '/decide') {
        if (!['approve','reject'].includes(body.decision) || typeof body.id !== 'string') throw new Error('Keputusan tidak valid.');
        const key = 'pending:' + body.id;
        const entry = await this.storage.get(key);
        if (!entry || entry.status !== 'pending') throw new Error('Pengajuan sudah diproses atau tidak ditemukan.');
        if (body.decision === 'approve' && !titleWriteEnabled(this.env)) throw new Error('Persetujuan masih dikunci oleh ALLOW_TITLE_WRITE.');
        const decisionAt = new Date().toISOString();
        if (body.decision === 'approve') {
          // Jika proses terputus, status processing tidak boleh dicoba ulang otomatis.
          await this.storage.put(key, { ...entry, status: 'processing', decisionAt });
          let writing = false;
          try { entry.result = await applyTitlePlan(this.env, entry, async () => { writing = true; }); entry.status = 'approved'; }
          catch (error) { entry.status = writing ? 'needs_review' : 'conflict'; entry.error = error.message; }
        } else { entry.status = 'rejected'; }
        entry.decisionAt = decisionAt;
        await this.storage.transaction(async txn => {
          await txn.put('history:' + entry.id, entry);
          await txn.delete(key);
          // Pertahankan kunci jika hasil persetujuan tidak pasti hingga diperiksa manual.
          if (entry.status !== 'needs_review') await txn.delete('register:' + entry.register);
        });
        return json({ success: ['approved','rejected'].includes(entry.status), message: entry.status === 'approved' ? 'Judul tersimpan dan sinkronisasi terverifikasi.' : entry.status === 'rejected' ? 'Pengajuan ditolak. Database tidak berubah.' : entry.error, entry }, ['approved','rejected'].includes(entry.status) ? 200 : 409);
      }
      if (operation === '/delete-history') {
        const id = cleanString(body.id);
        if (!id) throw new Error('ID riwayat tidak valid.');
        const historyKey = 'history:' + id;
        const entry = await this.storage.get(historyKey);
        if (!entry) return json({ success: false, message: 'Riwayat tidak ditemukan.' }, 404);
        if (['needs_review', 'processing'].includes(entry.status)) {
          throw new Error('Riwayat yang masih perlu pemeriksaan manual tidak boleh dihapus.');
        }
        await this.storage.delete(historyKey);
        return json({ success: true, message: 'Riwayat keputusan berhasil dihapus.' });
      }
      return json({ success: false, message: 'Operasi tidak tersedia.' }, 404);
    } catch (error) { return json({ success: false, message: error.message }, 400); }
  }
}

const TEMPLATE_MANIFEST_KEY = 'templates/manifest.json';
const TEMPLATE_VERSION_PREFIX = 'templates/versions/';

function hasTemplateStorage(env) {
  return Boolean(env.TEMPLATES_KV && typeof env.TEMPLATES_KV.get === 'function' && typeof env.TEMPLATES_KV.put === 'function');
}

function createTemplateVersionId() {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  const suffix = [...bytes].map(value => value.toString(16).padStart(2, '0')).join('');
  return `v${Date.now().toString(36)}-${suffix}`;
}

function safeTemplateFilename(value) {
  let filename = cleanString(value);
  try { filename = decodeURIComponent(filename); } catch {}
  filename = filename.split(/[\\/]/u).pop() || 'template.rtf';
  filename = filename.replace(/[^A-Za-z0-9._-]/gu, '_').slice(0, 120);
  if (!filename.toLowerCase().endsWith('.rtf')) filename += '.rtf';
  return filename;
}

async function getStaticTemplate(env, url) {
  if (!env.ASSETS || typeof env.ASSETS.fetch !== 'function') {
    throw new Error('Template bawaan tidak tersedia pada Cloudflare Static Assets.');
  }
  const assetUrl = new URL('/templates/NOTA_DINAS.rtf', url);
  const response = await env.ASSETS.fetch(new Request(assetUrl));
  if (!response.ok) throw new Error('Template Nota Dinas RTF tidak ditemukan pada paket Worker.');
  const content = await response.text();
  const inspection = inspectRtf(content);
  if (!inspection.valid) throw new Error('Template bawaan tidak lolos validasi: ' + inspection.errors.join(' '));
  return content;
}

async function getTemplateManifest(env) {
  if (!hasTemplateStorage(env)) return null;
  const value = await env.TEMPLATES_KV.get(TEMPLATE_MANIFEST_KEY, { type: 'text', cacheTtl: 60 });
  if (value === null) return null;
  let manifest;
  try { manifest = JSON.parse(value); }
  catch { throw new Error('Manifest riwayat template pada Workers KV tidak dapat dibaca. Jangan mengunggah template baru sebelum manifest diperiksa.'); }
  if (manifest.schemaVersion !== 1 || !Array.isArray(manifest.versions) ||
      (manifest.activeId !== null && typeof manifest.activeId !== 'string')) {
    throw new Error('Struktur manifest riwayat template pada Workers KV tidak valid.');
  }
  return manifest;
}

async function putTemplateManifest(env, manifest) {
  await env.TEMPLATES_KV.put(TEMPLATE_MANIFEST_KEY, JSON.stringify(manifest, null, 2));
}

async function ensureTemplateManifest(env, url) {
  let manifest = await getTemplateManifest(env);
  if (manifest) return manifest;
  const content = await getStaticTemplate(env, url);
  const now = new Date().toISOString();
  const id = createTemplateVersionId();
  const key = TEMPLATE_VERSION_PREFIX + id + '.rtf';
  await env.TEMPLATES_KV.put(key, content);
  manifest = {
    schemaVersion: 1,
    activeId: id,
    createdAt: now,
    updatedAt: now,
    versions: [{
      id,
      key,
      filename: 'NOTA_DINAS.rtf',
      sizeBytes: new TextEncoder().encode(content).length,
      createdAt: now,
      activatedAt: now,
      kind: 'initial',
      sha256: ''
    }]
  };
  await putTemplateManifest(env, manifest);
  return manifest;
}

async function readTemplateVersion(env, version) {
  if (!version || typeof version.key !== 'string' || !version.key.startsWith(TEMPLATE_VERSION_PREFIX)) {
    throw new Error('Versi template tidak memiliki referensi penyimpanan yang valid.');
  }
  const content = await env.TEMPLATES_KV.get(version.key, { type: 'text', cacheTtl: 60 });
  if (content === null) throw new Error('File versi template tidak ditemukan pada Workers KV. Aktivasi dibatalkan.');
  const inspection = inspectRtf(content);
  if (!inspection.valid) throw new Error('Versi template tersimpan tidak lolos validasi: ' + inspection.errors.join(' '));
  return content;
}

async function getActiveTemplate(env, url) {
  if (hasTemplateStorage(env)) {
    const manifest = await getTemplateManifest(env);
    if (manifest) {
      const version = manifest.versions.find(item => item.id === manifest.activeId);
      if (!version) throw new Error('Versi template aktif tidak tercatat pada manifest Workers KV.');
      return {
        content: await readTemplateVersion(env, version),
        filename: version.filename || 'NOTA_DINAS.rtf',
        source: 'Cloudflare Workers KV',
        versionId: version.id
      };
    }
  }
  return {
    content: await getStaticTemplate(env, url),
    filename: 'NOTA_DINAS.rtf',
    source: 'Cloudflare Static Assets',
    versionId: 'builtin-static'
  };
}

async function listTemplateVersions(env, url) {
  if (!hasTemplateStorage(env)) {
    const content = await getStaticTemplate(env, url);
    return {
      storageConfigured: false,
      activeId: 'builtin-static',
      versions: [{
        id: 'builtin-static',
        filename: 'NOTA_DINAS.rtf',
        source: 'Cloudflare Static Assets',
        sizeBytes: new TextEncoder().encode(content).length,
        createdAt: null,
        activatedAt: null,
        kind: 'builtin',
        status: 'Template bawaan',
        isActive: true,
        canRestore: false
      }]
    };
  }
  const manifest = await getTemplateManifest(env);
  if (!manifest) {
    const content = await getStaticTemplate(env, url);
    return {
      storageConfigured: true,
      activeId: 'builtin-static',
      versions: [{
        id: 'builtin-static',
        filename: 'NOTA_DINAS.rtf',
        source: 'Cloudflare Static Assets',
        sizeBytes: new TextEncoder().encode(content).length,
        createdAt: null,
        activatedAt: null,
        kind: 'builtin',
        status: 'Template bawaan · belum diarsipkan ke KV',
        isActive: true,
        canRestore: false
      }]
    };
  }
  return {
    storageConfigured: true,
    activeId: manifest.activeId,
    versions: manifest.versions.map(item => {
      const isActive = item.id === manifest.activeId;
      return {
        id: item.id,
        filename: item.filename || 'NOTA_DINAS.rtf',
        sizeBytes: Number(item.sizeBytes) || 0,
        createdAt: item.createdAt || null,
        activatedAt: item.activatedAt || null,
        kind: item.kind || 'uploaded',
        status: isActive ? 'Aktif' : item.activatedAt ? 'Versi sebelumnya' : 'Kandidat · belum aktif',
        isActive,
        canRestore: !isActive && Boolean(item.activatedAt)
      };
    })
  };
}

async function uploadTemplateCandidate(env, url, request) {
  if (!hasTemplateStorage(env)) {
    return json({ success: false, message: 'Penyimpanan Cloudflare Workers KV belum terhubung. Namespace dan binding TEMPLATES_KV perlu dikonfigurasi terlebih dahulu.' }, 503);
  }
  const declaredLength = Number(request.headers.get('content-length') || 0);
  if (declaredLength > MAX_TEMPLATE_BYTES) {
    return json({ success: false, message: 'Ukuran file melebihi batas 10 MB.' }, 413);
  }
  let content;
  try { content = await request.text(); }
  catch { return json({ success: false, message: 'Isi file RTF tidak dapat dibaca.' }, 400); }
  const sizeBytes = new TextEncoder().encode(content).length;
  if (!content || sizeBytes > MAX_TEMPLATE_BYTES) {
    return json({ success: false, message: 'Pilih file RTF yang tidak kosong dan berukuran maksimal 10 MB.' }, 422);
  }
  const inspection = inspectRtf(content);
  if (!inspection.valid) {
    return json({ success: false, message: 'Template belum dapat disimpan: ' + inspection.errors.join(' ') , validation: inspection }, 422);
  }
  try {
    const manifest = await ensureTemplateManifest(env, url);
    const filename = safeTemplateFilename(request.headers.get('x-template-filename') || 'template.rtf');
    const id = createTemplateVersionId();
    const key = TEMPLATE_VERSION_PREFIX + id + '.rtf';
    const now = new Date().toISOString();
    await env.TEMPLATES_KV.put(key, content);
    const version = {
      id, key, filename, sizeBytes, createdAt: now, activatedAt: null,
      kind: 'uploaded', sha256: ''
    };
    manifest.versions.unshift(version);
    manifest.updatedAt = now;
    await putTemplateManifest(env, manifest);
    return json({
      success: true,
      saved: true,
      activated: false,
      version: {
        id, filename, sizeBytes, createdAt: now,
        status: 'Kandidat · belum aktif'
      },
      message: 'Template berhasil disimpan sebagai kandidat di Cloudflare Workers KV. Template produksi belum berubah; aktifkan versi ini setelah pemeriksaan.'
    });
  } catch (error) {
    return json({ success: false, message: error instanceof Error ? error.message : 'Template tidak dapat disimpan ke Workers KV.' }, 503);
  }
}

async function activateTemplateVersion(env, body, restore = false) {
  if (!hasTemplateStorage(env)) {
    return json({ success: false, message: 'Penyimpanan Cloudflare Workers KV belum terhubung.' }, 503);
  }
  const id = cleanString(body.id);
  if (!id || id.length > 100) return json({ success: false, message: 'ID versi template tidak valid.' }, 422);
  try {
    const manifest = await getTemplateManifest(env);
    if (!manifest) return json({ success: false, message: 'Belum ada riwayat template pada Workers KV.' }, 404);
    const version = manifest.versions.find(item => item.id === id);
    if (!version) return json({ success: false, message: 'Versi template tidak ditemukan.' }, 404);
    if (restore && !version.activatedAt) {
      return json({ success: false, message: 'Versi ini belum pernah diaktifkan sehingga tidak dapat dipulihkan sebagai versi sebelumnya.' }, 422);
    }
    if (!restore && version.id === manifest.activeId) {
      return json({ success: true, changed: false, message: 'Versi template tersebut sudah aktif.' });
    }
    await readTemplateVersion(env, version);
    manifest.activeId = version.id;
    version.activatedAt = new Date().toISOString();
    manifest.updatedAt = version.activatedAt;
    await putTemplateManifest(env, manifest);
    return json({
      success: true,
      changed: true,
      activeId: version.id,
      filename: version.filename,
      message: restore
        ? 'Template sebelumnya berhasil dipulihkan dan sekarang menjadi template aktif.'
        : 'Template kandidat berhasil diaktifkan. Pencetakan berikutnya akan menggunakan versi ini.'
    });
  } catch (error) {
    return json({ success: false, message: error instanceof Error ? error.message : 'Versi template tidak dapat diproses pada Workers KV.' }, 503);
  }
}

async function getAdminDashboard(request, env, url) {
  const googleConfigured = Boolean(
    env.ADMIN_PHD_SPREADSHEET_ID && env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
    env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
  );
  let template = {
    available: false,
    filename: 'NOTA_DINAS.rtf',
    valid: false,
    sizeBytes: 0,
    errors: ['Template RTF belum dapat dibaca dari penyimpanan aplikasi.'],
    counts: {}
  };
  try {
    const active = await getActiveTemplate(env, url);
    const inspection = inspectRtf(active.content);
    template = {
      available: true,
      filename: active.filename,
      source: active.source,
      versionId: active.versionId,
      valid: inspection.valid,
      sizeBytes: new TextEncoder().encode(active.content).length,
      counts: inspection.counts,
      missingPlaceholders: inspection.missingPlaceholders,
      unknownPlaceholders: inspection.unknownPlaceholders,
      errors: inspection.errors,
      replacementFormat: { font: 'Arial', fontSizePt: 12 }
    };
  } catch (error) {
    template.errors = [error instanceof Error ? error.message : 'Template RTF tidak dapat dibaca.'];
  }
  return json({
    success: true,
    version: '2.8.0',
    generatedAt: new Date().toISOString(),
    system: {
      googleSheetsConfigured: googleConfigured,
      readEnabled: String(env.ALLOW_DATA_REGISTER_READ || '').toLowerCase() === 'true',
      titleWriteEnabled: titleWriteEnabled(env), titleRequestsAvailable: Boolean(env.TITLE_REQUESTS),
      templateStorageConfigured: hasTemplateStorage(env)
    },
    template,
    mappings: {
      special: [
        { skpd: 'Sekretariat DPRD Kab. HST', jabatan: 'Sekretaris DPRD Kab. HST' },
        { skpd: 'Inspektorat Daerah Kab. HST', jabatan: 'Inspektur Kab. HST' },
        { skpd: 'RSUD H. Damanhuri Barabai', jabatan: 'Direktur RSUD H. Damanhuri Barabai' }
      ],
      general: [
        { skpd: 'Dinas / Badan / Bagian', jabatan: 'Kepala + nama instansi lengkap' },
        { skpd: 'Kecamatan', jabatan: 'Camat + nama kecamatan' }
      ],
      manual: [
        { skpd: 'Satuan Polisi Pamong Praja dan Pemadam Kebakaran', jabatan: 'Diisi manual; aturan otomatis belum ditetapkan.' },
        { skpd: 'SKPD lain yang belum memiliki aturan', jabatan: 'Diisi manual.' }
      ]
    },
    modules: {
      template: { status: template.valid ? 'ready' : 'check', editable: hasTemplateStorage(env) },
      skpd: { status: env.TITLE_REQUESTS ? 'configured' : 'built-in', editable: Boolean(env.TITLE_REQUESTS) },
      positions: { status: env.TITLE_REQUESTS ? 'configured' : 'built-in', editable: Boolean(env.TITLE_REQUESTS) }
    }
  });
}

async function handleAdminManagementRequest(request, env, url) {
  const path = url.pathname;
  const methods = new Map([
    ['/api/admin/dashboard', 'GET'],
    ['/api/admin/title-requests', 'GET'],
    ['/api/admin/title-requests/decide', 'POST'],
    ['/api/admin/title-requests/resolve', 'POST'],
    ['/api/admin/title-requests/delete', 'POST'],
    ['/api/admin/template/history', 'GET'],
    ['/api/admin/template/backup', 'GET'],
    ['/api/admin/template/validate', 'POST'],
    ['/api/admin/template/upload', 'POST'],
    ['/api/admin/template/activate', 'POST'],
    ['/api/admin/template/restore', 'POST'],
    ['/api/admin/skpd/save', 'POST'],
    ['/api/admin/skpd/preview', 'POST']
  ]);
  if (!methods.has(path)) return json({ success: false, message: 'Endpoint administrator tidak ditemukan.' }, 404);
  if (request.method !== methods.get(path)) return json({ success: false, message: 'Metode tidak diizinkan.' }, 405);
  if (!(await verifyAdminSession(request, env))) {
    return json({ success: false, authenticated: false, message: 'Sesi administrator tidak aktif. Masuk kembali melalui halaman Pengaturan.' }, 401);
  }

  if (path === '/api/admin/dashboard') {
    return getAdminDashboard(request, env, url);
  }

  if (path === '/api/admin/title-requests') {
    try { return await callTitleQueue(env, 'list'); } catch (error) { return json({ success: false, message: error.message }, 503); }
  }

  if (path === '/api/admin/template/history') {
    try {
      return json({ success: true, ...(await listTemplateVersions(env, url)) });
    } catch (error) {
      return json({ success: false, message: error instanceof Error ? error.message : 'Riwayat template tidak dapat dibaca.' }, 503);
    }
  }

  if (path === '/api/admin/template/backup') {
    try {
      const active = await getActiveTemplate(env, url);
      const filename = safeTemplateFilename(active.filename || 'NOTA_DINAS.rtf');
      return new Response(active.content, {
        status: 200,
        headers: {
          'content-type': 'application/rtf; charset=utf-8',
          'content-disposition': `attachment; filename="${filename}"`,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
          'x-template-version-id': active.versionId || 'builtin-static'
        }
      });
    } catch (error) {
      return json({ success: false, message: error instanceof Error ? error.message : 'Backup template tidak dapat dibuat.' }, 503);
    }
  }

  if (!verifySameOriginPost(request)) return json({ success: false, message: 'Permintaan lintas situs ditolak.' }, 403);

  if (path === '/api/admin/title-requests/decide' || path === '/api/admin/title-requests/resolve') {
    try { return await callTitleQueue(env, path.endsWith('/resolve') ? 'resolve' : 'decide', await readJson(request)); } catch (error) { return json({ success: false, message: error.message }, 400); }
  }
  if (path === '/api/admin/title-requests/delete') {
    try { return await callTitleQueue(env, 'delete-history', await readJson(request)); } catch (error) { return json({ success: false, message: error.message }, 400); }
  }

  if (path === '/api/admin/template/upload') {
    return uploadTemplateCandidate(env, url, request);
  }

  if (path === '/api/admin/template/activate' || path === '/api/admin/template/restore') {
    let body;
    try { body = await readJson(request); }
    catch (error) { return json({ success: false, message: error.message || 'Data versi template tidak valid.' }, 400); }
    return activateTemplateVersion(env, body, path.endsWith('/restore'));
  }

  if (path === '/api/admin/template/validate') {
    const length = Number(request.headers.get('content-length') || 0);
    if (length > MAX_TEMPLATE_BYTES + 1_000_000) {
      return json({ success: false, message: 'Ukuran file terlalu besar. Batas template adalah 10 MB.' }, 413);
    }
    let body;
    try { body = await request.json(); }
    catch { return json({ success: false, message: 'Data template tidak dapat dibaca.' }, 400); }
    const content = typeof body.content === 'string' ? body.content : '';
    const sizeBytes = new TextEncoder().encode(content).length;
    if (!content || sizeBytes > MAX_TEMPLATE_BYTES) {
      return json({ success: false, message: 'Pilih file RTF yang tidak kosong dan berukuran maksimal 10 MB.' }, 422);
    }
    const inspection = inspectRtf(content);
    const filename = safeTemplateFilename(body.filename || 'template.rtf');
    return json({
      success: true,
      filename,
      sizeBytes,
      validation: inspection,
      replacementFormat: { font: 'Arial', fontSizePt: 12 },
      saved: false,
      message: inspection.valid
        ? 'Validasi berhasil. File dapat disimpan sebagai kandidat; template produksi belum berubah.'
        : 'Validasi belum lulus. Perbaiki kesalahan sebelum template dapat disimpan.'
    });
  }

  if (path === '/api/admin/skpd/save') {
    let input;
    try { input = await readJson(request); }
    catch { return json({success:false,message:'Data tidak valid.'},400); }
    if (!['save','remove'].includes(input?.action)) return json({success:false,message:'Tindakan tidak valid.'},422);
    return referenceRequest(env,input);
  }

  if (path === '/api/admin/skpd/preview') {
    let body;
    try { body = await readJson(request); }
    catch (error) { return json({ success: false, message: error.message || 'Data SKPD tidak valid.' }, 400); }
    const skpd = cleanString(body.skpd);
    if (!skpd || skpd.length > 200) {
      return json({ success: false, message: 'Nama SKPD wajib diisi dan maksimal 200 karakter.' }, 422);
    }
    const response = await referenceRequest(env);
    if (!response.ok) return response;
    const custom = (await response.json()).rows.find(row => normalize(row.skpd) === normalize(skpd));
    const mapping = custom ? {value:custom.jabatan,note:'Aturan administrator.',needsManual:false} : mapLeader(skpd);
    return json({ success: true, skpd, ...mapping });
  }

  return json({ success: false, message: 'Endpoint administrator tidak ditemukan.' }, 404);
}

async function apiHandler(request, env, url) {
  const path = url.pathname;
  const googleConfigured = Boolean(
    env.ADMIN_PHD_SPREADSHEET_ID && env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
    env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY
  );
  if (path === '/api/skpd-rules' && request.method === 'GET') return referenceRequest(env);
  if (path === '/api/health' && request.method === 'GET') {
    return json({
      success: true,
      app: 'Public HTML Nota Dinas',
      version: '2.8.0',
      googleSheetsConfigured: googleConfigured,
      readEnabled: String(env.ALLOW_DATA_REGISTER_READ || '').toLowerCase() === 'true',
      titleWriteEnabled: titleWriteEnabled(env), titleRequestsAvailable: Boolean(env.TITLE_REQUESTS)
    });
  }
  if (path.startsWith('/api/admin/')) {
    const authResponse = await handleAdminAuthRequest(request, env, url);
    if (authResponse.status !== 404) return authResponse;
    return handleAdminManagementRequest(request, env, url);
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
      if (!/^[1-9]\d*(?:\/\d{4})?$/.test(register)) return json({ success: false, message: 'Nomor Register wajib berupa angka sesuai kolom A ADMIN PHD.' }, 422);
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
      return json({ success: false, message: 'Penyimpanan langsung tidak tersedia. Ajukan perubahan melalui halaman Cetak Nota Dinas.' }, 403);
    }
    if (path === '/api/register/title-request') {
      if (!verifySameOriginPost(request)) return json({ success: false, message: 'Permintaan lintas situs ditolak.' }, 403);
      requireReadEnabled(env);
      const register = cleanString(body.register);
      const title = cleanString(body.title);
      const reason = cleanString(body.reason);
      if (!/^[1-9]\d*(?:\/\d{4})?$/.test(register) || !title || title.length > 2000 || title.startsWith('=') || !reason || reason.length > 500) {
        return json({ success: false, message: 'Register, judul (maks. 2.000 karakter) dan alasan (maks. 500 karakter) wajib valid.' }, 422);
      }
      const session = await verifyToken(body.snapshotToken, env.SESSION_SIGNING_SECRET);
      if (session.register !== register || !session.snapshot || !session.record) throw new Error('Sesi register tidak sesuai. Muat ulang data.');
      if (!env.TITLE_REQUEST_LIMITER) return json({ success: false, message: 'Pembatas pengajuan belum tersedia.' }, 503);
      {
        const limit = await env.TITLE_REQUEST_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' });
        if (!limit.success) return json({ success: false, message: 'Terlalu banyak pengajuan. Coba lagi nanti.' }, 429);
      }
      return await callTitleQueue(env, 'submit', { register, newTitle: title, reason, rowNumber: session.snapshot.rowNumber, oldTitle: session.snapshot.judulProdukHukum, asalDinas: session.record.asal_dinas, jenisPhd: session.record.jenis_phd, nomorSurat: session.record.nomor_surat_masuk });
    }

    if (path === '/api/document/rtf') {
      const session = await verifyToken(body.snapshotToken, env.SESSION_SIGNING_SECRET);
      if (!session.record || !session.snapshot) throw new Error('Data register tidak tersedia. Muat ulang Nomor Register.');
      const title = cleanString(body.title || session.record.tentang);
      if (!title || title.length > 2000) throw new Error('Judul Produk Hukum wajib diisi dan maksimal 2.000 karakter.');
      const tujuan = cleanString(body.tujuan_pimpinan);
      const tanggalBag = cleanString(body.tanggal_bag_hukum);
      const nomorBag = cleanString(body.nomor_surat_bag_hukum);
      if (!tujuan || !tanggalBag || !nomorBag) throw new Error('Tujuan Pimpinan, Tanggal Bagian Hukum, dan Nomor Surat Bagian Hukum wajib diisi.');
      if (tujuan.length > MAX_FIELD_LENGTH || tanggalBag.length > 100 || nomorBag.length > 200) throw new Error('Salah satu isian terlalu panjang.');
      let preserveCustomLeader = false;
      if (env.TITLE_REQUESTS) {
        try {
          const refRes = await referenceRequest(env);
          if (refRes.ok) {
            const refData = await refRes.json();
            if (Array.isArray(refData?.rows)) {
              preserveCustomLeader = refData.rows.some(row => cleanString(row?.jabatan) === tujuan);
            }
          }
        } catch {
          // Abaikan bila referensi khusus tidak dapat dibaca; gunakan aturan standar RTF.
        }
      }
      const activeTemplate = await getActiveTemplate(env, url);
      const rendered = renderRtf(activeTemplate.content, {
        jenis_phd: session.record.jenis_phd,
        tujuan_pimpinan: tujuan,
        preserveTujuanCase: preserveCustomLeader,
        tentang: title,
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
  toDocumentText, formatTujuanPimpinan, parseDateToIso, toIndonesianDate, mapRow, mapLeader,
  inspectRtf, renderRtf, escapeRtf, hasBalancedRtfGroups, signToken, verifyToken,
  createAdminSessionToken, verifyAdminSession, passwordMatches, handleAdminAuthRequest,
  hasTemplateStorage, getTemplateManifest, getActiveTemplate, listTemplateVersions, uploadTemplateCandidate, activateTemplateVersion,
  ADMIN_SESSION_COOKIE,
  getGoogleAccessToken, googleSheetsRequest, pingGoogleSheets, readPermohonanRows
};
