(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const fields = {
    register: $('register'), asal: $('asal-dinas'), jenis: $('jenis-phd'),
    tanggalMasuk: $('tanggal-masuk'), nomorMasuk: $('nomor-masuk'),
    tujuan: $('tujuan-pimpinan'), judul: $('judul'), tanggalBag: $('tanggal-bag'), nomorBag: $('nomor-bag')
  };
  const state = { record: null, snapshotToken: '', skpd: [], suggestionIndex: -1, titleRequestsAvailable: false, submitting: false };

  function norm(value) { return String(value || '').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('id-ID'); }
  function toTitleCase(value) {
    const text = String(value ?? '').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('id-ID');
    const titled = text.replace(/(^|[^\p{L}\p{N}])([\p{L}\p{N}])/gu, (_, separator, character) => separator + character.toLocaleUpperCase('id-ID'));
    return titled.replace(/\b(APBD|APBN|ASN|BLUD|BUMD|BUMN|DPRD|HST|KORPRI|NIP|NIK|NPWP|OPD|PHD|PNS|PPPK|PPTK|POLRI|RTF|RSUD|SKPD|SOP|SPJ|SPM|TNI|TPP|UUD)\b/giu, match => match.toLocaleUpperCase('id-ID'));
  }
  function formatTujuanPimpinan(value) {
    const text = String(value ?? '');
    if (/^\s*(?:Kepala\s+)?(?:Dinas|Badan|Bagian)(?:\s|$)/iu.test(text)) {
      return toTitleCase(text);
    }
    return text;
  }
  function status(id, message, error = false) {
    const el = $(id); el.textContent = message; el.classList.toggle('error-status', error);
  }
  function setRecordEnabled(enabled) {
    [fields.asal, fields.tujuan, fields.judul, fields.tanggalBag, fields.nomorBag,
      $('refresh-preview'), $('generate-document')].forEach(el => { el.disabled = !enabled || state.submitting; });
    $('save-title').disabled = !enabled || !state.titleRequestsAvailable || state.submitting;
  }
  async function post(path, payload = {}) {
    const response = await fetch(path, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'accept': 'application/json' },
      body: JSON.stringify(payload)
    });
    const type = response.headers.get('content-type') || '';
    if (type.includes('application/rtf')) return { response, blob: await response.blob() };
    let result;
    try { result = await response.json(); } catch { throw new Error('Server tidak mengirim respons JSON yang valid.'); }
    if (!response.ok || !result.success) throw new Error(result.message || `Permintaan gagal (HTTP ${response.status}).`);
    return result;
  }
  let customLeaders = new Map();
  async function loadReferences() {
    const [base, extra] = await Promise.allSettled(['/skpd.json','/api/skpd-rules'].map(async path => {
      const response = await fetch(path,{cache:'no-store',signal:AbortSignal.timeout(8000)});
      if (!response.ok) throw new Error();
      return response.json();
    }));
    const names = new Map((Array.isArray(base.value) ? base.value : []).map(name => [norm(name),name]));
    const rules = new Map();
    for (const row of extra.value?.rows || []) {
      names.set(norm(row.skpd),row.skpd);
      rules.set(norm(row.skpd),row.jabatan);
    }
    state.skpd = [...names.values()];
    customLeaders = rules;
    return !Array.isArray(base.value) || !extra.value?.success;
  }
  function mapLeader(name) {
    const value = String(name || '').trim().replace(/\s+/gu, ' ');
    const key = norm(value);
    if (customLeaders.has(key)) return {value:customLeaders.get(key),note:'Aturan administrator.'};
    const special = new Map([
      [norm('Sekretariat DPRD Kab. HST'), ['Sekretaris DPRD Kab. HST', 'Jabatan khusus Sekretariat DPRD.']],
      [norm('Inspektorat Daerah Kab HST'), ['Inspektur Kab. HST', 'Jabatan khusus Inspektorat Daerah.']],
      [norm('RSUD H. Damanhuri Barabai'), ['Direktur RSUD H. Damanhuri Barabai', 'Jabatan khusus RSUD.']]
    ]);
    if (special.has(key)) { const [value, note] = special.get(key); return { value, note }; }
    const district = value.match(/^Kecamatan\s+(.+)$/iu);
    if (district) return { value: `Camat ${district[1].trim()}`, note: 'Aturan kecamatan: Camat + nama kecamatan.' };
    if (/^(Dinas|Badan|Bagian)\s+/iu.test(value)) return { value: toTitleCase(`Kepala ${value}`), note: 'Aturan umum: Kepala + nama instansi lengkap.' };
    if (key === norm('Satuan Polisi Pamong Praja dan Pemadam Kebakaran')) return { value: '', note: 'Sebutan pimpinan Satuan Polisi Pamong Praja belum ditetapkan. Isi secara manual.' };
    return { value: '', note: 'Nama SKPD belum memiliki aturan otomatis. Sebutan pimpinan dapat diisi manual.' };
  }
  function updateLeaderFromSkpd() {
    const mapped = mapLeader(fields.asal.value);
    fields.tujuan.value = mapped.value;
    $('mapping-note').textContent = mapped.note;
    updatePreview();
  }
  function renderSuggestions() {
    const box = $('skpd-suggestions');
    const query = norm(fields.asal.value);
    box.innerHTML = '';
    state.suggestionIndex = -1;
    if (!query) { box.classList.add('hidden'); fields.asal.setAttribute('aria-expanded', 'false'); return; }
    const words = query.split(/\s+/u).filter(Boolean);
    const matches = state.skpd.filter(name => {
      const candidate = norm(name);
      return candidate.includes(query) || words.every(word => candidate.includes(word));
    }).slice(0, 10);
    if (!matches.length) { box.classList.add('hidden'); fields.asal.setAttribute('aria-expanded', 'false'); return; }
    for (const name of matches) {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'suggestion-item'; button.setAttribute('role', 'option');
      button.setAttribute('aria-selected', 'false'); button.textContent = name;
      button.addEventListener('mousedown', event => event.preventDefault());
      button.addEventListener('click', () => {
        fields.asal.value = name; box.classList.add('hidden'); fields.asal.setAttribute('aria-expanded', 'false');
        updateLeaderFromSkpd(); fields.asal.focus();
      });
      box.appendChild(button);
    }
    box.classList.remove('hidden'); fields.asal.setAttribute('aria-expanded', 'true');
  }
  function moveSuggestion(direction) {
    const items = [...$('skpd-suggestions').querySelectorAll('.suggestion-item')];
    if (!items.length) return;
    state.suggestionIndex = Math.max(0, Math.min(items.length - 1, state.suggestionIndex + direction));
    items.forEach((item, index) => {
      const selected = index === state.suggestionIndex;
      item.setAttribute('aria-selected', selected ? 'true' : 'false');
      if (selected) item.scrollIntoView({ block: 'nearest' });
    });
  }
  function formatDateId(iso) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso || ''))) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const months = ['Januari','Februari','Maret','April','Mei','Juni','Juli','Agustus','September','Oktober','November','Desember'];
    if (m < 1 || m > 12 || d < 1 || d > 31) return '';
    return `${d} ${months[m - 1]} ${y}`;
  }
  function updatePreview() {
    const val = element => element.value.trim() || '—';
    const leaderText = fields.tujuan.value.trim() ? formatTujuanPimpinan(fields.tujuan.value.trim()) : '—';
    $('pv-leader').textContent = leaderText;
    $('pv-leader-2').textContent = leaderText;
    $('pv-number').textContent = val(fields.nomorBag);
    $('pv-date').textContent = fields.tanggalBag.value ? formatDateId(fields.tanggalBag.value) : '—';
    $('pv-title').textContent = val(fields.judul);
    $('pv-title-2').textContent = val(fields.judul);
    $('pv-in-number').textContent = val(fields.nomorMasuk);
    $('pv-in-date').textContent = val(fields.tanggalMasuk);
    $('pv-type').textContent = state.record?.jenis_phd_document || val(fields.jenis);
  }
  async function checkAdminAccess() {
    try {
      const response = await fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' });
      const health = await response.json();
      state.titleRequestsAvailable = response.ok && health.titleRequestsAvailable === true;
      if (state.record) setRecordEnabled(true);
    } catch { state.titleRequestsAvailable = false; if (state.record) setRecordEnabled(true); }
  }

  async function testConnection() {
    const button = $('test-connection'); button.disabled = true;
    status('global-status', 'Menguji koneksi Google Sheets ADMIN PHD…');
    try { const result = await post('/api/ping'); status('global-status', result.message); }
    catch (error) { status('global-status', error.message, true); }
    finally { button.disabled = false; }
  }
  // Only accept a single numeric register from a Portal UMUM PHD deep link.
  function getLinkedRegister(search) {
    const registers = new URLSearchParams(search).getAll('register');
    return registers.length === 1 && /^[1-9]\d{0,39}$/.test(registers[0]) ? registers[0] : '';
  }

  async function loadRecord() {
    const register = fields.register.value.trim();
    if (!/^[1-9]\d*$/.test(register)) { status('load-status', 'Masukkan Nomor Register berupa angka sesuai kolom A ADMIN PHD.', true); return; }
    const button = $('load-record'); button.disabled = true; state.record = null; state.snapshotToken = ''; setRecordEnabled(false);
    status('load-status', `Mengambil Nomor Register ${register} dari ADMIN PHD…`);
    try {
      const [result, incomplete] = await Promise.all([post('/api/register/lookup', { register }),loadReferences()]);
      if (fields.register.value.trim() !== register) return;
      state.record = result.record; state.snapshotToken = result.snapshotToken;
      fields.register.value = result.record.register;
      $('loaded-register').value = result.record.register;
      fields.asal.value = result.record.asal_dinas;
      fields.jenis.value = result.record.jenis_phd;
      fields.tanggalMasuk.value = result.record.tanggal_surat_masuk;
      fields.nomorMasuk.value = result.record.nomor_surat_masuk;
      fields.judul.value = result.record.tentang;
      setRecordEnabled(true); updateLeaderFromSkpd(); updatePreview();
      status('load-status', `Register ${result.record.register} berhasil dimuat dari ADMIN PHD.`);
      if (incomplete) status('load-status', 'Register dimuat dengan referensi terbatas. Periksa tujuan pimpinan sebelum mencetak.', true);
      status('title-status', 'Judul awal dimuat dari kolom G ADMIN PHD.');
      status('document-status', 'Periksa data, lalu isi tanggal dan nomor Surat Bagian Hukum.');
    } catch (error) { if (fields.register.value.trim() === register) status('load-status', error.message, true); }
    finally { button.disabled = false; }
  }
  function customDialog(title, message, withInput = false) {
    return new Promise(resolve => {
      const d = document.createElement('dialog');
      d.style.cssText = 'border:none;border-radius:12px;padding:20px;max-width:420px;width:90%;box-shadow:0 12px 32px rgba(0,0,0,.25);font-family:inherit';
      d.innerHTML = `<form>
        <div style="font-size:44px;line-height:1;margin-bottom:8px;text-align:center">⚠️👀</div><h3 style="margin:0 0 8px;font-size:16px;color:#991b1b;text-align:center"></h3>
        <p style="margin:0 0 12px;font-size:14px"></p>
        ${withInput ? '<input maxlength="500" style="width:100%;box-sizing:border-box;padding:8px 10px;border:2px solid #dc2626;border-radius:6px;margin-bottom:14px">' : ''}
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" data-cancel style="border:1px solid #ccc;background:#fff;padding:7px 14px;border-radius:6px;cursor:pointer">Batal</button>
          <button type="submit" style="background:#dc2626;color:#fff;border:none;padding:7px 16px;border-radius:6px;cursor:pointer">OK</button>
        </div></form>`;
      d.querySelector('h3').textContent = title;
      d.querySelector('p').textContent = message;
      const input = d.querySelector('input');
      const done = val => { d.close(); d.remove(); resolve(val); };
      d.querySelector('[data-cancel]').onclick = () => done(withInput ? null : false);
      d.oncancel = e => { e.preventDefault(); done(withInput ? null : false); };
      d.querySelector('form').onsubmit = e => { e.preventDefault(); done(withInput ? input.value : true); };
      document.body.appendChild(d);
      d.showModal();
      if (input) input.focus();
    });
  }
  async function saveTitle() {
    if (!state.titleRequestsAvailable || !state.record || state.record.register !== fields.register.value.trim()) {
      status('title-status', 'Muat data permohonan terlebih dahulu.', true); return;
    }
    const title = fields.judul.value.trim();
    if (!title || title === state.record.tentang.trim()) { status('title-status', 'Judul belum berubah.', true); return; }
    if (title.length > 2000 || title.startsWith('=')) {
      status('title-status', 'Judul maksimal 2.000 karakter dan tidak boleh diawali tanda "=".', true); return;
    }
    const rawReason = await customDialog('BUJUR-BUJUR LIHATI JUDULNYA LAH !', 'Alasan perubahan judul (maksimal 500 karakter):', true);
    if (rawReason === null) return;
    const reason = rawReason.trim();
    if (!reason || reason.length > 500) { status('title-status', 'Alasan wajib diisi, maksimal 500 karakter.', true); return; }
    const confirmed = await customDialog('BUJUR-BUJUR LIHATI JUDULNYA LAH !', 'Ajukan perubahan register ' + state.record.register + '? Judul database baru berubah setelah persetujuan administrator.');
    if (!confirmed) return;
    state.submitting = true;
    const button = $('save-title'); button.disabled = true;
    status('title-status', 'Mengirim pengajuan perubahan…');
    try {
      const result = await post('/api/register/title-request', { register: state.record.register, title, reason, snapshotToken: state.snapshotToken });
      status('title-status', result.message + ' ID: ' + result.id);
    } catch (error) { status('title-status', error.message, true); }
    finally { state.submitting = false; setRecordEnabled(Boolean(state.record)); }
  }
  async function generateDocument(event) {
    event.preventDefault();
    if (!state.record || !state.snapshotToken) { status('document-status', 'Muat Nomor Register dari ADMIN PHD terlebih dahulu.', true); return; }
    const title = fields.judul.value.trim();
    if (!title) { status('document-status', 'Judul Produk Hukum wajib diisi.', true); return; }
    const tanggalBagId = formatDateId(fields.tanggalBag.value);
    if (!tanggalBagId || !fields.nomorBag.value.trim() || !fields.tujuan.value.trim()) { status('document-status', 'Tujuan Pimpinan, Tanggal Bagian Hukum, dan Nomor Surat Bagian Hukum wajib diisi.', true); return; }
    state.submitting = true;
    const button = $('generate-document'); button.disabled = true; status('document-status', 'Membuat dokumen Nota Dinas RTF…');
    try {
      const result = await post('/api/document/rtf', {
        snapshotToken: state.snapshotToken, title,
        tujuan_pimpinan: fields.tujuan.value.trim(),
        tanggal_bag_hukum: tanggalBagId,
        nomor_surat_bag_hukum: fields.nomorBag.value.trim()
      });
      if (!result.response.ok) throw new Error('Dokumen gagal dibuat.');
      const blob = result.blob;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a'); a.href = url; a.download = `Nota_Dinas_Register_${state.record.register}.rtf`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      status('document-status', 'Nota Dinas berhasil dibuat dan diunduh. Buka file RTF menggunakan Microsoft Word untuk mencetak.');
    } catch (error) { status('document-status', error.message, true); }
    finally { state.submitting = false; setRecordEnabled(Boolean(state.record)); }
  }

  $('load-record').addEventListener('click', loadRecord);
  $('test-connection').addEventListener('click', testConnection);
  fields.register.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); loadRecord(); } });
  fields.register.addEventListener('input', () => { state.record = null; state.snapshotToken = ''; setRecordEnabled(false); $('loaded-register').value = ''; status('load-status', 'Nomor register berubah. Muat Data Permohonan untuk melanjutkan.'); });
  fields.asal.addEventListener('input', () => { renderSuggestions(); updateLeaderFromSkpd(); });
  fields.asal.addEventListener('focus', renderSuggestions);
  fields.asal.addEventListener('blur', () => {
    setTimeout(() => {
      if (!document.activeElement?.closest?.('.autocomplete-field')) {
        $('skpd-suggestions').classList.add('hidden');
        fields.asal.setAttribute('aria-expanded', 'false');
      }
    }, 120);
  });
  fields.asal.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') { event.preventDefault(); moveSuggestion(1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); moveSuggestion(-1); }
    else if (event.key === 'Enter' && state.suggestionIndex >= 0) {
      const item = $('skpd-suggestions').querySelectorAll('.suggestion-item')[state.suggestionIndex];
      if (item) { event.preventDefault(); item.click(); }
    } else if (event.key === 'Escape') { $('skpd-suggestions').classList.add('hidden'); fields.asal.setAttribute('aria-expanded', 'false'); }
  });
  fields.tujuan.addEventListener('input', () => { $('mapping-note').textContent = 'Sebutan pimpinan dikoreksi manual untuk dokumen ini.'; updatePreview(); });
  [fields.judul, fields.tanggalBag, fields.nomorBag].forEach(field => field.addEventListener('input', updatePreview));
  $('save-title').addEventListener('click', saveTitle);
  $('refresh-preview').addEventListener('click', () => { updatePreview(); status('load-status', 'Pratinjau diperbarui berdasarkan isian saat ini.'); });
  $('nota-form').addEventListener('submit', generateDocument);
  document.addEventListener('click', event => {
    if (!event.target.closest('.autocomplete-field')) { $('skpd-suggestions').classList.add('hidden'); fields.asal.setAttribute('aria-expanded', 'false'); }
  });
  checkAdminAccess();
  window.addEventListener('focus', checkAdminAccess);
  const linkedRegister = getLinkedRegister(window.location.search);
  if (linkedRegister) {
    fields.register.value = linkedRegister;
    loadRecord();
  } else if (new URLSearchParams(window.location.search).has('register')) {
    status('load-status', 'Nomor register pada tautan tidak valid. Masukkan nomor register secara manual.', true);
  }


  fetch('/api/health').then(r => r.json()).then(info => {
    if (!info.googleSheetsConfigured) status('global-status', 'Aplikasi terbuka. Kredensial Google Sheets dan ID Spreadsheet ADMIN PHD belum dikonfigurasi pada Cloudflare Worker.');
    else if (!info.readEnabled) status('global-status', 'Kredensial Google Sheets tersedia, tetapi pembacaan register masih dinonaktifkan.');
    else status('global-status', 'Aplikasi siap. Uji koneksi langsung ke Spreadsheet ADMIN PHD.');
  }).catch(() => status('global-status', 'Aplikasi terbuka, tetapi status layanan belum dapat diperiksa.', true));
})();
