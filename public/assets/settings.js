(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('login-form');
  const password = $('admin-password');
  const loginButton = $('login-button');
  const loginPanel = $('login-panel');
  const adminPanel = $('admin-panel');
  let dashboardData = null;
  let validatedTemplateContent = null;
  let validatedTemplateFilename = '';

  function showMessage(id, message, success = false) {
    const el = $(id);
    if (!el) return;
    el.textContent = message;
    el.hidden = !message;
    el.classList.toggle('success', success);
  }

  function showAuthenticated(authenticated) {
    loginPanel.hidden = authenticated;
    adminPanel.hidden = !authenticated;
    document.querySelector('.settings-shell').classList.toggle('is-dashboard', authenticated);
    if (!authenticated) { directory = null; clearEditor(); find.value = ''; }
    if (authenticated) password.value = '';
  }

  function handleUnauthorized(response) {
    if (response.status !== 401) return false;
    showAuthenticated(false);
    showMessage('login-message', 'Sesi administrator telah berakhir. Masuk kembali.');
    return true;
  }

  function setText(id, value) {
    const el = $(id);
    if (el) el.textContent = value == null ? '—' : String(value);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(Number(bytes))) return '—';
    const size = Number(bytes);
    return size >= 1024 * 1024 ? (size / 1024 / 1024).toFixed(2) + ' MB' : (size / 1024).toFixed(1) + ' KB';
  }

  function statusText(value, yes, no) {
    return value ? yes : no;
  }

  function addTableRows(id, rows, firstKey, secondKey) {
    const body = $(id);
    if (!body) return;
    body.replaceChildren();
    for (const item of rows || []) {
      const tr = document.createElement('tr');
      const first = document.createElement('td');
      const second = document.createElement('td');
      first.textContent = item[firstKey] || '—';
      second.textContent = item[secondKey] || '—';
      tr.append(first, second);
      body.append(tr);
    }
    if (!body.children.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 2;
      td.textContent = 'Belum ada data.';
      tr.append(td);
      body.append(tr);
    }
  }

  function renderPlaceholderCounts(counts) {
    const list = $('placeholder-list');
    list.replaceChildren();
    for (const [name, count] of Object.entries(counts || {})) {
      const item = document.createElement('li');
      const label = document.createElement('span');
      const value = document.createElement('strong');
      label.textContent = name;
      value.textContent = String(count) + ' kali';
      item.append(label, value);
      list.append(item);
    }
  }

  function renderDashboard(data) {
    dashboardData = data;
    setText('dashboard-version', 'Versi ' + data.version);
    setText('dashboard-sheets', statusText(data.system.googleSheetsConfigured, 'Terkonfigurasi', 'Belum lengkap'));
    setText('dashboard-read', statusText(data.system.readEnabled, 'Aktif', 'Nonaktif'));
    setText('dashboard-write', statusText(data.system.titleWriteEnabled, 'Aktif', 'Terkunci'));
    setText('dashboard-template', statusText(data.template.valid, 'Valid', 'Perlu diperiksa'));
    setText('dashboard-storage', statusText(data.system.templateStorageConfigured, 'Terhubung', 'Belum dikonfigurasi'));
    setText('template-active-version', data.template.versionId || 'Template bawaan');

    setText('template-name', data.template.filename || 'NOTA_DINAS.rtf');
    setText('template-source', data.template.source || 'Tidak tersedia');
    setText('template-size', formatBytes(data.template.sizeBytes));
    setText('template-status-badge', data.template.valid ? 'Template valid' : 'Perlu pemeriksaan');
    renderPlaceholderCounts(data.template.counts);
    if (data.template.errors && data.template.errors.length) {
      showMessage('template-errors', data.template.errors.join(' '), false);
    } else {
      showMessage('template-errors', 'Template aktif lolos pemeriksaan struktur dan placeholder wajib.', true);
    }

    addTableRows('skpd-rule-rows', [...data.mappings.special, ...data.mappings.general], 'skpd', 'jabatan');
    addTableRows('skpd-manual-rows', data.mappings.manual, 'skpd', 'jabatan');
    addTableRows('position-rule-rows', data.mappings.special, 'skpd', 'jabatan');

    const writeMessage = data.system.titleWriteEnabled
      ? 'Sesi administrator aktif. Penyimpanan permanen judul tersedia hanya melalui persetujuan pengajuan.'
      : 'Sesi administrator aktif. Penyimpanan permanen judul masih dikunci pada konfigurasi Worker.';
    showMessage('session-message', writeMessage, true);
    if (data.system.templateStorageConfigured) {
      showMessage('template-storage-status', 'Cloudflare Workers KV terhubung. Upload, riwayat, aktivasi, pemulihan, dan backup versi tersedia.', true);
      $('template-storage-notice').innerHTML = '<strong>Penyimpanan versi aktif</strong><p>Template kandidat disimpan tanpa langsung mengubah template produksi. Aktivasi dan pemulihan dilakukan secara manual oleh administrator.</p>';
    } else {
      showMessage('template-storage-status', 'Cloudflare Workers KV belum terhubung. Template aktif masih dibaca dari Cloudflare Static Assets.', false);
      $('template-storage-notice').innerHTML = '<strong>Cloudflare Workers KV belum dikonfigurasi</strong><p>Buat namespace KV bernama ADMIN_PHD_TEMPLATES, lalu tambahkan binding KV bernama TEMPLATES_KV pada konfigurasi Worker. Sampai binding tersedia, template bawaan tetap digunakan dan tidak ada perubahan pada dokumen produksi.</p>';
    }
  }

  async function loadDashboard() {
    showMessage('session-message', 'Memuat data dashboard…', true);
    try {
      const response = await fetch('/api/admin/dashboard', {
        method: 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: { accept: 'application/json' }
      });
      const result = await response.json();
      if (response.status === 401) {
        showAuthenticated(false);
        showMessage('login-message', 'Sesi administrator telah berakhir. Masuk kembali.');
        return;
      }
      if (!response.ok || !result.success) throw new Error(result.message || 'Dashboard tidak dapat dimuat.');
      renderDashboard(result);
      await loadTemplateHistory();
    } catch (error) {
      showMessage('session-message', error.message || 'Dashboard tidak dapat dimuat.');
    }
  }

  const ruleKey = s => s.trim().replace(/\s+/gu,' ').toLocaleLowerCase('id-ID');
  const ruleName = $('rule-name'), leader = $('rule-leader'), find = $('rule-find');
  let baseNames = [], directory = null, busy = false;

  function clearEditor() {
    $('rule-editor').reset();
    ruleName.readOnly = false;
    setText('rule-heading','Tambah aturan jabatan');
  }

  function renderRules() {
    const rows = new Map(baseNames.map(skpd => [ruleKey(skpd),{skpd}]));
    for (const row of directory?.rows || []) rows.set(ruleKey(row.skpd),row);
    const items = [...rows.values()].sort((a,b) =>
      Number(!!b.jabatan) - Number(!!a.jabatan) || a.skpd.localeCompare(b.skpd,'id'));
    const list = $('rule-rows');
    list.replaceChildren();
    $('rule-options').replaceChildren(...items.map(row => new Option(row.skpd,row.skpd)));
    const editable = directory?.editable && !busy;
    $('save-rule').disabled = !editable;
    $('reload-rules').disabled = busy;
    $('cancel-rule').disabled = busy;
    ruleName.disabled = leader.disabled = busy;
    for (const {skpd,jabatan} of items) {
      if (!ruleKey(skpd+' '+(jabatan || '')).includes(ruleKey(find.value))) continue;
      const li = document.createElement('li'), copy = document.createElement('div');
      const title = document.createElement('strong'), note = document.createElement('small');
      title.textContent = skpd;
      note.textContent = jabatan || 'Mengikuti aturan bawaan';
      copy.append(title,note);
      const actions = document.createElement('div');
      actions.className = 'rule-buttons';
      function action(label,fn) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary-button';
        button.textContent = label;
        button.addEventListener('click',fn);
        actions.append(button);
      }
      if (editable) {
        action(jabatan ? 'Ubah' : 'Atur',() => {
          ruleName.value = skpd;
          ruleName.readOnly = true;
          leader.value = jabatan || '';
          setText('rule-heading','Atur jabatan pimpinan');
          leader.focus();
        });
        if (jabatan) action('Hapus',() => {
          if (confirm('Hapus aturan khusus untuk '+skpd+'? Nama tambahan akan hilang dari saran. Aturan bawaan tetap berlaku.'))
            syncRules({action:'remove',skpd});
        });
      }
      action('Uji',() => {
        activatePanel('jabatan');
        $('skpd-test-input').value = skpd;
        $('skpd-test-form').requestSubmit();
      });
      li.append(copy,actions);
      list.append(li);
    }
    setText('rule-count',list.childElementCount+' dari '+items.length+' SKPD ditampilkan');
    setText('rule-badge',directory ? directory.rows.length+' aturan khusus' : 'Belum dimuat');
  }

  async function syncRules(change) {
    if (busy || (change && !directory?.editable)) return;
    busy = true;
    renderRules();
    showMessage('rule-message',change ? 'Menyimpan…' : 'Memuat daftar…',true);
    try {
      if (!change) {
        const response = await fetch('/skpd.json',{cache:'no-store'});
        const names = await response.json();
        if (!response.ok || !Array.isArray(names)) throw new Error('Daftar bawaan gagal dimuat.');
        baseNames = names;
      }
      const response = change ? await fetch('/api/admin/skpd/save',{
        method:'POST', credentials:'same-origin',
        headers:{'content-type':'application/json', accept:'application/json'},
        body:JSON.stringify({...change,revision:directory.revision})
      }) : await fetch('/api/skpd-rules',{credentials:'same-origin', cache:'no-store'});
      if (handleUnauthorized(response)) {
        directory = null;
        return;
      }
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Daftar gagal dimuat.');
      directory = result;
      clearEditor();
      $('skpd-test-result').hidden = true;
      if (change) find.value = '';
      showMessage('rule-message',!result.editable ? 'Penyimpanan belum aktif. Daftar hanya dapat dibaca.' :
        change ? (change.action === 'remove' ? 'Aturan khusus dihapus.' : 'Aturan tersimpan dan berlaku pada pemuatan register berikutnya.') : '',result.editable);
    } catch(error) {
      if (!change) directory = null;
      showMessage('rule-message',error.message);
    } finally {
      busy = false;
      renderRules();
    }
  }

  $('rule-editor').addEventListener('submit',event => {
    event.preventDefault();
    const skpd = ruleName.value.trim(), jabatan = leader.value.trim();
    if (!skpd || !jabatan) return showMessage('rule-message','Isi nama SKPD dan jabatan pimpinan.');
    const existing = directory?.rows.find(row => ruleKey(row.skpd) === ruleKey(skpd));
    if (existing && !confirm('Ganti jabatan untuk '+existing.skpd+' dari “'+existing.jabatan+'” menjadi “'+jabatan+'”?')) return;
    syncRules({action:'save',skpd,jabatan});
  });
  find.addEventListener('input',renderRules);
  $('cancel-rule').addEventListener('click',clearEditor);
  $('reload-rules').addEventListener('click',() => syncRules());

  function activatePanel(name) {
    document.querySelectorAll('[data-dashboard-tab]').forEach(button => {
      const active = button.dataset.dashboardTab === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-dashboard-panel]').forEach(panel => {
      panel.hidden = panel.dataset.dashboardPanel !== name;
    });
    if (name === 'titles') loadTitleRequests();
    if (name === 'skpd' && !directory) syncRules();
  }

  document.querySelectorAll('[data-dashboard-tab]').forEach(button => {
    button.addEventListener('click', () => activatePanel(button.dataset.dashboardTab));
  });
  document.querySelectorAll('[data-open-panel]').forEach(button => {
    button.addEventListener('click', () => activatePanel(button.dataset.openPanel));
  });


  function formatDate(value) {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
  }

  async function loadTitleRequests() {
    try {
      const response = await fetch('/api/admin/title-requests', { credentials: 'same-origin', cache: 'no-store' });
      if (handleUnauthorized(response)) return;
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message);
      const pending = $('title-queue-pending'), history = $('title-queue-history');
      pending.replaceChildren(); history.replaceChildren();
      if (!result.pending.length) pending.textContent = 'Tidak ada pengajuan yang menunggu.';
      if (!result.history.length) history.textContent = 'Belum ada keputusan.';
      for (const [items, container] of [[result.pending, pending], [result.history, history]]) {
        for (const item of items) {
          const card = document.createElement('article'); card.className = 'detail-card';
          const heading = document.createElement('strong');
          heading.textContent = 'Register ' + item.register + ' · ' + ({ pending:'Menunggu', approved:'Disetujui', rejected:'Ditolak', needs_review:'Perlu pemeriksaan', processing:'Sedang diproses', conflict:'Data berubah / gagal sebelum simpan', reconciled:'Diperiksa manual' }[item.status] || item.status);
          card.append(heading);
          const plan = item.plan || {};
          const identity = Array.isArray(plan.identity) ? plan.identity : [];
          const targets = Array.isArray(plan.targets) ? plan.targets : [];
          for (const [label, value] of [['Tanggal', formatDate(item.createdAt)], ['Asal dinas', identity[2] || '—'], ['Jenis PHD', identity[5] || '—'], ['Judul lama', plan.oldTitle || '—'], ['Judul baru', item.newTitle || '—'], ['Alasan', item.reason || '—'], ['SK SELESAI', plan.completed ? 'Ya — ' + (plan.completedTitle || '—') : 'Tidak tercatat'], ['Booking terkait', targets.filter(t => t.tab === 'BOOKING TANGGAL').map(t => 'Baris ' + t.rowNumber + ': ' + t.oldTitle).join(' | ') || 'Tidak ada'], ['ID', item.id], ['Catatan', item.error || '—']]) {
            const line = document.createElement('p'); line.textContent = label + ': ' + value; card.append(line);
          }
          if (item.status === 'pending') {
            for (const [decision, label] of [['approve','Setujui dan Simpan'], ['reject','Tolak']]) {
              const button = document.createElement('button'); button.type = 'button';
              button.className = decision === 'approve' ? 'primary-button' : 'secondary-button';
              button.textContent = label; button.disabled = decision === 'approve' && !result.writeEnabled;
              button.addEventListener('click', async () => {
                if (!window.confirm(label + ' pengajuan register ' + item.register + '?')) return;
                card.querySelectorAll('button').forEach(b => b.disabled = true);
                try {
                  const response = await fetch('/api/admin/title-requests/decide', { method:'POST', credentials:'same-origin', headers:{'content-type':'application/json'}, body:JSON.stringify({ id:item.id, decision }) });
                  if (handleUnauthorized(response)) return;
                  const outcome = await response.json();
                  showMessage('title-queue-message', outcome.message, outcome.success === true);
                  await loadTitleRequests();
                } catch (error) { showMessage('title-queue-message', error.message); }
              });
              card.append(button);
            }
          }
          if (['needs_review','processing'].includes(item.status)) {
            const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary-button';
            button.textContent = 'Tandai sudah diperiksa';
            button.addEventListener('click', async () => {
              if (!window.confirm('Pastikan seluruh judul dan riwayat di Spreadsheet sudah diperiksa secara manual. Lepaskan pengunci register?')) return;
              button.disabled = true;
              try {
                const response = await fetch('/api/admin/title-requests/resolve', {method:'POST',credentials:'same-origin',headers:{'content-type':'application/json'},body:JSON.stringify({id:item.id,confirmed:true})});
                if (handleUnauthorized(response)) return;
                const outcome = await response.json();
                showMessage('title-queue-message', outcome.message, outcome.success);
                await loadTitleRequests();
              } catch (error) { showMessage('title-queue-message', error.message); button.disabled = false; }
            });
            card.append(button);
          }
          if (container === history && !['pending','needs_review','processing'].includes(item.status)) {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'secondary-button';
            delBtn.textContent = 'Hapus Riwayat';
            delBtn.style.marginTop = '8px';
            delBtn.addEventListener('click', async () => {
              if (!window.confirm('Hapus tampilan riwayat keputusan untuk Register ' + item.register + '? Data pada Google Sheets tidak akan berubah.')) return;
              delBtn.disabled = true;
              try {
                const response = await fetch('/api/admin/title-requests/delete', {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ id: item.id })
                });
                if (handleUnauthorized(response)) return;
                const outcome = await response.json();
                showMessage('title-queue-message', outcome.message, outcome.success === true);
                await loadTitleRequests();
              } catch (error) {
                showMessage('title-queue-message', error.message || 'Riwayat gagal dihapus.');
                delBtn.disabled = false;
              }
            });
            card.append(delBtn);
          }
          container.append(card);
        }
      }
    } catch (error) { showMessage('title-queue-message', error.message || 'Pengajuan tidak dapat dimuat.'); }
  }
  $('refresh-title-requests').addEventListener('click', loadTitleRequests);

  async function loadTemplateHistory() {
    const body = $('template-history-rows');
    body.replaceChildren();
    const loading = document.createElement('tr');
    const loadingCell = document.createElement('td');
    loadingCell.colSpan = 5;
    loadingCell.textContent = 'Memuat riwayat template…';
    loading.append(loadingCell);
    body.append(loading);
    try {
      const response = await fetch('/api/admin/template/history', {
        method: 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: { accept: 'application/json' }
      });
      if (handleUnauthorized(response)) return;
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Riwayat template tidak dapat dimuat.');
      body.replaceChildren();
      for (const version of result.versions || []) {
        const row = document.createElement('tr');
        const fileCell = document.createElement('td');
        const fileName = document.createElement('strong');
        fileName.textContent = version.filename || 'NOTA_DINAS.rtf';
        const versionId = document.createElement('small');
        versionId.className = 'history-version-id';
        versionId.textContent = version.id;
        fileCell.append(fileName, versionId);

        const dateCell = document.createElement('td');
        dateCell.textContent = formatDate(version.createdAt);
        const sizeCell = document.createElement('td');
        sizeCell.textContent = formatBytes(version.sizeBytes);
        const statusCell = document.createElement('td');
        statusCell.textContent = version.status || 'Tersimpan';
        const actionCell = document.createElement('td');
        if (!version.isActive && (version.canRestore || version.kind === 'uploaded')) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'history-action-button';
          button.dataset.templateAction = version.canRestore ? 'restore' : 'activate';
          button.dataset.templateId = version.id;
          button.textContent = version.canRestore ? 'Pulihkan' : 'Aktifkan';
          actionCell.append(button);
        } else if (version.isActive) {
          const activeLabel = document.createElement('span');
          activeLabel.className = 'active-version-label';
          activeLabel.textContent = 'Versi aktif';
          actionCell.append(activeLabel);
        } else {
          actionCell.textContent = '—';
        }
        row.append(fileCell, dateCell, sizeCell, statusCell, actionCell);
        body.append(row);
      }
      if (!body.children.length) {
        const row = document.createElement('tr');
        const cell = document.createElement('td');
        cell.colSpan = 5;
        cell.textContent = 'Belum ada riwayat template.';
        row.append(cell);
        body.append(row);
      }
      $('upload-template-button').disabled = !result.storageConfigured || !validatedTemplateContent;
      if (!result.storageConfigured) {
        $('upload-template-button').disabled = true;
      }
    } catch (error) {
      body.replaceChildren();
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 5;
      cell.textContent = error.message || 'Riwayat template tidak dapat dimuat.';
      row.append(cell);
      body.append(row);
    }
  }

  async function checkSession() {
    try {
      const response = await fetch('/api/admin/session', {
        method: 'GET', credentials: 'same-origin', cache: 'no-store',
        headers: { accept: 'application/json' }
      });
      const result = await response.json();
      const authenticated = response.ok && result.authenticated === true;
      showAuthenticated(authenticated);
      if (authenticated) await loadDashboard();
    } catch {
      showAuthenticated(false);
    }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!form.reportValidity()) return;
    loginButton.disabled = true;
    loginButton.textContent = 'Memeriksa password…';
    showMessage('login-message', '');
    try {
      const response = await fetch('/api/admin/login', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ password: password.value.trim() })
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Login gagal.');
      showAuthenticated(true);
      activatePanel('overview');
      await loadDashboard();
    } catch (error) {
      showMessage('login-message', error.message || 'Login gagal. Periksa password dan coba kembali.');
      password.focus();
      password.select();
    } finally {
      loginButton.disabled = false;
      loginButton.textContent = 'Masuk ke Pengaturan';
    }
  });

  $('toggle-password').addEventListener('click', () => {
    const visible = password.type === 'text';
    password.type = visible ? 'password' : 'text';
    $('toggle-password').textContent = visible ? 'Lihat' : 'Sembunyikan';
    $('toggle-password').setAttribute('aria-label', visible ? 'Tampilkan password' : 'Sembunyikan password');
  });

  $('template-file').addEventListener('change', () => {
    validatedTemplateContent = null;
    validatedTemplateFilename = '';
    $('upload-template-button').hidden = true;
    $('upload-template-button').disabled = true;
    showMessage('template-validation-result', '');
    showMessage('template-upload-result', '');
  });

  $('template-validate-form').addEventListener('submit', async event => {
    event.preventDefault();
    const file = $('template-file').files[0];
    if (!file) return;
    const button = $('validate-template-button');
    button.disabled = true;
    button.textContent = 'Memvalidasi…';
    validatedTemplateContent = null;
    $('upload-template-button').hidden = true;
    $('upload-template-button').disabled = true;
    showMessage('template-validation-result', '');
    try {
      if (!file.name.toLowerCase().endsWith('.rtf')) throw new Error('File harus memiliki ekstensi .rtf.');
      if (file.size > 10 * 1024 * 1024) throw new Error('Ukuran file melebihi batas 10 MB.');
      const content = await file.text();
      const response = await fetch('/api/admin/template/validate', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ filename: file.name, content })
      });
      if (handleUnauthorized(response)) return;
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Validasi gagal.');
      const validation = result.validation;
      const details = validation.errors.length ? validation.errors.join(' ') : 'Seluruh placeholder wajib ditemukan dan struktur RTF seimbang.';
      showMessage('template-validation-result', (validation.valid ? 'VALID — ' : 'BELUM VALID — ') + details + ' Template aktif belum berubah.', validation.valid);
      if (validation.valid) {
        validatedTemplateContent = content;
        validatedTemplateFilename = file.name;
        $('upload-template-button').hidden = false;
        $('upload-template-button').disabled = !dashboardData?.system?.templateStorageConfigured;
        showMessage('template-upload-result', dashboardData?.system?.templateStorageConfigured
          ? 'File lolos validasi. Simpan sebagai kandidat jika ingin menambahkannya ke riwayat.'
          : 'File lolos validasi, tetapi penyimpanan belum tersedia karena binding Cloudflare Workers KV belum dikonfigurasi.', false);
      }
    } catch (error) {
      showMessage('template-validation-result', error.message || 'File tidak dapat divalidasi.');
    } finally {
      button.disabled = false;
      button.textContent = 'Validasi Template';
    }
  });

  $('upload-template-button').addEventListener('click', async () => {
    if (!validatedTemplateContent || !validatedTemplateFilename) return;
    const button = $('upload-template-button');
    button.disabled = true;
    button.textContent = 'Menyimpan kandidat…';
    showMessage('template-upload-result', '');
    try {
      const response = await fetch('/api/admin/template/upload', {
        method: 'POST', credentials: 'same-origin',
        headers: {
          'content-type': 'application/rtf',
          'x-template-filename': encodeURIComponent(validatedTemplateFilename),
          accept: 'application/json'
        },
        body: validatedTemplateContent
      });
      if (handleUnauthorized(response)) return;
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Template tidak dapat disimpan.');
      showMessage('template-upload-result', result.message, true);
      validatedTemplateContent = null;
      validatedTemplateFilename = '';
      $('template-file').value = '';
      $('upload-template-button').hidden = true;
      await loadTemplateHistory();
    } catch (error) {
      showMessage('template-upload-result', error.message || 'Template tidak dapat disimpan.');
    } finally {
      button.disabled = !validatedTemplateContent || !dashboardData?.system?.templateStorageConfigured;
      button.textContent = 'Simpan sebagai Kandidat di KV';
    }
  });

  $('refresh-template-history').addEventListener('click', loadTemplateHistory);

  $('template-history-rows').addEventListener('click', async event => {
    const button = event.target.closest('[data-template-action]');
    if (!button) return;
    const action = button.dataset.templateAction;
    const id = button.dataset.templateId;
    if (!id) return;
    const restore = action === 'restore';
    const prompt = restore
      ? 'Pulihkan versi template sebelumnya? Versi aktif saat ini tetap tersimpan dalam riwayat.'
      : 'Aktifkan kandidat template ini? Pencetakan berikutnya akan menggunakan versi tersebut.';
    if (!window.confirm(prompt)) return;
    button.disabled = true;
    button.textContent = 'Memproses…';
    try {
      const response = await fetch('/api/admin/template/' + (restore ? 'restore' : 'activate'), {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ id })
      });
      if (handleUnauthorized(response)) return;
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Versi template tidak dapat diproses.');
      showMessage('template-upload-result', result.message, true);
      await loadDashboard();
    } catch (error) {
      showMessage('template-upload-result', error.message || 'Versi template tidak dapat diproses.');
      button.disabled = false;
      button.textContent = restore ? 'Pulihkan' : 'Aktifkan';
    }
  });

  $('skpd-test-form').addEventListener('submit', async event => {
    event.preventDefault();
    const input = $('skpd-test-input');
    const button = $('test-mapping-button');
    button.disabled = true;
    button.textContent = 'Memeriksa…';
    $('skpd-test-result').hidden = true;
    try {
      const response = await fetch('/api/admin/skpd/preview', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ skpd: input.value.trim() })
      });
      if (handleUnauthorized(response)) return;
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Pemetaan tidak dapat diperiksa.');
      setText('skpd-test-value', result.value || 'Belum ada aturan otomatis');
      setText('skpd-test-note', result.note + (result.needsManual ? ' Isian harus diperiksa dan dilengkapi secara manual.' : ''));
      $('skpd-test-result').hidden = false;
    } catch (error) {
      setText('skpd-test-value', 'Gagal memeriksa');
      setText('skpd-test-note', error.message || 'Terjadi kesalahan.');
      $('skpd-test-result').hidden = false;
    } finally {
      button.disabled = false;
      button.textContent = 'Uji Pemetaan';
    }
  });

  $('logout-button').addEventListener('click', async () => {
    const button = $('logout-button');
    button.disabled = true;
    try {
      const response = await fetch('/api/admin/logout', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: '{}'
      });
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Logout gagal.');
      showAuthenticated(false);
      showMessage('login-message', 'Anda telah keluar dari Pengaturan.', true);
    } catch (error) {
      showMessage('session-message', error.message || 'Logout gagal.');
    } finally {
      button.disabled = false;
    }
  });

  checkSession();
})();
