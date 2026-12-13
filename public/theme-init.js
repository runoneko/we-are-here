// Runs before the first paint (a classic, same-origin script: allowed by the strict CSP, unlike an inline one). Applies the saved theme id.
try { var t = localStorage.getItem('wah_theme'); if (t && /^[a-z-]{1,32}$/.test(t)) document.documentElement.setAttribute('data-theme', t); } catch (e) {}
