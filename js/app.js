(() => {
  'use strict';
  const button = document.getElementById('menuButton');
  const nav = document.getElementById('mainNav');
  if (button && nav) {
    button.addEventListener('click', () => {
      const opened = nav.classList.toggle('is-open');
      button.setAttribute('aria-expanded', String(opened));
    });
    nav.addEventListener('click', event => {
      if (event.target.closest('a')) {
        nav.classList.remove('is-open');
        button.setAttribute('aria-expanded', 'false');
      }
    });
  }
  // Supabase data integration will be enabled after schema and RLS audit.
  // The new frontend deliberately does not write to the production database yet.
})();
