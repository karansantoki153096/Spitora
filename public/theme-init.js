(function () {
  try {
    var pref = localStorage.getItem('settletrip_theme_v1') || 'system';
    var sysDark =
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    var resolved =
      pref === 'dark' || (pref === 'system' && sysDark) ? 'dark' : 'light';
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.documentElement.style.colorScheme = resolved;
  } catch (e) {}
})();
