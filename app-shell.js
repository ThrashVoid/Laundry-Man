(() => {
  const ready = () => {
    const main = document.querySelector('main');
    if (main) {
      if (!main.id) main.id = 'main-content';
      const skip = document.createElement('a');
      skip.className = 'skip-link';
      skip.href = `#${main.id}`;
      skip.textContent = 'Skip to main content';
      document.body.prepend(skip);
    }
    const updateConnection = () => {
      let banner = document.getElementById('offlineBanner');
      if (navigator.onLine) { banner?.remove(); return; }
      if (!banner) {
        banner = document.createElement('div');
        banner.id = 'offlineBanner';
        banner.className = 'offline-banner';
        banner.setAttribute('role','status');
        banner.textContent = 'You are offline. Changes will resume when your connection returns.';
        document.body.append(banner);
      }
    };
    window.addEventListener('online',updateConnection);
    window.addEventListener('offline',updateConnection);
    updateConnection();
  };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded',ready) : ready();
})();
