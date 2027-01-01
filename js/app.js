(() => {
  const button = document.querySelector('.menu-toggle');
  const nav = document.querySelector('.main-nav');
  if (!button || !nav) return;
  button.addEventListener('click', () => {
    const opened = nav.classList.toggle('is-open');
    button.setAttribute('aria-expanded', String(opened));
    button.textContent = opened ? '×' : '☰';
  });
})();