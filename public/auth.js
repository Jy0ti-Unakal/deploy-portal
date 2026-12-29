(() => {
  const P = {
    mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><polyline points="3 7 12 13 21 7"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    eye: '<path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeoff: '<path d="M17.9 17.9A10.9 10.9 0 0 1 12 19C5 19 1 12 1 12a18.5 18.5 0 0 1 5.1-5.9M9.9 5.1A10.6 10.6 0 0 1 12 5c7 0 11 7 11 7a18.6 18.6 0 0 1-2.2 3.2M1 1l22 22"/>',
    login: '<path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/>',
    rocket: '<path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/>',
    cloud: '<polyline points="16 16 12 12 8 16"/><line x1="12" y1="12" x2="12" y2="21"/><path d="M20.39 18.39A5 5 0 0 0 18 9h-1.26A8 8 0 1 0 3 16.3"/>',
    cube: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  };
  const svg = (k, s = 20) =>
    `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[k]}</svg>`;
  const $ = (id) => document.getElementById(id);
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // ---- shared page shell (top bar and hero) ----
  if ($('top')) $('top').innerHTML = `${svg('cloud', 34)}<span>Self-Service Deployment Portal</span>`;
  if ($('hero')) $('hero').innerHTML = `
    <h1>Self-Service<span>Deployment Portal</span></h1>
    <p>Deploy your applications with ease.</p>
    <div class="rule"></div>
    <svg class="art" viewBox="0 0 440 290" aria-hidden="true">
      <defs><radialGradient id="g"><stop offset="0" stop-color="#3b82f6" stop-opacity=".55"/><stop offset="1" stop-color="#3b82f6" stop-opacity="0"/></radialGradient></defs>
      <ellipse cx="220" cy="248" rx="190" ry="26" fill="url(#g)"/>
      <rect x="110" y="34" width="220" height="165" rx="16" fill="#0b1740" stroke="#3b82f6" stroke-opacity=".6"/>
      <g transform="translate(166 62) scale(4.5)" fill="none" stroke="#60a5fa" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round">${P.cloud}</g>
      <rect x="24" y="70" width="70" height="70" rx="14" fill="#0b1740" stroke="#3b82f6" stroke-opacity=".5"/>
      <text x="59" y="114" text-anchor="middle" fill="#60a5fa" font-size="24" font-family="monospace">&lt;/&gt;</text>
      <rect x="346" y="50" width="70" height="70" rx="14" fill="#0b1740" stroke="#3b82f6" stroke-opacity=".5"/>
      <g transform="translate(364 68) scale(1.5)" fill="none" stroke="#60a5fa" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${P.cube}</g>
      <rect x="352" y="140" width="70" height="70" rx="14" fill="#0b1740" stroke="#3b82f6" stroke-opacity=".5"/>
      <g transform="translate(370 158) scale(1.5)" fill="none" stroke="#60a5fa" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${P.rocket}</g>
    </svg>`;
  document.querySelectorAll('[data-ico]').forEach((el) => {
    el.innerHTML = svg(el.dataset.ico, el.classList.contains('big') ? 46 : 20);
  });

  // ---- fields: icon, show/hide toggle, hint line ----
  document.querySelectorAll('.field').forEach((f) => {
    const input = f.querySelector('input');
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.innerHTML = svg(f.dataset.icon);
    f.prepend(ico);
    if (input.type === 'password') {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'eye'; b.setAttribute('aria-label', 'Show or hide password');
      b.innerHTML = svg('eye');
      b.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        b.innerHTML = svg(show ? 'eyeoff' : 'eye');
      });
      f.append(b);
    }
    const hint = document.createElement('div');
    hint.className = 'hint'; hint.hidden = true;
    f.insertAdjacentElement('afterend', hint);
    input._hint = hint;
    input.addEventListener('input', () => fieldErr(input, ''));
  });

  function fieldErr(input, msg) {
    input._hint.textContent = msg;
    input._hint.hidden = !msg;
    input.closest('.field').classList.toggle('invalid', !!msg);
  }
  function alertBox(type, text, link) {
    const a = $('alert');
    a.className = 'alert show ' + type;
    a.textContent = text;
    if (link) {
      a.append(' ');
      const l = document.createElement('a');
      l.href = link.href; l.textContent = link.label;
      a.append(l);
    }
  }
  const clearAlert = () => { $('alert').className = 'alert'; };
  async function post(url, body) {
    const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) };
  }
  function busy(form, on) {
    const b = form.querySelector('.btn');
    b.disabled = on; b.classList.toggle('loading', on);
    form.dataset.busy = on ? '1' : '';
  }
  // runs a form: validate(), then send(); blocks double submits
  function wire(form, validate, send) {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (form.dataset.busy) return;
      clearAlert();
      if (!validate()) return;
      busy(form, true);
      try { await send(); }
      catch { alertBox('err', 'Could not reach the server. Please try again.'); }
      finally { busy(form, false); }
    });
  }
  const checkEmail = (input) => {
    const v = input.value.trim();
    if (!v) return fieldErr(input, 'Email is required.'), false;
    if (!EMAIL_RE.test(v)) return fieldErr(input, 'Enter a valid email address.'), false;
    return true;
  };
  const checkPassword = (input, min = 1) => {
    if (!input.value) return fieldErr(input, 'Password is required.'), false;
    if (input.value.length < min) return fieldErr(input, 'Use at least 8 characters.'), false;
    return true;
  };
  const q = new URLSearchParams(location.search);

  // ---- Sign in ----
  const login = $('login-form');
  if (login) {
    if (q.get('registered')) alertBox('ok', 'Account created. Sign in to continue.');
    if (q.get('reset')) {
      const notice = q.get('notice');
      const detail = notice === 'email'
        ? ' A security notice was emailed to your account address.'
        : notice === 'terminal'
          ? ' SMTP is not configured; the notice was printed in the server terminal.'
          : notice === 'none' || notice === 'failed'
            ? ' The password changed, but the security notice could not be emailed. Configure SMTP to enable email notices.'
            : '';
      alertBox('ok', 'Password updated. Sign in with your new password.' + detail);
    }
    if (q.get('email')) $('email').value = q.get('email');
    fetch('/api/auth/me').then((r) => { if (r.ok) location.href = '/'; }).catch(() => {});
    wire(login,
      () => [checkEmail($('email')), checkPassword($('password'))].every(Boolean),
      async () => {
        const email = $('email').value.trim();
        const r = await post('/api/auth/login', { email, password: $('password').value, remember: $('remember').checked });
        if (r.ok) return (location.href = '/');
        if (r.data.code === 'NO_ACCOUNT') {
          return alertBox('err', r.data.error, { href: 'register.html?email=' + encodeURIComponent(email), label: 'Create account' });
        }
        alertBox('err', r.data.error || 'Sign in failed.');
      });
  }

  // ---- Register ----
  const reg = $('register-form');
  if (reg) {
    if (q.get('email')) $('email').value = q.get('email');
    wire(reg,
      () => {
        const name = $('full_name');
        let ok = true;
        if (name.value.trim().length < 2) { fieldErr(name, 'Enter your full name.'); ok = false; }
        ok = checkEmail($('email')) && ok;
        ok = checkPassword($('password'), 8) && ok;
        if ($('confirm_password').value !== $('password').value) { fieldErr($('confirm_password'), 'Passwords do not match.'); ok = false; }
        return ok;
      },
      async () => {
        const r = await post('/api/auth/register', {
          full_name: $('full_name').value.trim(), email: $('email').value.trim(),
          password: $('password').value, confirm_password: $('confirm_password').value,
        });
        if (r.ok) return (location.href = 'login.html?registered=1&email=' + encodeURIComponent($('email').value.trim()));
        alertBox('err', r.data.error || 'Registration failed.');
      });
  }

  // ---- Forgot password ----
  const forgot = $('forgot-form');
  if (forgot) {
    wire(forgot,
      () => checkEmail($('email')),
      async () => {
        const r = await post('/api/auth/forgot', { email: $('email').value.trim() });
        alertBox(r.ok ? 'ok' : 'err', r.data.message || r.data.error || 'Request failed.');
      });
  }

  // ---- Reset password ----
  const reset = $('reset-form');
  if (reset) {
    const token = q.get('token') || '';
    if (!token) alertBox('err', 'This reset link is missing its token. Request a new one.', { href: 'forgot.html', label: 'Forgot password' });
    wire(reset,
      () => {
        let ok = checkPassword($('password'), 8);
        if ($('confirm_password').value !== $('password').value) { fieldErr($('confirm_password'), 'Passwords do not match.'); ok = false; }
        return ok && !!token;
      },
      async () => {
        const r = await post('/api/auth/reset', { token, password: $('password').value, confirm_password: $('confirm_password').value });
        if (r.ok) {
          const query = new URLSearchParams({ reset: '1', notice: r.data.notification || 'failed' });
          return (location.href = 'login.html?' + query.toString());
        }
        alertBox('err', r.data.error || 'Reset failed.');
      });
  }

  // ---- Confirm email change ----
  const verify = $('verify-form');
  if (verify) {
    const token = q.get('token') || '';
    if (!token) alertBox('err', 'This verification link is missing its token. Request a new one from Account settings.');
    wire(verify,
      () => !!token,
      async () => {
        const r = await post('/api/account/email/confirm', { token });
        if (r.ok) {
          verify.hidden = true;
          return alertBox('ok', 'Email confirmed. Your account email is now ' + r.data.email + '.', { href: 'login.html', label: 'Go to sign in' });
        }
        alertBox('err', r.data.error || 'Verification failed.');
      });
  }
})();