// Tema chiaro/scuro. Script "classico" caricato nell'head, così il tema è
// già applicato quando la pagina viene disegnata. La scelta vale per questo telefono.
(() => {
  const KEY = 'duetto-tema';
  const BAR = { light: '#f3f5fa', dark: '#12162a' }; // barra di stato del telefono
  const system = window.matchMedia('(prefers-color-scheme: dark)');
  let saved = 'auto';
  try { saved = localStorage.getItem(KEY) || 'auto'; } catch { /* memoria non disponibile */ }
  let shown = saved;

  function show(choice) {
    shown = choice;
    const theme = choice === 'light' || choice === 'dark' ? choice : system.matches ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]').content = BAR[theme];
  }

  system.addEventListener('change', () => show(shown));

  window.duettoTheme = {
    saved: () => saved,
    preview: show,
    reset: () => show(saved),
    save(choice) {
      saved = choice;
      try { localStorage.setItem(KEY, choice); } catch { /* resta fino alla chiusura */ }
      show(choice);
    },
  };

  show(saved);
})();
