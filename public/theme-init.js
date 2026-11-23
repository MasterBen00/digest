// Applies the saved theme before first paint (external file so the CSP can forbid inline scripts).
;(function () {
  try {
    var t = localStorage.getItem('digest-theme')
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t)
    else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches)
      document.documentElement.setAttribute('data-theme', 'light')
  } catch (e) {}
})()
