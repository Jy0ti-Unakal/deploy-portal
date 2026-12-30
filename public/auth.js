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
    clone: '<circle cx="6" cy="12" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M8 12h4a4 4 0 0 0 4-4"/><path d="M8 12h4a4 4 0 0 1 4 4"/>',
    build: '<path d="m14.7 6.3 3 3"/><path d="M5 21a2 2 0 0 1-2-2l9-9"/><path d="m14 4 6 6-4 4-6-6z"/><path d="m3 3 5 5"/>',
    check: '<path d="m5 12 4 4L19 6"/><circle cx="12" cy="12" r="10"/>',
    live: '<path d="M12 2v4"/><path d="M12 18v4"/><path d="m4.93 4.93 2.83 2.83"/><path d="m16.24 16.24 2.83 2.83"/><path d="M2 12h4"/><path d="M18 12h4"/><path d="m4.93 19.07 2.83-2.83"/><path d="m16.24 7.76 2.83-2.83"/><circle cx="12" cy="12" r="4"/>',
  };
  const svg = (k, s = 20) =>
    `<svg viewBox="0 0 24 24" width="${s}" height="${s}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[k]}</svg>`;
  const $ = (id) => document.getElementById(id);
  const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const authMain = document.querySelector('.auth-main');
  if (authMain) {
    const toolbar = document.createElement('div');
    toolbar.className = 'auth-toolbar';
    const mobileBrand = authMain.querySelector('.mobile-brand');
    if (mobileBrand) toolbar.append(mobileBrand);
    const themeToggle = document.createElement('button');
    themeToggle.type = 'button';
    themeToggle.className = 'theme-toggle';
    themeToggle.dataset.themeToggle = '';
    themeToggle.setAttribute('aria-label', 'Switch to dark theme');
    themeToggle.setAttribute('title', 'Switch to dark theme');
    themeToggle.setAttribute('aria-pressed', 'false');
    toolbar.append(themeToggle);
    authMain.prepend(toolbar);
  }

  // ---- shared page shell ----
  if ($('top')) {
    $('top').innerHTML = `${svg('cloud', 24)}<span>Deployment Portal</span>`;
    $('top').setAttribute('aria-label', 'Deployment Portal home');
  }
  if ($('hero')) $('hero').innerHTML = `
    <div class="hero-inner">
      <a class="brand-lockup" href="login.html" aria-label="Deployment Portal home">
        <span class="brand-mark">${svg('cloud', 24)}</span>
        <span>Deployment Portal</span>
      </a>
      <p class="eyebrow">FROM REPOSITORY TO RUNNING APP</p>
      <h2>Welcome to the<br />Deployment Portal</h2>
      <p class="hero-copy">Paste a repo. We build it, give it a database, and ship it.</p>
      <div class="pipeline" role="img" aria-label="Release pipeline: Clone, Build, Health check, Live">
        <div class="pipeline-track" aria-hidden="true"></div>
        <div class="pipeline-step"><span class="pipeline-icon">${svg('clone', 20)}</span><span class="pipeline-name">Clone</span></div>
        <div class="pipeline-step"><span class="pipeline-icon">${svg('build', 20)}</span><span class="pipeline-name">Build</span></div>
        <div class="pipeline-step"><span class="pipeline-icon">${svg('check', 20)}</span><span class="pipeline-name">Health check</span></div>
        <div class="pipeline-step"><span class="pipeline-icon">${svg('live', 20)}</span><span class="pipeline-name">Live</span></div>
      </div>
      <p class="hero-foot">A clear path from source code to deployment.</p>
    </div>`;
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
      b.type = 'button'; b.className = 'eye'; b.setAttribute('aria-label', 'Show password');
      b.setAttribute('aria-pressed', 'false');
      b.innerHTML = svg('eye');
      b.addEventListener('click', () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        b.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
        b.setAttribute('aria-pressed', String(show));
        b.innerHTML = svg(show ? 'eyeoff' : 'eye');
      });
      f.append(b);
    }
    const hint = document.createElement('div');
    hint.className = 'hint'; hint.hidden = true;
    hint.id = `${input.id}-hint`;
    hint.setAttribute('aria-live', 'polite');
    f.insertAdjacentElement('afterend', hint);
    input._hint = hint;
    input.setAttribute('aria-describedby', hint.id);
    input.addEventListener('input', () => fieldErr(input, ''));
  });

  function fieldErr(input, msg) {
    input._hint.textContent = msg;
    input._hint.hidden = !msg;
    input.setAttribute('aria-invalid', String(!!msg));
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
  const switcher = $('auth-switcher');

  if (switcher) {
    const signInForm = $('signin-form');
    const signUpForm = $('signup-form');
    const signInEmail = $('signin-email');
    const signUpEmail = $('signup-email');
    const signInTab = $('auth-tab-signin');
    const signUpTab = $('auth-tab-signup');
    const tabs = [signInTab, signUpTab];
    let activeMode = '';

    function setMode(mode, push = false) {
      const nextMode = mode === 'signup' ? 'signup' : 'signin';
      if (push && nextMode !== activeMode) {
        history.pushState(null, '', `${location.pathname}${location.search}#${nextMode}`);
      }
      activeMode = nextMode;
      const signingUp = nextMode === 'signup';
      signInForm.hidden = signingUp;
      signUpForm.hidden = !signingUp;
      signInTab.setAttribute('aria-selected', String(!signingUp));
      signUpTab.setAttribute('aria-selected', String(signingUp));
      signInTab.tabIndex = signingUp ? -1 : 0;
      signUpTab.tabIndex = signingUp ? 0 : -1;
      $('auth-eyebrow').textContent = signingUp ? 'GET STARTED' : 'WELCOME BACK';
      $('auth-title').textContent = signingUp ? 'Create your account' : 'Sign in';
      $('auth-subtitle').textContent = signingUp
        ? 'Deploy your applications with ease.'
        : 'Continue to your deployment account.';
      $('auth-icon').innerHTML = svg(signingUp ? 'user' : 'lock', 46);
      document.title = `${signingUp ? 'Create account' : 'Sign in'} - Deployment Portal`;
    }

    function showNoAccount(message, email) {
      alertBox('err', message || "You don't have a deployment account yet. Create one to get started.");
      const action = document.createElement('button');
      action.className = 'alert-action';
      action.type = 'button';
      action.textContent = 'Create account';
      action.addEventListener('click', () => {
        signUpEmail.value = email;
        setMode('signup', true);
        signUpEmail.focus();
      });
      $('alert').append(' ', action);
    }

    const requestedMode = location.hash.slice(1);
    const initialMode = requestedMode === 'signup' ? 'signup' : 'signin';
    if (!['signin', 'signup'].includes(requestedMode)) {
      history.replaceState(null, '', `${location.pathname}${location.search}#${initialMode}`);
    }
    setMode(initialMode);
    signInEmail.value = q.get('email') || '';
    signUpEmail.value = q.get('email') || '';

    tabs.forEach((tab) => tab.addEventListener('click', () => {
      clearAlert();
      setMode(tab.dataset.authMode, true);
    }));
    document.querySelectorAll('[data-auth-link]').forEach((link) => {
      link.addEventListener('click', (event) => {
        event.preventDefault();
        clearAlert();
        setMode(link.dataset.authLink, true);
      });
    });
    document.querySelector('.auth-tabs').addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const currentIndex = tabs.indexOf(document.activeElement);
      const nextIndex = event.key === 'Home' ? 0
        : event.key === 'End' ? tabs.length - 1
          : (currentIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
      clearAlert();
      setMode(tabs[nextIndex].dataset.authMode, true);
      tabs[nextIndex].focus();
    });
    const restoreMode = () => setMode(location.hash.slice(1));
    window.addEventListener('popstate', restoreMode);
    window.addEventListener('hashchange', restoreMode);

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

    fetch('/').then((response) => {
      if (response.ok && new URL(response.url).pathname === '/') location.href = '/';
    }).catch(() => {});

    wire(signInForm,
      () => [checkEmail(signInEmail), checkPassword($('signin-password'))].every(Boolean),
      async () => {
        const email = signInEmail.value.trim();
        const response = await post('/api/auth/login', {
          email,
          password: $('signin-password').value,
          remember: $('remember').checked,
        });
        if (response.ok) return (location.href = '/');
        if (response.data.code === 'NO_ACCOUNT') {
          return showNoAccount(response.data.error, email);
        }
        alertBox('err', response.data.error || 'Sign in failed.');
      });

    const strength = $('password-strength');
    $('signup-password').addEventListener('input', () => {
      const length = $('signup-password').value.length;
      strength.textContent = length === 0
        ? 'Use at least 8 characters; a longer passphrase is stronger.'
        : length < 8
          ? 'Use at least 8 characters.'
          : length < 12
            ? 'Good start. A longer passphrase is stronger.'
            : 'Good password length. Use a unique password for this account.';
    });
    wire(signUpForm,
      () => {
        let valid = true;
        const name = $('signup-name');
        if (name.value.trim().length < 2) {
          fieldErr(name, 'Enter your full name.');
          valid = false;
        }
        valid = checkEmail(signUpEmail) && valid;
        valid = checkPassword($('signup-password'), 8) && valid;
        const confirm = $('signup-confirm');
        if (!confirm.value) {
          fieldErr(confirm, 'Confirm your password.');
          valid = false;
        } else if (confirm.value !== $('signup-password').value) {
          fieldErr(confirm, 'Passwords do not match.');
          valid = false;
        }
        return valid;
      },
      async () => {
        const email = signUpEmail.value.trim();
        const response = await post('/api/auth/register', {
          full_name: $('signup-name').value.trim(),
          email,
          password: $('signup-password').value,
          confirm_password: $('signup-confirm').value,
        });
        if (response.ok) {
          return (location.href = `login.html?registered=1&email=${encodeURIComponent(email)}#signin`);
        }
        alertBox('err', response.data.error || 'Registration failed.');
      });
    return;
  }

  // ---- Sign in ----
  const login = $('login-form');
  const reg = $('register-form');
  if (login || reg) {
    fetch('/').then((r) => {
      if (r.ok && new URL(r.url).pathname === '/') location.href = '/';
    }).catch(() => {});
  }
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
    wire(login,
      () => [checkEmail($('email')), checkPassword($('password'))].every(Boolean),
      async () => {
        const email = $('email').value.trim();
        const r = await post('/api/auth/login', { email, password: $('password').value, remember: $('remember').checked });
        if (r.ok) return (location.href = '/');
        if (r.data.code === 'NO_ACCOUNT') {
          return alertBox('err', r.data.error, { href: 'login.html?email=' + encodeURIComponent(email), label: 'Create account' });
        }
        alertBox('err', r.data.error || 'Sign in failed.');
      });
  }

  // ---- Register ----
  if (reg) {
    if (q.get('email')) $('email').value = q.get('email');
    const strength = $('password-strength');
    if (strength) {
      $('password').addEventListener('input', () => {
        const length = $('password').value.length;
        strength.textContent = length === 0
          ? 'Use at least 8 characters; a longer passphrase is stronger.'
          : length < 8
            ? 'Use at least 8 characters.'
            : length < 12
              ? 'Good start. A longer passphrase is stronger.'
              : 'Good password length. Use a unique password for this account.';
      });
    }
    wire(reg,
      () => {
        const name = $('full_name');
        let ok = true;
        if (name.value.trim().length < 2) { fieldErr(name, 'Enter your full name.'); ok = false; }
        ok = checkEmail($('email')) && ok;
        ok = checkPassword($('password'), 8) && ok;
        if (!$('confirm_password').value) {
          fieldErr($('confirm_password'), 'Confirm your password.');
          ok = false;
        } else if ($('confirm_password').value !== $('password').value) {
          fieldErr($('confirm_password'), 'Passwords do not match.');
          ok = false;
        }
        return ok;
      },
      async () => {
        const r = await post('/api/auth/register', {
          full_name: $('full_name').value.trim(), email: $('email').value.trim(),
          password: $('password').value, confirm_password: $('confirm_password').value,
        });
        if (r.ok) return (location.href = 'signin.html?registered=1&email=' + encodeURIComponent($('email').value.trim()));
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
        if (!$('confirm_password').value) {
          fieldErr($('confirm_password'), 'Confirm your password.');
          ok = false;
        } else if ($('confirm_password').value !== $('password').value) {
          fieldErr($('confirm_password'), 'Passwords do not match.');
          ok = false;
        }
        return ok && !!token;
      },
      async () => {
        const r = await post('/api/auth/reset', { token, password: $('password').value, confirm_password: $('confirm_password').value });
        if (r.ok) {
          const query = new URLSearchParams({ reset: '1', notice: r.data.notification || 'failed' });
          return (location.href = 'signin.html?' + query.toString());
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
          return alertBox('ok', 'Email confirmed. Your account email is now ' + r.data.email + '.', { href: 'signin.html', label: 'Go to sign in' });
        }
        alertBox('err', r.data.error || 'Verification failed.');
      });
  }
})();