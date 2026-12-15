(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('login-form');
  const password = $('admin-password');
  const loginButton = $('login-button');
  const loginPanel = $('login-panel');
  const adminPanel = $('admin-panel');
  let dashboardData = null;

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
    if (authenticated) password.value = '';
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
      ? 'Sesi administrator aktif. Penyimpanan permanen judul tersedia pada konfigurasi Worker.'
      : 'Sesi administrator aktif. Penyimpanan permanen judul masih dikunci pada konfigurasi Worker.';
    showMessage('session-message', writeMessage, true);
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
    } catch (error) {
      showMessage('session-message', error.message || 'Dashboard tidak dapat dimuat.');
    }
  }

  function activatePanel(name) {
    document.querySelectorAll('[data-dashboard-tab]').forEach(button => {
      const active = button.dataset.dashboardTab === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('[data-dashboard-panel]').forEach(panel => {
      panel.hidden = panel.dataset.dashboardPanel !== name;
    });
  }

  document.querySelectorAll('[data-dashboard-tab]').forEach(button => {
    button.addEventListener('click', () => activatePanel(button.dataset.dashboardTab));
  });
  document.querySelectorAll('[data-open-panel]').forEach(button => {
    button.addEventListener('click', () => activatePanel(button.dataset.openPanel));
  });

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

  $('template-validate-form').addEventListener('submit', async event => {
    event.preventDefault();
    const file = $('template-file').files[0];
    if (!file) return;
    const button = $('validate-template-button');
    button.disabled = true;
    button.textContent = 'Memvalidasi…';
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
      const result = await response.json();
      if (!response.ok || !result.success) throw new Error(result.message || 'Validasi gagal.');
      const validation = result.validation;
      const details = validation.errors.length ? validation.errors.join(' ') : 'Seluruh placeholder wajib ditemukan dan struktur RTF seimbang.';
      const notSaved = ' File ini hanya diperiksa; template aktif tidak berubah.';
      showMessage('template-validation-result', (validation.valid ? 'VALID — ' : 'BELUM VALID — ') + details + notSaved, validation.valid);
    } catch (error) {
      showMessage('template-validation-result', error.message || 'File tidak dapat divalidasi.');
    } finally {
      button.disabled = false;
      button.textContent = 'Validasi Template';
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
