// Runs in the page's head, before the first draw: it sets the theme this browser chose, so the editor does not flash the
// system's colours first. A classic script of its own, since the page's policy allows no inline script and the editor's
// module runs after the first draw. The key and the values are those of model/theme.ts.
try {
  const theme = localStorage.getItem('avc:v1:theme');
  if (theme === 'light' || theme === 'dark')
    document.documentElement.dataset.theme = theme;
} catch {
  // Unreadable storage follows the system.
}
