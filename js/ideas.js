(() => {
  const form = document.getElementById('ideaForm');
  const notice = document.getElementById('ideaNotice');
  if (!form || !notice) return;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const config = window.GOROD_CONFIG;
    if (!window.supabase || !config || !config.supabaseUrl || !config.supabasePublishableKey) {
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
      message: String(data.get('message') || '').trim()
    };
    if (!payload.name || !payload.message) return;
    button.disabled = true;
    button.querySelector('span').textContent = '…';
    notice.textContent = 'Отправляем идею…';
    notice.classList.remove('error','success');
    try {
      const client = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey);
      const { error } = await client.from('idea_submissions').insert(payload);
      if (error) throw error;
      form.reset();
      notice.textContent = 'Готово! Идея отправлена на проверку команде. Спасибо за инициативу.';
      notice.classList.add('success');
    } catch (error) {
      console.error('Idea submission failed:', error);
      notice.textContent = 'Не удалось отправить идею. Возможно, таблица ещё не настроена. Попробуй позже.';
      notice.classList.add('error');
    } finally {
      button.disabled = false;
      button.querySelector('span').textContent = '↗';
    }
  });
})();