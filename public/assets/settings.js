(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const form = $('login-form');
  const password = $('admin-password');
  const loginButton = $('login-button');
  const loginPanel = $('login-panel');
  const adminPanel = $('admin-panel');

  function showMessage(id, message, success = false) {
    const el = $(id);
    el.textContent = message;
    el.hidden = !message;
    el.classList.toggle('success', success);
  }

  function showAuthenticated(authenticated) {
    loginPanel.hidden = authenticated;
    adminPanel.hidden = !authenticated;
    if (authenticated) password.value = '';
  }

  async function updateAdminStatus() {
    try {
      const response = await fetch('/api/health', { credentials: 'same-origin', cache: 'no-store' });
      const health = response.ok ? await response.json() : {};
      const message = health.titleWriteEnabled
        ? 'Sesi administrator aktif. Penyimpanan judul permanen tersedia pada halaman Cetak.'
        : 'Sesi administrator aktif. Penyimpanan permanen judul masih dikunci pada konfigurasi Worker.';
      showMessage('session-message', message, true);
    } catch {
      showMessage('session-message', 'Sesi administrator aktif, tetapi status fitur simpan belum dapat diperiksa.');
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
      if (authenticated) await updateAdminStatus();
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
      await updateAdminStatus();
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
