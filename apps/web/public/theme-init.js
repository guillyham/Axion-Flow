// Theme before first paint (src/theme/theme.ts writes rr.theme): light only when saved so.
// A file, not an inline script in index.html: the Content-Security-Policy (nginx.conf) runs only
// scripts the app serves itself. Loaded without defer or async, so it runs before the page paints.
try {
  document.documentElement.dataset.theme =
    localStorage.getItem('rr.theme') === 'light' ? 'light' : 'dark';
} catch (e) {
  document.documentElement.dataset.theme = 'dark';
}
