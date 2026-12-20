// Sets the light or dark theme before the first paint, so a dark page never flashes light. It is a
// file and not an inline script because the server's Content-Security-Policy allows scripts only
// from its own origin. src/lib/theme.ts applies the same rule while the app runs, and
// src/lib/theme.test.ts checks that the two agree.
(function () {
  var pref = null;
  try {
    pref = localStorage.getItem('onett-theme');
  } catch {
    // Storage can be blocked; the system setting then decides.
  }
  var dark = pref === 'dark' || (pref !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  var metas = document.querySelectorAll('meta[name="theme-color"]');
  for (var i = 0; i < metas.length; i++) metas[i].content = dark ? '#090b11' : '#f1f3f9';
})();
