(() => {
  'use strict';
  const fallback = {
    members: [
      {name:'Данилов Максим Игоревич',role:'Наставник',kind:'Наставник'},
      {name:'Романова Анастасия Андреевна',role:'Куратор',kind:'Куратор'},
      {name:'Пинчук Влад Александрович',role:'Председатель ученического самоуправления',kind:'Председатель'},
      {name:'Тришкин Демьян Никитич',role:'Заместитель председателя',kind:'Заместитель председателя'}
    ],
    committees: [
      {name:'СМИ',description:'Информационное сопровождение школьной жизни, новости и публикации.',chair:'Влад Пинчук'},
      {name:'Труд',description:'Инициативы по благоустройству и заботе о школьном пространстве.',chair:'Чулочников Тимур'},
      {name:'Культура',description:'Праздники, творческие события и школьные концерты.',chair:'Русинова Алёна'},
      {name:'Образование',description:'Учебные инициативы, поддержка учеников и образовательные проекты.',chair:'Синяева Арина'}
    ],
    projects: [
      {title:'Концерт ко Дню учителя',description:'Праздничное мероприятие для педагогов школы.',status:'Завершён',date:'02.10.2026'},
      {title:'Почта для учителей',description:'Тёплые слова и поздравления для наших учителей.',status:'Завершён',date:'02.10.2026'},
      {title:'Концерт ко Дню матери',description:'Праздничный концерт ко Дню матери.',status:'Завершён',date:'27.11.2026'},
      {title:'Новогодний концерт',description:'Праздничная программа для учеников и педагогов.',status:'Завершён',date:'29.12.2026'}
    ],
    gallery: []
  };
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const parseDate = value => {
    const m = String(value || '').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    return m ? new Date(Number(m[3]), Number(m[2])-1, Number(m[1]), 23, 59, 59) : null;
  };
  function eventState(project) {
    const status = String(project.status || '').toLocaleLowerCase('ru');
    if (/заверш|прош[её]л|архив/.test(status)) return 'past';
    if (/актив|ид[её]т|проводится/.test(status)) return 'active';
    const date = parseDate(project.date);
    if (date && date < new Date()) return 'past';
    return 'upcoming';
  }
  function render(data) {
    const committees = Array.isArray(data.committees) ? data.committees : [];
    const members = Array.isArray(data.members) ? data.members : [];
    const projects = Array.isArray(data.projects) ? data.projects : [];
    const gallery = Array.isArray(data.gallery) ? data.gallery : [];
    if ($('homeText') && data.settings?.homeText) $('homeText').textContent = data.settings.homeText;
    $('committeeCount').textContent = committees.length + ' ' + plural(committees.length, 'комитет', 'комитета', 'комитетов');
    $('memberCount').textContent = members.length + ' ' + plural(members.length, 'участник', 'участника', 'участников');
    $('eventCount').textContent = projects.length + ' ' + plural(projects.length, 'событие', 'события', 'событий');

    $('committeeGrid').innerHTML = committees.length ? committees.map((c,i) => {
      const people = members.filter(m => String(m.committee || '').toLocaleLowerCase('ru') === String(c.name || '').toLocaleLowerCase('ru'));
      return `<article class="committee-dashboard-card"><div class="committee-card-top"><span class="committee-number">${String(i+1).padStart(2,'0')}</span><span class="committee-card-mark">✳</span></div><h3>${esc(c.name)}</h3><p>${esc(c.description || 'Работаем над инициативами и школьными проектами.')}</p><div class="committee-card-bottom"><span>РУКОВОДИТЕЛЬ</span><b>${esc(c.chair || 'Не указан')}</b></div>${people.length ? `<div class="committee-members">${people.map(m=>`<span>${esc(m.name)}</span>`).join('')}</div>` : ''}</article>`;
    }).join('') : '<p class="empty-state">Комитеты пока не добавлены.</p>';

    const order = ['Наставник','Куратор','Председатель','Заместитель председателя'];
    const leadership = order.flatMap(role => members.filter(m => (m.kind || 'Участник') === role));
    const others = members.filter(m => !order.includes(m.kind || 'Участник'));
    const card = (m, featured=false) => `<article class="member-card ${featured?'member-card-featured':''}"><span class="member-role">${esc(m.role || m.kind || 'Участник')}</span><h3>${esc(m.name)}</h3><div class="member-details">${m.schoolClass?`<span>${esc(m.schoolClass)}</span>`:''}${m.committee?`<span>${esc(m.committee)}</span>`:''}</div>${m.bio?`<p>${esc(m.bio)}</p>`:''}</article>`;
    let teamHTML = '';
    if (leadership.length) teamHTML += `<div class="leadership-grid">${leadership.map(m=>card(m,true)).join('')}</div>`;
    if (others.length) teamHTML += `<div class="team-subheading"><span>АКТИВ И УЧАСТНИКИ</span><b>${others.length}</b></div><div class="members-grid">${others.map(m=>card(m)).join('')}</div>`;
    $('teamGroups').innerHTML = teamHTML || '<p class="empty-state">Состав команды пока не добавлен.</p>';

    const sortedProjects = [...projects].sort((a,b) => {
      const sa=eventState(a), sb=eventState(b);
      const rank={active:0,upcoming:1,past:2};
      return rank[sa]-rank[sb] || ((parseDate(a.date)?.getTime()||0)-(parseDate(b.date)?.getTime()||0));
    });
    $('projectGrid').innerHTML = sortedProjects.map(p => {
      const state=eventState(p);
      const label=state==='past'?'ЗАВЕРШЕНО':state==='active'?'СЕЙЧАС ИДЁТ':'ПРЕДСТОИТ';
      return `<article class="event-dashboard-card event-${state}"><div class="event-card-meta"><span>${esc(p.date || 'Дата уточняется')}</span><b><i></i>${label}</b></div><div class="event-card-content"><span class="event-category">${esc(p.category || 'ГОРОД ЧУДЕС · СОБЫТИЕ')}</span><h3>${esc(p.title)}</h3><p>${esc(p.description || '')}</p></div>${p.image_url?`<img class="event-card-image" src="${esc(p.image_url)}" alt="" loading="lazy">`:''}</article>`;
    }).join('');
    $('projectEmpty').hidden = projects.length > 0;

    const preview=$('galleryPreview');
    if (gallery.length) {
      preview.innerHTML = gallery.slice(0,3).map((g,i)=>`<img class="gallery-preview-image gallery-preview-${i+1}" src="${esc(g.image_url)}" alt="${esc(g.caption || 'Фотография с мероприятия')}" loading="lazy">`).join('');
    }
  }
  function plural(n, one, few, many) {
    const n10=n%10,n100=n%100;
    return n10===1&&n100!==11?one:n10>=2&&n10<=4&&(n100<12||n100>14)?few:many;
  }
  async function load() {
    let data=fallback;
    try {
      const cfg=window.GOROD_CONFIG;
      if (!cfg || !window.supabase?.createClient) throw new Error('Supabase не настроен');
      const client=window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:false}});
      const {data:row,error}=await client.from('site_content').select('data').eq('id',1).maybeSingle();
      if (error) throw error;
      if (row?.data) data={...fallback,...row.data};
    } catch (error) {
      console.warn('Не удалось загрузить актуальные данные самоуправления:',error);
    }
    render(data);
  }
  load();
  document.addEventListener('gorod-data-changed',load);
})();