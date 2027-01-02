(() => {
  'use strict';
  const button = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.main-nav');
  if (button && nav) {
    button.addEventListener('click', () => {
      const opened = nav.classList.toggle('is-open');
      button.setAttribute('aria-expanded', String(opened));
      button.textContent = opened ? '×' : '☰';
    });
  }

  const api = window.gorodApi;
  if (!api?.configured) return;
  try {
    let visitorId = localStorage.getItem('gorod-chudes-visitor-id') || '';
    if (!visitorId) {
      visitorId = crypto.randomUUID ? crypto.randomUUID() : 'visitor-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      localStorage.setItem('gorod-chudes-visitor-id', visitorId);
    }
    let pagePath = location.pathname;
    if (pagePath.startsWith('/gorodchudes3')) pagePath = pagePath.slice('/gorodchudes3'.length) || '/';
    const visitKey = 'gorod-chudes-visited:' + pagePath;
    if (!sessionStorage.getItem(visitKey)) {
      sessionStorage.setItem(visitKey, '1');
      api.recordVisit(visitorId, pagePath).catch(error => console.warn('Не удалось записать посещение:', error.message));
    }
  } catch (error) {
    console.warn('Аналитика недоступна:', error.message);
  }
})();
