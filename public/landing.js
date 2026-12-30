(() => {
  const menuToggle = document.getElementById('menu-toggle');
  const siteNav = document.getElementById('site-nav');
  const navLogin = document.getElementById('nav-login');
  const navSignup = document.getElementById('nav-signup');
  const navDashboard = document.getElementById('nav-dashboard');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function setMenuOpen(open) {
    menuToggle.setAttribute('aria-expanded', String(open));
    menuToggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
    siteNav.classList.toggle('open', open);
  }

  menuToggle.addEventListener('click', () => {
    setMenuOpen(menuToggle.getAttribute('aria-expanded') !== 'true');
  });

  siteNav.addEventListener('click', (event) => {
    if (event.target.closest('a')) setMenuOpen(false);
  });

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && menuToggle.getAttribute('aria-expanded') === 'true') {
      setMenuOpen(false);
      menuToggle.focus();
    }
  });

  document.addEventListener('click', (event) => {
    if (menuToggle.getAttribute('aria-expanded') === 'true'
      && !event.target.closest('.site-sidebar')) {
      setMenuOpen(false);
    }
  });

  fetch('/api/auth/me')
    .then((response) => {
      if (!response.ok) return;
      navLogin.hidden = true;
      navSignup.hidden = true;
      navDashboard.hidden = false;
    })
    .catch(() => {
      // The landing page remains available if the API is offline.
    });

  if (!reducedMotion && 'IntersectionObserver' in window) {
    document.body.classList.add('has-motion');
    const observer = new IntersectionObserver((entries, currentObserver) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-visible');
        currentObserver.unobserve(entry.target);
      });
    }, { threshold: 0.12 });
    document.querySelectorAll('.reveal').forEach((item) => observer.observe(item));
  } else {
    document.querySelectorAll('.reveal').forEach((item) => item.classList.add('is-visible'));
  }
})();
