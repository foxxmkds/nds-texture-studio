// Puts the stored settings in place before the page is drawn. src/settings-window.ts stores them.
try {
  const { data, style } = JSON.parse(localStorage.getItem('nds-texture-studio')).page
  Object.assign(document.documentElement.dataset, data)
  for (const name in style) document.documentElement.style.setProperty(name, style[name])
} catch { /* Nothing is stored, or the browser does not allow it. */ }
