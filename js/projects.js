(() => {
  'use strict';
  const root = document.querySelector('.project-list');
  if (!root) return;
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const parseDate = value => {
    const match = String(value || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    return match ? new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]), 23, 59, 59) : null;
  };
  function state(project) {
    const status = String(project.status || '').toLocaleLowerCase('ru');
    if (/заверш|прош[её]л|архив/.test(status)) return ['past', 'ЗАВЕРШЁН'];
    if (/актив|ид[её]т|проводится|в работе/.test(status)) return ['active', 'СЕЙЧАС ИДЁТ'];
    const date = parseDate(project.date);
    if (date && date < new Date()) return ['past', 'ЗАВЕРШЁН'];
    return ['upcoming', 'ПРЕДСТОИТ'];
  }
  function render(projects) {
    const sorted = [...(projects || [])].sort((a,b) => {
      const rank = { active: 0, upcoming: 1, past: 2 };
      return rank[state(a)[0]] - rank[state(b)[0]] || ((parseDate(b.date)?.getTime() || 0) - (parseDate(a.date)?.getTime() || 0));
    });
    root.innerHTML = sorted.length ? sorted.map(project => {
      const [kind,label] = state(project);
      return '<a class="project-card project-card-link" href="event.html?id='+encodeURIComponent(project.id)+'"><div class="project-date">'+esc(project.date || 'ДАТА УТОЧНЯЕТСЯ')+' <span class="'+(kind==='upcoming'?'planned':kind==='active'?'active':'')+'">'+label+'</span></div><div><h2>'+esc(project.title)+'</h2><p>'+esc(project.description || 'Подробности о событии скоро появятся.')+'</p></div><b aria-hidden="true">↗</b></a>';
    }).join('') : '<p class="page-disclaimer">Опубликованных проектов пока нет.</p>';
    const disclaimer = document.querySelector('.page-disclaimer');
    if (disclaimer) disclaimer.remove();
  }
  async function load() {
    try {
      let data;
      if (window.gorodApi?.configured) data = await window.gorodApi.getContent();
      else {
        const response = await fetch('data/site-content.json', { cache: 'no-store' });
        if (!response.ok) throw new Error('Публичный файл данных пока не опубликован.');
        data = await response.json();
      }
      render(data.projects || []);
    } catch (error) {
      root.innerHTML = '<p class="page-disclaimer">Не удалось загрузить проекты. Обнови страницу позже.</p>';
      console.error('Projects load failed:', error);
    }
  }
  load();
})();
