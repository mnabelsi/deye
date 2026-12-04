import { api } from '../api.js';
import { $ } from '../util.js';

export function renderLogin(onSuccess) {
  document.title = 'Sign in · Deye Monitor';
  $('#app').innerHTML = `
    <main class="login-wrap">
      <div class="login-card">
        <div class="login-brand"><img src="/img/icon.svg" alt="">Deye Monitor</div>
        <h1>Sign in</h1>
        <p class="muted">Your solar, battery and grid, on your own server.</p>
        <form id="login-form" novalidate>
          <label class="field">Username
            <input type="text" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
          </label>
          <label class="field">Password
            <input type="password" name="password" autocomplete="current-password" required>
          </label>
          <label class="check"><input type="checkbox" name="remember" checked> Keep me signed in for 30 days</label>
          <div class="form-error" id="login-error" role="alert"></div>
          <button class="btn primary" type="submit">Sign in</button>
        </form>
      </div>
    </main>`;

  const form = $('#login-form');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    const err = $('#login-error');
    err.textContent = '';
    if (!form.username.value.trim() || !form.password.value) {
      err.textContent = 'Enter your username and password.';
      return;
    }
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner sm"></span> Signing in…';
    try {
      const { user } = await api.post('/api/auth/login', {
        username: form.username.value,
        password: form.password.value,
        remember: form.remember.checked,
      });
      await onSuccess(user);
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
      btn.textContent = 'Sign in';
    }
  };
}
