(() => {
  const key = 'rx-tracker-theme';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const themes = ['light', 'dark', 'auto'];
  let preference = 'auto';
  try {
    const saved = localStorage.getItem(key);
    if (themes.includes(saved)) preference = saved;
  } catch {
    // The theme still follows the system if browser storage is unavailable.
  }

  function apply() {
    const dark = preference === 'dark' || (preference === 'auto' && system.matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#101d24' : '#f3f8f8');
    for (const button of document.querySelectorAll('[data-theme-choice]')) {
      button.setAttribute('aria-pressed', String(button.dataset.themeChoice === preference));
    }
  }

  apply();
  system.addEventListener('change', () => {
    if (preference === 'auto') apply();
  });
  document.addEventListener('DOMContentLoaded', () => {
    for (const button of document.querySelectorAll('[data-theme-choice]')) {
      button.addEventListener('click', () => {
        preference = button.dataset.themeChoice;
        try {
          localStorage.setItem(key, preference);
        } catch {
          // The choice remains active for the current page.
        }
        apply();
      });
    }
    apply();
  });
})();
