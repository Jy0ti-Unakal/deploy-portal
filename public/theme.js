(() => {
  const storageKey = 'deployment-portal-theme';
  const icons = {
    sun: '<svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="10" cy="10" r="3.5"/><path d="M10 1.5v2m0 13v2m8.5-8.5h-2m-13 0h-2m14.51-6.01-1.42 1.42M5.41 14.59l-1.42 1.42m12.02 0-1.42-1.42M5.41 5.41 3.99 3.99"/></svg>',
    moon: '<svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17.5 11.4A7.4 7.4 0 0 1 8.6 2.5a7.5 7.5 0 1 0 8.9 8.9Z"/></svg>',
  };
  let theme = 'light';
  try {
    theme = localStorage.getItem(storageKey) === 'dark' ? 'dark' : 'light';
  } catch {
    theme = 'light';
  }

  function applyTheme(nextTheme, persist = false) {
    theme = nextTheme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = theme === 'dark' ? '#0b1220' : '#0b1a3a';
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      const target = theme === 'dark' ? 'light' : 'dark';
      const label = `Switch to ${target} theme`;
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
      button.setAttribute('aria-pressed', String(theme === 'dark'));
      button.innerHTML = target === 'dark' ? icons.moon : icons.sun;
    });
    if (persist) {
      try {
        localStorage.setItem(storageKey, theme);
      } catch {
        // Keep the selected theme for this page when storage is unavailable.
      }
    }
  }

  document.documentElement.dataset.theme = theme;
  document.addEventListener('DOMContentLoaded', () => {
    applyTheme(theme);
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      button.addEventListener('click', () => applyTheme(theme === 'dark' ? 'light' : 'dark', true));
    });
  }, { once: true });
})();
