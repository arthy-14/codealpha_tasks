/**
 * FreshMart User Authentication Page Controller (Login & Registration)
 */

document.addEventListener('DOMContentLoaded', () => {
  const loginTabBtn = document.getElementById('loginTabBtn');
  const registerTabBtn = document.getElementById('registerTabBtn');
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  const authAlert = document.getElementById('authAlert');

  function sanitizeRedirectTarget(raw) {
    if (!raw || typeof raw !== 'string') return '/index.html';
    const trimmed = raw.trim();
    if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
      return '/index.html';
    }
    try {
      const parsed = new URL(trimmed, window.location.origin);
      if (parsed.origin !== window.location.origin) {
        return '/index.html';
      }
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    } catch {
      return '/index.html';
    }
  }

  const params = new URLSearchParams(window.location.search);
  const redirectTarget = sanitizeRedirectTarget(params.get('redirect'));

  if (FreshMart.isLoggedIn()) {
    window.location.href = redirectTarget;
    return;
  }

  function showAlert(message, type = 'error') {
    authAlert.className = `alert alert-${type}`;
    authAlert.textContent = message;
    authAlert.style.display = 'block';
  }

  function hideAlert() {
    authAlert.style.display = 'none';
  }

  function switchMode(mode) {
    hideAlert();
    if (mode === 'register') {
      registerTabBtn.classList.add('active');
      loginTabBtn.classList.remove('active');
      registerForm.style.display = 'block';
      loginForm.style.display = 'none';
    } else {
      loginTabBtn.classList.add('active');
      registerTabBtn.classList.remove('active');
      loginForm.style.display = 'block';
      registerForm.style.display = 'none';
    }
  }

  loginTabBtn.addEventListener('click', () => switchMode('login'));
  registerTabBtn.addEventListener('click', () => switchMode('register'));

  if (params.get('mode') === 'register') {
    switchMode('register');
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();

    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;

    try {
      const data = await FreshMart.request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password })
      });
      FreshMart.setSession(data.token, data.user);
      await Promise.all([
        FreshMart.syncGuestCartToAccount(),
        FreshMart.syncGuestWishlistToAccount()
      ]);
      FreshMart.showToast(`Welcome back, ${data.user.name}!`);
      window.location.href =
        data.user.role === 'admin' && !params.get('redirect') ? '/admin.html' : redirectTarget;
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    hideAlert();

    const name = document.getElementById('regName').value.trim();
    const email = document.getElementById('regEmail').value.trim();
    const password = document.getElementById('regPassword').value;
    const confirm = document.getElementById('regConfirm').value;

    if (password !== confirm) {
      showAlert('Passwords do not match. Please re-enter them.', 'error');
      return;
    }

    try {
      const data = await FreshMart.request('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ name, email, password })
      });
      FreshMart.setSession(data.token, data.user);
      await Promise.all([
        FreshMart.syncGuestCartToAccount(),
        FreshMart.syncGuestWishlistToAccount()
      ]);
      FreshMart.showToast(`Welcome to FreshMart, ${data.user.name}!`);
      window.location.href = redirectTarget;
    } catch (err) {
      showAlert(err.message, 'error');
    }
  });
});
