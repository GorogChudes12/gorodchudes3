(() => {
  const form = document.getElementById('ideaForm');
  const notice = document.getElementById('ideaNotice');
  const feed = document.getElementById('approvedIdeasFeed');
  const config = window.GOROD_CONFIG;
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const categoryLabel = value => value === 'website' ? 'Идея для сайта' : 'Идея для школы';
  const dateLabel = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('ru-RU', {day:'numeric',month:'long',year:'numeric'});
  };
  let client = null;
  if (window.supabase && config?.supabaseUrl && config?.supabasePublishableKey) {
    client = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {auth:{persistSession:false}});
  }
  async function loadApprovedIdeas() {
    if (!feed) return;
    if (!client) { feed.innerHTML = '<p class="ideas-feed-empty">Лента временно недоступна. Попробуй обновить страницу позже.</p>'; return; }
    const {data, error} = await client.from('idea_submissions')
      .select('id,name,school_class,category,message,created_at')
      .eq('status','approved').order('created_at',{ascending:false}).limit(60);
    if (error) {
      console.error('Could not load approved ideas:', error);
      feed.innerHTML = '<p class="ideas-feed-empty">Не удалось загрузить идеи. Попробуй позже.</p>';
      return;
    }
    if (!data?.length) {
      feed.innerHTML = '<p class="ideas-feed-empty">Пока нет опубликованных идей. Возможно, именно твоя станет первой.</p>';
      return;
    }
    feed.innerHTML = data.map(idea => `<article class="public-idea-card">
      <div class="public-idea-meta"><span>${escapeHtml(categoryLabel(idea.category))}</span><time>${escapeHtml(dateLabel(idea.created_at))}</time></div>
      <p class="public-idea-message">${escapeHtml(idea.message).replace(/\n/g,'<br>')}</p>
      <div class="public-idea-author">Предложил(а): <b>${escapeHtml(idea.name || 'Ученик')}${idea.school_class ? ' · '+escapeHtml(idea.school_class) : ''}</b></div>
    </article>`).join('');
  }
  if (form && notice) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!client) {
        notice.textContent = 'Форма пока не подключена. Попробуй позже.';
        notice.classList.add('error');
        return;
      }
      const button = form.querySelector('button[type="submit"]');
      const data = new FormData(form);
      const payload = {
        name: String(data.get('name') || '').trim(),
        school_class: String(data.get('school_class') || '').trim(),
        category: String(data.get('category') || 'school'),
        message: String(data.get('message') || '').trim(),
        status: 'pending'
      };
      if (!payload.name || !payload.message) return;
      button.disabled = true;
      button.querySelector('span').textContent = '…';
      notice.textContent = 'Отправляем идею…';
      notice.classList.remove('error','success');
      try {
        const {error} = await client.from('idea_submissions').insert(payload);
        if (error) throw error;
        form.reset();
        notice.textContent = 'Готово! Идея отправлена на проверку команде. Если её одобрят, она появится в ленте.';
        notice.classList.add('success');
      } catch (error) {
        console.error('Idea submission failed:', error);
        notice.textContent = 'Не удалось отправить идею. Попробуй позже.';
        notice.classList.add('error');
      } finally {
        button.disabled = false;
        button.querySelector('span').textContent = '↗';
      }
    });
  }
  loadApprovedIdeas();
})();