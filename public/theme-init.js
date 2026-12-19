try {
  document.documentElement.dataset.theme = localStorage.getItem('stockroom:theme') === 'dark' ? 'dark' : 'light';
} catch {
  document.documentElement.dataset.theme = 'light';
}
