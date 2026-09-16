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
    const navigation = document.querySelector('.navbar');
    if (navigation) {
      if (!navigation.id) navigation.id = 'primarySidebar';
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'sidebar-toggle';
      toggle.setAttribute('aria-controls', navigation.id);
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'Open navigation');
      toggle.innerHTML = '<span></span><span></span><span></span>';

      const overlay = document.createElement('button');
      overlay.type = 'button';
      overlay.className = 'sidebar-overlay';
      overlay.setAttribute('aria-label', 'Close navigation');

      const setSidebar = open => {
        document.body.classList.toggle('sidebar-open', open);
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
      };
      toggle.addEventListener('click', () => setSidebar(!document.body.classList.contains('sidebar-open')));
      overlay.addEventListener('click', () => setSidebar(false));
      navigation.querySelectorAll('a').forEach(link => link.addEventListener('click', () => setSidebar(false)));
      document.addEventListener('keydown', event => { if (event.key === 'Escape') setSidebar(false); });
      window.addEventListener('resize', () => { if (window.innerWidth > 900) setSidebar(false); });
      document.body.append(toggle, overlay);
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
