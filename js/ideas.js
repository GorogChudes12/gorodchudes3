(() => {
  const form = document.getElementById('ideaForm');
  const notice = document.getElementById('ideaNotice');
  const feed = document.getElementById('approvedIdeasFeed');
  const config = window.GOROD_CONFIG;
  const VAPID_PUBLIC_KEY = 'BJUkZ3qO_GhUMalfWw8D8FQ5yL9APtk_QaVrE0d3iDWuLRXNxTqV3RFx-VCrYIJY__YIJYwU4f0fOCNMoYh55i0';
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  const categoryLabel = value => value === 'website' ? 'Идея для сайта' : 'Идея для школы';
  const dateLabel = value => {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('ru-RU', {day:'numeric',month:'long',year:'numeric'});
  };
  let client = null;
  if (!window.GOROD_API?.configured && window.supabase && config?.supabaseUrl && config?.supabasePublishableKey) {
    client = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {auth:{persistSession:false}});
  }
  const decodeKey = value => {
    const padding = '='.repeat((4 - value.length % 4) % 4);
    const raw = atob((value + padding).replace(/-/g,'+').replace(/_/g,'/'));
    return Uint8Array.from([...raw].map(char => char.charCodeAt(0)));
  };
  async function registerAuthorPush(ideaId) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window) || Notification.permission !== 'granted') return false;
    const registration = await navigator.serviceWorker.register('./sw.js');
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: decodeKey(VAPID_PUBLIC_KEY)
      });
    }
    if(window.GOROD_API?.configured) {
      await window.GOROD_API.post('/api/ideas/push-subscription',{idea_id:ideaId,subscription:subscription.toJSON()});
    } else {
      const {error} = await client.functions.invoke('register-idea-push', {
        body: {idea_id: ideaId, subscription: subscription.toJSON()}
      });
      if (error) throw error;
    }
    return true;
  }
  async function loadApprovedIdeas() {
    if (!feed) return;
    if (!client && !window.GOROD_API?.configured) { feed.innerHTML = '<p class="ideas-feed-empty">Лента временно недоступна. Попробуй обновить страницу позже.</p>'; return; }
    let data;
    try {
      if (window.GOROD_API?.configured) data = await window.GOROD_API.get('/api/ideas/approved');
      else {
        const result = await client.from('idea_submissions').select('id,name,school_class,category,message,created_at').eq('status','approved').order('created_at',{ascending:false}).limit(60);
        if (result.error) throw result.error;
        data = result.data;
      }
    } catch (error) {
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
      <p class="public-idea-message">${escapeHtml(idea.message).replace(/\\n/g,'<br>')}</p>
      <div class="public-idea-author">Предложил(а): <b>${escapeHtml(idea.name || 'Ученик')}${idea.school_class ? ' · '+escapeHtml(idea.school_class) : ''}</b></div>
    </article>`).join('');
  }
  if (form && notice) {
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (!client && !window.GOROD_API?.configured) {
        notice.textContent = 'Форма пока не подключена. Попробуй позже.';
        notice.classList.add('error');
        return;
      }
      const button = form.querySelector('button[type="submit"]');
      const data = new FormData(form);
      const wantsPush = data.get('notify_on_approval') === 'on';
      // Request permission immediately during the submit gesture, before network work.
      let permissionPromise = null;
      if (wantsPush && 'Notification' in window && Notification.permission === 'default') {
        permissionPromise = Notification.requestPermission();
      }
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
        const createdIdea = window.GOROD_API?.configured
          ? await window.GOROD_API.post('/api/ideas', payload)
          : (await client.functions.invoke('submit-idea', {body:payload})).data;
        if (!createdIdea?.idea_id) throw new Error('Idea id was not returned.');
        // Worker-stored ideas cannot be passed to legacy Supabase push functions.
        if (client && !window.GOROD_API?.configured) {
          try {
            const {error:adminPushError}=await client.functions.invoke('send-idea-notification',{body:{idea_id:createdIdea.idea_id}});
            if (adminPushError) console.warn('Administrator notification was not sent:',adminPushError.message);
          } catch (adminPushError) {
            console.warn('Administrator notification failed:',adminPushError);
          }
        }
        let pushReady = false;
        if (wantsPush) {
          try {
            const permission = permissionPromise ? await permissionPromise : (('Notification' in window) ? Notification.permission : 'unsupported');
            if (permission === 'granted' && (client || window.GOROD_API?.configured)) pushReady = await registerAuthorPush(createdIdea.idea_id);
          } catch (pushError) {
            console.warn('Could not register idea approval notification:', pushError);
          }
        }
        form.reset();
        notice.textContent = pushReady
          ? 'Готово! Идея отправлена на проверку. Если её одобрят, мы пришлём уведомление на это устройство.'
          : wantsPush && window.GOROD_API?.configured
            ? 'Идея отправлена на проверку. Сервис push-уведомлений ещё настраивается, поэтому сообщение об одобрении может не прийти.'
            : wantsPush
              ? 'Идея отправлена на проверку. Уведомления не подключились, но результат можно будет увидеть в ленте.'
              : 'Готово! Идея отправлена на проверку команде. Если её одобрят, она появится в ленте.';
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