/**
 * FreshMart Secure Admin Login Controller
 * - Validates administrator credentials strictly via backend /api/admin/login
 * - Supports email or username + Show/Hide password toggle
 * - Redirects verified administrators to /admin.html
 */

document.addEventListener('DOMContentLoaded', async () => {
  const loginForm = document.getElementById('adminLoginForm');
  const identifierInput = document.getElementById('adminIdentifier');
  const passwordInput = document.getElementById('adminPassInput');
  const togglePassBtn = document.getElementById('toggleAdminPassBtn');
  const eyeShowIcon = document.getElementById('eyeShowIcon');
  const eyeHideIcon = document.getElementById('eyeHideIcon');
  const loginBtn = document.getElementById('adminLoginBtn');
  const alertEl = document.getElementById('adminLoginAlert');
  const noticeEl = document.getElementById('adminLoginNotice');

  function showNotice(message, type = 'info') {
    if (!noticeEl || !message) return;
    noticeEl.className = `alert alert-${type}`;
    noticeEl.textContent = message;
    noticeEl.style.display = 'block';
  }

  function showError(message) {
    if (!alertEl) return;
    alertEl.className = 'alert alert-error';
    alertEl.textContent = message;
    alertEl.style.display = 'block';
  }

  function hideError() {
    if (alertEl) alertEl.style.display = 'none';
  }

  // Verify if user is already an authenticated admin on the server
  if (FreshMart.isAdmin()) {
    try {
      await FreshMart.request('/api/admin/verify');
      window.location.replace('/admin.html');
      return;
    } catch {
      FreshMart.clearSession();
    }
  }

  // Inform non-admin or redirected visitors why access was denied
  const params = new URLSearchParams(window.location.search);
  const reason = params.get('reason');
  const currentUser = FreshMart.getUser();

  if (FreshMart.isLoggedIn() && currentUser && currentUser.role !== 'admin') {
    showNotice(
      `Signed in as customer (${currentUser.email}). Administrator privileges are required to access the Admin Dashboard.`,
      'error'
    );
  } else if (params.get('logged_out') === '1') {
    showNotice('You have signed out of the Admin Dashboard.', 'success');
  } else if (reason === 'auth_required') {
    showNotice('Please sign in with an administrator account to access the Admin Dashboard.', 'error');
  } else if (reason === 'forbidden' || reason === 'unauthorized') {
    showNotice('Access denied: only authorized FreshMart administrators can open that page.', 'error');
  }

  // Show / Hide Password Toggle
  if (togglePassBtn && passwordInput) {
    togglePassBtn.addEventListener('click', () => {
      const reveal = passwordInput.type === 'password';
      passwordInput.type = reveal ? 'text' : 'password';
      togglePassBtn.setAttribute('aria-pressed', reveal ? 'true' : 'false');
      togglePassBtn.setAttribute('aria-label', reveal ? 'Hide password' : 'Show password');
      if (eyeShowIcon) eyeShowIcon.style.display = reveal ? 'none' : 'block';
      if (eyeHideIcon) eyeHideIcon.style.display = reveal ? 'block' : 'none';
      passwordInput.focus();
    });
  }

  loginForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideError();

    const identifier = identifierInput.value.trim();
    const password = passwordInput.value;
    if (!identifier || !password) {
      showError('Please enter both your administrator email/username and password.');
      return;
    }

    loginBtn.disabled = true;
    loginBtn.textContent = 'Verifying...';

    try {
      const res = await FreshMart.request('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, email: identifier, password })
      });

      if (!res || !res.token || !res.user || res.user.role !== 'admin') {
        throw new Error('Access denied. Administrator privileges required.');
      }

      FreshMart.setSession(res.token, res.user);
      FreshMart.showToast(`Signed in as ${res.user.name}`);
      window.location.replace('/admin.html');
    } catch (err) {
      showError(err.message || 'Invalid administrator credentials.');
      loginBtn.disabled = false;
      loginBtn.textContent = 'Sign In to Admin Dashboard';
    }
  });
});
