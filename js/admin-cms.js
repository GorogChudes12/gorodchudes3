(() => {
  'use strict';
  const KEY = 'gorod-chudes-cms-v3';
  const defaults = window.GOROD_DEFAULTS;
  const supabase = window.gorodSupabase || null;
  const clone = value => JSON.parse(JSON.stringify(value));
  function normalizeData(saved) {
    return {
      members: Array.isArray(saved?.members) ? saved.members : clone(defaults.members),
      committees: clone(defaults.committees),
      projects: Array.isArray(saved?.projects) ? saved.projects : clone(defaults.projects),
      gallery: Array.isArray(saved?.gallery) ? saved.gallery : [],
      albums: Array.isArray(saved?.albums) ? saved.albums : [],
      stories: Array.isArray(saved?.stories) ? saved.stories : [],
      broadcasts: Array.isArray(saved?.broadcasts) ? saved.broadcasts : [],
      settings: {...clone(defaults.settings), ...(saved?.settings || {})}
    };
  }
  const $ = id => document.getElementById(id);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  function readData() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (!saved) return clone(defaults);
      return normalizeData(saved);
    } catch { return clone(defaults); }
  }
  let data = readData();
  let lastSavedData = clone(data);
  function notify(message) { const el=$('adminNotice'); if(el){el.textContent=message;el.hidden=false;} }
  function hasNonDeletionChanges(previous, next) {
    if (JSON.stringify(previous) === JSON.stringify(next)) return false;
    const collectionKeys = ['members','projects','gallery','albums','stories'];
    for (const key of collectionKeys) {
      const before = Array.isArray(previous?.[key]) ? previous[key] : [];
      const after = Array.isArray(next?.[key]) ? next[key] : [];
      for (const item of after) {
        if (!before.some(old => JSON.stringify(old) === JSON.stringify(item))) return true;
      }
    }
    return JSON.stringify(previous?.settings || {}) !== JSON.stringify(next?.settings || {});
  }
  async function save(message='Изменения сохранены.') {
    const previousData = clone(lastSavedData);
    const shouldNotifyAdmin = JSON.stringify(previousData) !== JSON.stringify(data);
    const shouldNotifySubscribers = hasNonDeletionChanges(previousData, data);
    const previousStories = Array.isArray(previousData.stories) ? previousData.stories : [];
    const currentStories = Array.isArray(data.stories) ? data.stories : [];
    const isNewStory = currentStories.some(story => !previousStories.some(old => old.id === story.id));
    try {
      localStorage.setItem(KEY, JSON.stringify(data));
      document.dispatchEvent(new Event('gorod-data-changed'));
    } catch {
      notify('Не удалось сохранить резервную копию в браузере. Проверьте свободное место.');
      return false;
    }
    if (window.GOROD_API?.configured) {
      try {
        const remoteData = {...data};
        delete remoteData.committees;
        await window.GOROD_API.put('/api/admin/content', remoteData);
      } catch (error) {
        console.error('Worker save error:', error);
        notify('Не удалось сохранить изменения на GitHub: ' + (error?.message || 'проверьте подключение и повторите попытку.'));
        return false;
      }
    } else if (supabase) {
      try {
        const remoteData = {...data};
        delete remoteData.committees;
        const { error } = await supabase.from('site_content').update({
          data: remoteData, updated_at: new Date().toISOString()
        }).eq('id', 1).select('id').single();
        if (error) throw error;
      } catch (error) {
      console.error('Supabase save error:', error);
      notify('Не удалось сохранить изменения в общей базе: ' + (error?.message || 'проверьте подключение и повторите попытку.'));
      return false;
      }
    } else { notify('Сервер не настроен: изменения сохранены только в этом браузере.'); return false; }
    notify(message + ' Изменения опубликованы для всех посетителей.');
    lastSavedData = clone(data);
    if(window.GOROD_API?.configured) {
      if(shouldNotifyAdmin) {
        try {
          const action=String(message||'изменил данные сайта').replace(/[.!]+$/,'').slice(0,120);
          await window.GOROD_API.post('/api/admin/notifications/change',{action,details:isNewStory?'Опубликована новая история':'Изменён контент сайта'});
        } catch(error) { console.warn('Admin activity notification was not sent:',error.message); }
      }
      if(shouldNotifySubscribers) {
        try {
          const isStory=isNewStory||/история опубликована/i.test(message);
          const response=await window.GOROD_API.post('/api/admin/notifications/broadcast',{
            title:isStory?'Новая история в «Городе ЧУДЕС»':'Обновление сайта «Город ЧУДЕС»',
            message:isStory?'Загляни посмотреть новую историю!':'На сайте появились новости и обновления.',
            url:isStory?'./#stories':'./'
          });
          if(response?.history_item) {
            broadcastHistory=[response.history_item,...broadcastHistory].slice(0,100);
            data.broadcasts=broadcastHistory;
            lastSavedData=clone(data);
            try{localStorage.setItem(KEY,JSON.stringify(data));}catch{}
            renderNotificationCenter();
          }
        } catch(error) { console.warn('Visitor push notification was not sent:',error.message); }
      }
    } else {
      try {
        const sessionResult = supabase ? await supabase.auth.getSession() : {data:{session:null}};
        if (sessionResult.data.session && shouldNotifyAdmin) {
          const action = String(message || 'изменил данные сайта').replace(/[.!]+$/,'').slice(0,120);
          const { error: adminPushError } = await supabase.functions.invoke('notify-admin-change', {
            body: { action, details: isNewStory ? 'Опубликована новая история' : 'Изменён контент сайта' }
          });
          if (adminPushError) console.warn('Admin activity notification was not sent:', adminPushError.message);
        }
        if (sessionResult.data.session && shouldNotifySubscribers) {
          const isStory = isNewStory || /история опубликована/i.test(message);
          const { error: pushError } = await supabase.functions.invoke('send-notifications', { body: {
            title: isStory ? 'Новая история в «Городе ЧУДЕС»' : 'Обновление сайта «Город ЧУДЕС»',
            message: isStory ? 'Загляни посмотреть новую историю!' : 'На сайте появились новости и обновления.',
            url: isStory ? './#stories' : './'
          }});
          if (pushError) console.warn('Visitor push notification was not sent:', pushError.message);
        }
      } catch (pushError) { console.warn('Push notification setup is incomplete:', pushError); }
    }
    return true;
  }
  async function loadRemoteData() {
    if (window.GOROD_API?.configured) {
      const remote = await window.GOROD_API.get('/api/admin/content');
      data = normalizeData(remote);
      lastSavedData = clone(data);
      try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {}
      return;
    }
    if (!supabase) return;
    const { data: row, error } = await supabase.from('site_content').select('data').eq('id', 1).maybeSingle();
    if (error) { console.warn('Не удалось загрузить данные Supabase:', error.message); return; }
    if (row && row.data) {
      data = normalizeData(row.data);
      lastSavedData = clone(data);
      try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {}
    }
  }
  function watchRemoteData() {
    if (!supabase || window.GOROD_API?.configured) return;
    supabase.channel('gorod-chudes-content')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'site_content', filter: 'id=eq.1' }, payload => {
        if (payload.new && payload.new.data) {
          data = normalizeData(payload.new.data);
          lastSavedData = clone(data);
          try { localStorage.setItem(KEY, JSON.stringify(data)); } catch {}
          document.dispatchEvent(new Event('gorod-data-changed'));
        }
        loadBroadcastHistory();
      })
      .subscribe();
  }
  function syncImages() {
    const logo=data.settings.logo;
    ['headerLogo'].forEach(id=>{if($(id)&&logo)$(id).src=logo;});
    const banner=$('homeBanner'); if(banner&&data.settings.banner)banner.src=data.settings.banner;
    const team=$('teamBanner'); if(team&&data.settings.teamBanner)team.src=data.settings.teamBanner;
    document.querySelectorAll('.social-links a[aria-label="ВКонтакте"] img').forEach(img=>{if(data.settings.vkLogo)img.src=data.settings.vkLogo;});
    document.querySelectorAll('.social-links a[aria-label="MAX"] img').forEach(img=>{if(data.settings.maxLogo)img.src=data.settings.maxLogo;});
  }
  function renderHome() {
    if($('homeTitle'))$('homeTitle').innerHTML=esc(data.settings.homeTitle).replace('«Город ЧУДЕС»','<em>«Город ЧУДЕС»</em>');
    if($('homeText'))$('homeText').textContent=data.settings.homeText;
    renderAnnualEvent();
    if($('joinDescription'))$('joinDescription').textContent=data.settings.joinDescription||defaults.settings.joinDescription;
    if($('joinStatusTitle'))$('joinStatusTitle').textContent=data.settings.joinOpen?'Набор открыт':'Набор временно закрыт';
    if($('joinStatusText'))$('joinStatusText').textContent=data.settings.joinOpen?'Оставь заявку и стань частью команды.':'Следи за обновлениями в наших сообществах.';
    if($('joinStatus'))$('joinStatus').classList.toggle('is-open',!!data.settings.joinOpen);
    if($('joinDescription'))$('joinDescription').textContent=data.settings.joinOpen?'Сейчас открыт набор в ученическое самоуправление второго корпуса. Свяжись с нами через сообщества, чтобы узнать подробности.':(data.settings.joinDescription||defaults.settings.joinDescription);
    const textBindings={homeSectionTitle:'homeSectionTitle',galleryTitle:'galleryTitle',teamPageTitle:'teamPageTitle',teamPageText:'teamPageText',projectsPageTitle:'projectsPageTitle',projectsPageText:'projectsPageText'};
    Object.entries(textBindings).forEach(([id,key])=>{if($(id)&&data.settings[key])$(id).textContent=data.settings[key];});if($('committeesTitle'))$('committeesTitle').textContent='Наши направления';
    const cg=$('committeeGrid');
    if(cg) cg.innerHTML=data.committees.map((c,i)=>`<article class="committee-card glass-panel"><span class="feature-index">НАПРАВЛЕНИЕ / ${String(i+1).padStart(2,'0')}</span><h3>${esc(c.name)}</h3><p>${esc(c.description)}</p><small>Председатель: ${esc(c.chair||'не указан')}</small></article>`).join('');
    const gg=$('galleryGrid');
    if(gg){gg.innerHTML=data.gallery.slice(0,12).map(g=>`<figure class="gallery-item glass-panel"><img src="${esc(g.image_url)}" alt="${esc(g.caption)}"><figcaption>${esc(g.caption)}</figcaption></figure>`).join('');if($('galleryEmpty'))$('galleryEmpty').hidden=data.gallery.length>0;}
    renderStories();
  }

  let activeStoryIndex=0;
  let activeMemoryId=null;
  let storyAutoCloseTimer=null;
  let storyAutoCloseRemaining=5000,storyAutoCloseStartedAt=0,storyHoldActive=false,storyHoldWasPlaying=false;
  let storyLikes={},storyLikeCounts={},storyLikedByMe={};
  let storyVisitorId='';
  function getStoryVisitorId(){
    if(storyVisitorId)return storyVisitorId;
    try{
      storyVisitorId=localStorage.getItem('gorod-chudes-story-visitor')||'';
      if(!storyVisitorId){storyVisitorId=crypto.randomUUID?crypto.randomUUID():'visitor-'+Date.now()+'-'+Math.random().toString(36).slice(2);localStorage.setItem('gorod-chudes-story-visitor',storyVisitorId);}
    }catch{storyVisitorId='visitor-'+Math.random().toString(36).slice(2);}
    return storyVisitorId;
  }
  function sortedStories(){return [...(data.stories||[])].sort((a,b)=>(a.memory_order??0)-(b.memory_order??0)||(a.created_at||'').localeCompare(b.created_at||''));}
  function storyMemories(){const groups=new Map();sortedStories().forEach(s=>{const key=s.memory_id||s.memory_title||('single-'+s.id);if(!groups.has(key))groups.set(key,{id:key,title:s.memory_title||s.title||'Воспоминание',cover:s.memory_cover||s.image_url||s.media_url,created_at:s.created_at,stories:[]});const g=groups.get(key);g.stories.push(s);if(!g.cover)g.cover=s.image_url||s.media_url;});return [...groups.values()].sort((x,y)=>(y.created_at||'').localeCompare(x.created_at||''));}
  function updateStoryLikeUI(){
    const stories=sortedStories(),story=stories[activeStoryIndex],button=$('storyLikeButton'),count=$('storyLikeCount');
    if(!story||!button||!count)return;
    const workerMode=!!window.GOROD_API?.configured,likes=storyLikes[story.id]||[];
    const liked=workerMode?!!storyLikedByMe[story.id]:likes.includes(getStoryVisitorId());
    button.classList.toggle('is-liked',liked);
    const heart=button.querySelector('.story-heart-icon');
    if(heart)heart.classList.toggle('is-liked',liked);
    button.setAttribute('aria-pressed',String(liked));
    count.textContent=String(workerMode?(storyLikeCounts[story.id]||0):likes.length);
    button.disabled=!supabase&&!workerMode;
  }
  async function loadStoryLikes(){
    const ids=sortedStories().map(s=>s.id).filter(Boolean);
    if(!ids.length)return;
    if(window.GOROD_API?.configured){
      try{
        const params=new URLSearchParams({story_ids:ids.join(','),visitor_id:getStoryVisitorId()});
        const result=await window.GOROD_API.get('/api/likes?'+params.toString());
        storyLikeCounts=result.counts||{};
        storyLikedByMe=Object.fromEntries((result.liked||[]).map(id=>[id,true]));
        updateStoryLikeUI();
        document.querySelectorAll('[data-story-like-count]').forEach(el=>{el.textContent=String(storyLikeCounts[el.dataset.storyLikeCount]||0);});
      }catch(error){console.warn('Не удалось загрузить лайки историй:',error.message);}
      return;
    }
    if(!supabase)return;
    const {data:rows,error}=await supabase.from('story_likes').select('story_id,visitor_id').in('story_id',ids);
    if(error){console.warn('Не удалось загрузить лайки историй:',error.message);return;}
    storyLikes={};
    (rows||[]).forEach(row=>{(storyLikes[row.story_id]||(storyLikes[row.story_id]=[])).push(row.visitor_id);});
    updateStoryLikeUI();
    document.querySelectorAll('[data-story-like-count]').forEach(el=>{el.textContent=String((storyLikes[el.dataset.storyLikeCount]||[]).length);});
  }
  async function toggleStoryLike(){
    const story=sortedStories()[activeStoryIndex],workerMode=!!window.GOROD_API?.configured;
    if(!story||(!supabase&&!workerMode))return;
    const visitor=getStoryVisitorId(),likes=storyLikes[story.id]||[];
    const alreadyLiked=workerMode?!!storyLikedByMe[story.id]:likes.includes(visitor);
    const button=$('storyLikeButton');if(button)button.disabled=true;
    try{
      if(workerMode){
        const result=await window.GOROD_API.post('/api/likes',{story_id:story.id,visitor_id:visitor});
        storyLikedByMe[story.id]=!!result.liked;
        storyLikeCounts[story.id]=Math.max(0,(storyLikeCounts[story.id]||0)+(result.liked?1:-1));
      }else{
        const result=alreadyLiked
          ?await supabase.from('story_likes').delete().eq('story_id',story.id).eq('visitor_id',visitor)
          :await supabase.from('story_likes').insert({story_id:story.id,visitor_id:visitor});
        if(result.error)throw result.error;
        storyLikes[story.id]=alreadyLiked?likes.filter(id=>id!==visitor):[...likes,visitor];
      }
      updateStoryLikeUI();
      if(!alreadyLiked&&button){button.classList.remove('like-pop');void button.offsetWidth;button.classList.add('like-pop');}
    }catch(error){console.error('Story like error:',error);if(button)button.disabled=false;}
  }
  function renderStories(){
    const rail=$('storiesRail');if(!rail)return;const memories=storyMemories(),section=rail.closest('.stories-section');
    if(section)section.hidden=memories.length===0;
    rail.innerHTML=memories.map((m,i)=>`<button type="button" class="story-bubble memory-bubble" data-memory-index="${i}" aria-label="Открыть воспоминание: ${esc(m.title)}"><span class="story-ring snow-globe"><img src="${esc(m.cover||'images/logo-no-fon.png')}" alt="" onerror="this.closest('.story-bubble')?.remove()"></span></button>`).join('');
    rail.querySelectorAll('.memory-bubble img').forEach(img=>img.addEventListener('error',()=>{img.closest('.memory-bubble')?.remove();if(!rail.querySelector('.memory-bubble')&&section)section.hidden=true;},{once:true}));rail.querySelectorAll('[data-memory-index]').forEach(b=>b.addEventListener('click',()=>{const m=storyMemories()[Number(b.dataset.memoryIndex)];if(m?.stories.length)openStory(sortedStories().findIndex(s=>s.id===m.stories[0].id));}));loadStoryLikes();
  }
  function setStoryDockHidden(hidden){
    document.querySelectorAll('nav.mobile-dock').forEach(nav=>{
      if(hidden){
        if(nav.dataset.storyDockHidden!=='1'){
          nav.dataset.storyDockDisplay=nav.style.getPropertyValue('display');
          nav.dataset.storyDockPriority=nav.style.getPropertyPriority('display');
          nav.dataset.storyDockHidden='1';
        }
        nav.style.setProperty('display','none','important');
        nav.setAttribute('aria-hidden','true');
      }else if(nav.dataset.storyDockHidden==='1'){
        nav.style.removeProperty('display');
        if(nav.dataset.storyDockDisplay)nav.style.setProperty('display',nav.dataset.storyDockDisplay,nav.dataset.storyDockPriority||'');
        nav.removeAttribute('aria-hidden');
        delete nav.dataset.storyDockHidden;
        delete nav.dataset.storyDockDisplay;
        delete nav.dataset.storyDockPriority;
      }
    });
  }
  function openStory(index){
    setStoryDockHidden(true);
    clearTimeout(storyAutoCloseTimer);storyAutoCloseTimer=null;storyAutoCloseRemaining=5000;storyAutoCloseStartedAt=0;storyHoldActive=false;
    const stories=sortedStories();if(!stories.length)return;
    activeStoryIndex=(index+stories.length)%stories.length;const story=stories[activeStoryIndex],viewer=$('storyViewer');
    activeMemoryId=story.memory_id||story.memory_title||('single-'+story.id);const memory=storyMemories().find(m=>m.id===activeMemoryId),memoryStories=memory?.stories||[story],singleMemory=storyMemories().length<=1;
    if($('storyPrev'))$('storyPrev').hidden=memoryStories.length<2||memoryStories.findIndex(s=>s.id===story.id)<=0;if($('storyNext'))$('storyNext').hidden=memoryStories.length<2||memoryStories.findIndex(s=>s.id===story.id)>=memoryStories.length-1;
    const image=$('storyViewerImage'),video=$('storyViewerVideo');
    if(video){video.pause();video.removeAttribute('src');video.load();video.hidden=true;}
    const pauseButton=$('storyPauseToggle');if(pauseButton){pauseButton.hidden=false;pauseButton.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';pauseButton.setAttribute('aria-label','Пауза');pauseButton.title='Пауза';}
    if(story.media_type==='video'&&video){
      viewer.classList.add('story-video-progress');
      image.hidden=true;video.src=story.media_url||story.image_url;video.hidden=false;video.muted=false;
      video.onended=()=>advanceStoryInMemory();
      video.ontimeupdate=()=>{const duration=video.duration;if(Number.isFinite(duration)&&duration>0)viewer.style.setProperty('--story-video-remaining',String(Math.max(0,1-video.currentTime/duration)));};
      video.currentTime=0;viewer.style.setProperty('--story-video-remaining','1');video.play().catch(()=>{});
    }else{
      viewer.classList.remove('story-video-progress');viewer.style.removeProperty('--story-video-remaining');
      if(video){video.hidden=true;video.pause();video.onended=null;video.ontimeupdate=null;}
      image.hidden=false;image.src=story.image_url;
    }
    $('storyViewerTitle').textContent=story.title||'История';
    const storyDate=story.created_at?new Date(story.created_at):null;
    const age=storyDate&&!Number.isNaN(storyDate.getTime())?(()=>{const mins=Math.max(0,Math.floor((Date.now()-storyDate.getTime())/60000));return mins<1?'только что':mins<60?mins+' мин. назад':mins<1440?Math.floor(mins/60)+' ч. назад':Math.floor(mins/1440)+' дн. назад';})():'';
    $('storyViewerDate').textContent=age;
    const overlay=$('storyViewerOverlay'),overlayData=story.overlay||{};
    if(overlay){overlay.textContent=overlayData.text||'';overlay.hidden=!overlayData.text;overlay.style.color=overlayData.color||'#ffffff';overlay.style.fontSize=(Number(overlayData.size)||30)+'px';overlay.style.top=overlayData.position==='top'?'11%':overlayData.position==='center'?'50%':'auto';overlay.style.bottom=overlayData.position==='bottom'?'11%':'auto';overlay.style.transform=overlayData.position==='center'?'translateY(-50%)':'none';}
    const description=$('storyViewerDescription');
    if(description){description.textContent=overlayData.text||'';description.hidden=!overlayData.text;}
    const sound=$('storySoundToggle');if(sound){sound.hidden=story.media_type!=='video';sound.innerHTML=video?.muted?'<svg class="sound-off" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>':'<svg class="sound-on" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';sound.setAttribute('aria-label',video?.muted?'Включить звук':'Выключить звук');}
    const memoryIndex=memoryStories.findIndex(s=>s.id===story.id);$('storyProgress').innerHTML=memoryStories.map((s,i)=>`<span class="${i<memoryIndex?'is-past':i===memoryIndex?'is-active':''}"></span>`).join('');
    updateStoryLikeUI();
    viewer.hidden=false;viewer.classList.remove('story-enter');void viewer.offsetWidth;viewer.classList.add('story-enter');document.body.classList.add('story-open');
    startStoryAutoClose(3000);
  }
  if($('storyPauseToggle'))$('storyPauseToggle').addEventListener('click',()=>{
    const video=$('storyViewerVideo'),button=$('storyPauseToggle');if(!video||video.hidden)return;
    if(video.paused){video.play().catch(()=>{});button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';button.setAttribute('aria-label','Пауза');button.title='Пауза';}
    else{video.pause();button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 5 11 7-11 7V5Z" fill="currentColor" stroke="none"/></svg>';button.setAttribute('aria-label','Продолжить');button.title='Продолжить';}
  });
  if($('storyLikeButton'))$('storyLikeButton').addEventListener('click',toggleStoryLike);
  if($('storySoundToggle'))$('storySoundToggle').addEventListener('click',()=>{
    const video=$('storyViewerVideo');if(!video)return;
    video.muted=!video.muted;
    const button=$('storySoundToggle');button.innerHTML=video.muted?'<svg class="sound-off" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>':'<svg class="sound-on" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M16 9a5 5 0 0 1 0 6M18.5 6.5a8.5 8.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
    button.setAttribute('aria-label',video.muted?'Включить звук':'Выключить звук');
  });
  function startStoryAutoClose(delay){clearTimeout(storyAutoCloseTimer);storyAutoCloseRemaining=Math.max(0,delay);storyAutoCloseStartedAt=Date.now();storyAutoCloseTimer=setTimeout(advanceStoryInMemory,storyAutoCloseRemaining);}
  function advanceStoryInMemory(){const memory=storyMemories().find(m=>m.id===activeMemoryId);if(!memory)return closeStory();const pos=memory.stories.findIndex(s=>s.id===sortedStories()[activeStoryIndex]?.id);if(pos>=0&&pos<memory.stories.length-1){const next=memory.stories[pos+1];openStory(sortedStories().findIndex(s=>s.id===next.id));}else closeStory();}
  function holdStory(){
    if(storyHoldActive||$('storyViewer')?.hidden)return;
    const video=$('storyViewerVideo');
    storyHoldWasPlaying=!!(video&&!video.hidden&&!video.paused);
    if(video&&!video.hidden&&storyHoldWasPlaying)video.pause();
    if(storyAutoCloseTimer){clearTimeout(storyAutoCloseTimer);storyAutoCloseTimer=null;storyAutoCloseRemaining=Math.max(0,storyAutoCloseRemaining-(Date.now()-storyAutoCloseStartedAt));}
    storyHoldActive=true;$('storyViewer')?.classList.add('story-holding');
  }
  function releaseStoryHold(){
    if(!storyHoldActive)return;
    storyHoldActive=false;$('storyViewer')?.classList.remove('story-holding');
    const video=$('storyViewerVideo');
    if(storyHoldWasPlaying&&video&&!video.hidden)video.play().catch(()=>{});
    if(storyAutoCloseRemaining>0)startStoryAutoClose(storyAutoCloseRemaining);
    storyHoldWasPlaying=false;
  }
  function closeStory(){clearTimeout(storyAutoCloseTimer);storyAutoCloseTimer=null;const viewer=$('storyViewer');if(viewer){viewer.hidden=true;viewer.classList.remove('story-enter');const video=$('storyViewerVideo');if(video){video.pause();video.onended=null;video.ontimeupdate=null;video.removeAttribute('src');video.load();}viewer.classList.remove('story-video-progress');viewer.style.removeProperty('--story-video-remaining');document.body.classList.remove('story-open');}setStoryDockHidden(false);}
  function moveStory(step){const memories=storyMemories();if(!memories.length)return;const at=memories.findIndex(m=>m.id===activeMemoryId),next=memories[(at+step+memories.length)%memories.length];if(next?.stories.length)openStory(sortedStories().findIndex(s=>s.id===next.stories[0].id));}
  let storySwipeStart=null;const storyViewer=$('storyViewer');if(storyViewer){storyViewer.addEventListener('touchstart',e=>{const t=e.changedTouches[0];storySwipeStart={x:t.clientX,y:t.clientY};},{passive:true});storyViewer.addEventListener('touchend',e=>{if(!storySwipeStart)return;const t=e.changedTouches[0],dx=t.clientX-storySwipeStart.x,dy=t.clientY-storySwipeStart.y;storySwipeStart=null;if(Math.abs(dx)>55&&Math.abs(dx)>Math.abs(dy)*1.25)moveStory(dx<0?1:-1);},{passive:true});}
  const storyCard=$('storyViewer')?.querySelector('.story-viewer-card');
  if(storyCard){
    storyCard.addEventListener('pointerdown',e=>{
      if(e.target.closest('button')||e.target.closest('.story-bottom-bar'))return;
      if(e.target===$('storyViewerImage')||e.target===$('storyViewerVideo')||e.target===$('storyViewerOverlay')||e.target.closest('.story-viewer-caption'))holdStory();
    });
    document.addEventListener('pointerup',releaseStoryHold);
    document.addEventListener('pointercancel',releaseStoryHold);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)releaseStoryHold();});
  }
  if($('storyClose'))$('storyClose').addEventListener('click',closeStory);
  if($('storyPrev'))$('storyPrev').addEventListener('click',()=>moveStory(-1));
  if($('storyNext'))$('storyNext').addEventListener('click',()=>moveStory(1));
  if($('storyViewer'))$('storyViewer').addEventListener('click',e=>{if(e.target.id==='storyViewer')closeStory();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeStory();if(!$('storyViewer')?.hidden&&e.key==='ArrowRight')moveStory(1);if(!$('storyViewer')?.hidden&&e.key==='ArrowLeft')moveStory(-1);});
  const blockedProfanity=[/^(?:х[уy][йиеяю]|п[иеы]зд[а-я]*|бл[яе]д[а-я]*|бля[а-я]*|блят[а-я]*|(?:за|по|на|про|от|до|вы|у|в|раз|пере|при)?[её]б[а-я]*|муд[а-я]*|гандон[а-я]*|залуп[а-я]*|шлюх[а-я]*|п[иеы]дор[а-я]*|сук[а-я]*|су[ч4]к[а-я]*)$/i];
  function containsProfanity(value){
    const normalized=String(value||'').toLowerCase().replace(/ё/g,'е')
      .replace(/[0о]/g,'о').replace(/[3з]/g,'з').replace(/[4а]/g,'а')
      .replace(/[!|]/g,'и').replace(/[^a-zа-я0-9]+/g,' ');
    return normalized.split(/\s+/).some(word=>blockedProfanity.some(pattern=>pattern.test(word)));
  }
  const ideaForm=$('publicIdeaForm');
  if(ideaForm)ideaForm.addEventListener('submit',async e=>{
    e.preventDefault();
    const notice=$('ideaFormNotice'),button=ideaForm.querySelector('button[type="submit"]');
    if(!supabase&&!window.GOROD_API?.configured){
      if(notice)notice.textContent='Отправка временно недоступна. Попробуй немного позже.';
      return;
    }
    const payload={
      name:$('ideaName').value.trim(),
      school_class:$('ideaClass').value.trim(),
      category:$('ideaCategory').value,
      message:$('ideaMessage').value.trim()
    };
    if(!payload.name||!payload.message){
      if(notice)notice.textContent='Укажи имя и напиши текст предложения.';
      (!payload.name?$('ideaName'):$('ideaMessage')).focus();
      return;
    }
    if(containsProfanity(payload.name)||containsProfanity(payload.school_class)||containsProfanity(payload.message)){
      if(notice)notice.textContent='В предложении обнаружены недопустимые выражения. Пожалуйста, убери их и отправь идею снова.';
      return;
    }
    if(button)button.disabled=true;
    if(notice)notice.textContent='Отправляем…';
    try{
      const createdIdea=window.GOROD_API?.configured
        ?await window.GOROD_API.post('/api/ideas',payload)
        :(await supabase.from('idea_submissions').insert(payload).select('id').single()).data;
      if(!createdIdea?.idea_id&&!createdIdea?.id)throw new Error('Сервер не вернул идентификатор идеи.');
      if(!window.GOROD_API?.configured){
        try{
          const {error:notifyError}=await supabase.functions.invoke('send-idea-notification',{body:{idea_id:createdIdea?.id}});
          if(notifyError)console.warn('Уведомление администраторам об идее не отправлено:',notifyError.message);
        }catch(notifyError){console.warn('Не удалось вызвать уведомление об идее:',notifyError);}
      }
      ideaForm.reset();
      if(notice)notice.textContent='Спасибо! Идея отправлена администраторам на рассмотрение.';
    }catch(error){
      console.error('Idea submission:',error);
      if(notice)notice.textContent='Не удалось отправить идею. Проверь подключение и попробуй ещё раз позже.';
    }finally{
      if(button)button.disabled=false;
    }
  });

  function renderTeam() {
    const root=$('teamGroups'); if(!root)return;
    const order=['Наставник','Куратор','Председатель','Заместитель председателя'];
    const leadership=order.flatMap(role=>data.members.filter(m=>(m.kind||'Участник')===role));
    const others=data.members.filter(m=>!order.includes(m.kind||'Участник'));
    const card=m=>`<article class="person-card glass-panel"><div class="person-content"><span class="person-kicker">${esc(m.role||m.kind)}</span><h3>${esc(m.name)}</h3>${m.schoolClass?`<p class="person-meta">${esc(m.schoolClass)}</p>`:''}${m.committee?`<p class="person-meta">${esc(m.committee)}</p>`:''}${(m.quote||m.bio)?`<blockquote class="person-quote"><span class="quote-mark">“</span><p>${esc(m.quote||m.bio)}</p></blockquote>`:''}</div></article>`;
    let html='';
    if(leadership.length)html+=`<section class="team-group leadership-group"><div class="people-grid leadership-grid">${leadership.map(card).join('')}</div></section>`;
    if(others.length)html+=`<section class="team-group"><div class="section-heading"><div><span class="eyebrow">КОМАНДА</span><h2>Участники</h2></div><span class="count-pill">${others.length}</span></div><div class="people-grid">${others.map(card).join('')}</div></section>`;
    root.innerHTML=html||'<p class="empty-state">Состав команды скоро появится.</p>';
  }
  function renderAnnualEvent(){const s=data.settings||{};const t=$('annualEventTitle'),l=document.querySelector('.annual-event-lead'),m=document.querySelector('.annual-event-motto');if(t)t.textContent=s.concertTitle||defaults.settings.concertTitle;if(l)l.textContent=s.concertDescription||defaults.settings.concertDescription;if(m)m.textContent=s.concertNote||defaults.settings.concertNote;const facts=document.querySelectorAll('.annual-event-fact b');if(facts[0])facts[0].textContent=s.concertDate||defaults.settings.concertDate;if(facts[1])facts[1].textContent=s.concertLocation||defaults.settings.concertLocation;const img=$('annualEventPosterImage');const poster=s.concertPoster&&!String(s.concertPoster).includes('d2jqrm6oza8nb6.cloudfront.net')?s.concertPoster:'images/82a0e45d-2c89-418c-92f1-f6d4f2feb9bc.jpg';if(img)img.src=poster;}
  function openContentDetail(o){const d=$('contentDetailDialog');if(!d)return;$('contentDetailTitle').textContent=o.title||'Подробнее';$('contentDetailDescription').textContent=o.description||'';$('contentDetailKicker').textContent=o.kicker||'ПОДРОБНОСТИ';const i=$('contentDetailImage');i.hidden=!o.image;i.src=o.image||'';i.alt=o.title||'';$('contentDetailMeta').textContent=o.meta||'';if(d.showModal)d.showModal();else d.setAttribute('open','');}
  const detailDialog=$('contentDetailDialog');if(detailDialog){detailDialog.querySelector('.detail-dialog-close')?.addEventListener('click',()=>detailDialog.close());detailDialog.addEventListener('click',e=>{if(e.target===detailDialog)detailDialog.close();});}
  $('openAnnualEventDetails')?.addEventListener('click',()=>openContentDetail({title:data.settings.concertTitle||defaults.settings.concertTitle,description:data.settings.concertDescription||defaults.settings.concertDescription,image:(data.settings.concertPoster&&!String(data.settings.concertPoster).includes('d2jqrm6oza8nb6.cloudfront.net')?data.settings.concertPoster:'images/82a0e45d-2c89-418c-92f1-f6d4f2feb9bc.jpg'),kicker:'НОВОГОДНИЙ КОНЦЕРТ',meta:[data.settings.concertDate||defaults.settings.concertDate,data.settings.concertLocation||defaults.settings.concertLocation,data.settings.concertNote||defaults.settings.concertNote].join(' · ')}));
  function renderProjects() {
    const root=$('projectGrid'); if(!root)return;
    const parseDate=p=>{const m=String(p.date||'').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);return m?new Date(+m[3],+m[2]-1,+m[1]):null;},cutoff=new Date();cutoff.setDate(cutoff.getDate()-30);
    const upcoming=data.projects.filter(p=>p.status==='Планируется'),recent=data.projects.filter(p=>p.status!=='Планируется'&&(!parseDate(p)||parseDate(p)>=cutoff)),archived=data.projects.filter(p=>p.status!=='Планируется'&&parseDate(p)&&parseDate(p)<cutoff).sort((x,y)=>parseDate(y)-parseDate(x));
    const renderProject=(p,isArchived=false)=>{const soon=p.status==='Планируется';return `<button type="button" class="event-row project-detail-card ${soon?'event-upcoming':''} ${isArchived?'is-archived':''}" data-project-detail="${esc(p.id)}"><span class="event-date">${soon?'СКОРО':esc(p.date||'Дата уточняется')}</span><span class="event-copy"><span class="project-card-text"><b>${esc(p.title)}</b><small>${esc(p.description)}</small></span></span><span class="event-arrow" aria-hidden="true">↗</span></button>`;};
    root.innerHTML=upcoming.map(renderProject).join('')+recent.sort((x,y)=>(parseDate(y)||new Date(0))-(parseDate(x)||new Date(0))).map(renderProject).join('');
    const archive=$('projectArchive'),toggle=$('projectArchiveToggle');if(archive){archive.innerHTML=archived.map(p=>renderProject(p,true)).join('');archive.hidden=true;}if(toggle){toggle.hidden=!archived.length;toggle.textContent='Посмотреть старые проекты';toggle.onclick=()=>{archive.hidden=!archive.hidden;toggle.textContent=archive.hidden?'Посмотреть старые проекты':'Скрыть старые проекты';};}
    [root,archive].filter(Boolean).forEach(box=>box.querySelectorAll('[data-project-detail]').forEach(card=>card.addEventListener('click',()=>{const p=data.projects.find(item=>item.id===card.dataset.projectDetail);if(p)openContentDetail({title:p.title,description:p.description,image:p.image_url,kicker:'ПРОЕКТ «ГОРОДА ЧУДЕС»',meta:[p.date,p.status].filter(Boolean).join(' · ')});})));
  }

  // Поиск по динамическим данным, FAQ и журналу обновлений.
  const NOTIFICATION_SEEN_KEY='gorod-chudes-notifications-seen-v1';
  let revealObserver=null;
  let staticSearchItems=[];
  async function loadStaticSearchItems(){
    try{
      const response=await fetch('faq.html',{cache:'no-store'});
      if(!response.ok)throw new Error('FAQ не удалось загрузить: HTTP '+response.status);
      const markup=await response.text();
      const page=new DOMParser().parseFromString(markup,'text/html');
      const items=[];
      page.querySelectorAll('.faq-item').forEach(node=>{
        const title=node.querySelector('summary')?.textContent?.trim()||'';
        const description=[...node.querySelectorAll('p,li')].map(el=>el.textContent.trim()).filter(Boolean).join(' ');
        if(title&&node.id)items.push({type:'faq',title,description,target:'faq.html#'+node.id,label:'FAQ'});
      });
      page.querySelectorAll('.update-item').forEach(node=>{
        const title=node.querySelector('h3')?.textContent?.trim()||'';
        const description=node.querySelector('p')?.textContent?.trim()||'';
        if(title&&node.id)items.push({type:'update',title,description,target:'faq.html#'+node.id,label:'Обновление сайта'});
      });
      staticSearchItems=items;
    }catch(error){
      console.warn('Не удалось подготовить поиск по FAQ и обновлениям:',error);
    }
  }
  function siteSearchItems(){
    const items=[{
      type:'about',
      title:data.settings.homeTitle||'Город ЧУДЕС',
      description:data.settings.homeText||'Ученическое самоуправление второго корпуса МБОУ СОШ №12.',
      target:'#about',
      label:'О самоуправлении'
    }];
    (data.members||[]).forEach(m=>items.push({type:'team',title:m.name,description:[m.role,m.schoolClass,m.committee].filter(Boolean).join(' · '),target:'#team',label:'Команда'}));
    (data.committees||[]).forEach(c=>items.push({type:'committee',title:c.name,description:[c.description,c.chair].filter(Boolean).join(' · '),target:'#committeesSection',label:'Комитет'}));
    (data.projects||[]).forEach(p=>items.push({type:'project',title:p.title,description:[p.description,p.status,p.date].filter(Boolean).join(' · '),target:'#projects',label:'Проект или событие'}));
    (data.gallery||[]).forEach(g=>items.push({type:'gallery',title:g.caption||'Фотография',description:'Фотография из галереи',target:'#gallery',label:'Галерея'}));
    sortedStories().forEach((s,i)=>items.push({type:'story',title:s.title,description:s.overlay?.text||'Фотоистория',target:'#stories',label:'История',storyIndex:i}));
    return [...items,...staticSearchItems];
  }
  function renderSearchResults(query=''){
    const root=$('siteSearchResults');if(!root)return;
    const q=String(query||'').trim().toLocaleLowerCase('ru');
    if(!q){root.innerHTML='<div class="site-search-empty">Введите запрос — найдём людей, комитеты, события и публикации.</div>';return;}
    const matches=siteSearchItems().filter(item=>(item.title+' '+item.description+' '+item.label).toLocaleLowerCase('ru').includes(q)).slice(0,12);
    root.innerHTML=matches.length?matches.map((item,i)=>'<button type="button" class="site-search-result" data-search-index="'+i+'"><span class="search-result-type">'+esc(item.label)+'</span><span class="search-result-title">'+esc(item.title)+'</span><small>'+esc(item.description)+'</small><span class="search-result-arrow">↗</span></button>').join(''):'<div class="site-search-empty">Ничего не найдено. Попробуй другое слово.</div>';
    root.querySelectorAll('[data-search-index]').forEach((button,i)=>button.addEventListener('click',()=>{
      const item=matches[i];closeSiteSearch();
      if(item.type==='story')openStory(item.storyIndex);
      else if(item.target?.startsWith('#'))document.querySelector(item.target)?.scrollIntoView({behavior:'smooth',block:'start'});
      else if(item.target)window.location.href=item.target;
    }));
  }
  function openSiteSearch(){
    const overlay=$('siteSearchOverlay');if(!overlay)return;
    overlay.hidden=false;document.body.classList.add('site-tools-open');
    renderSearchResults('');setTimeout(()=>$('siteSearchInput')?.focus(),40);
  }
  function closeSiteSearch(){
    const overlay=$('siteSearchOverlay');if(overlay)overlay.hidden=true;
    document.body.classList.remove('site-tools-open');
  }
  let broadcastHistory=[];
  async function loadBroadcastHistory(){
    try{
      if(window.GOROD_API?.configured) {
        const content=await window.GOROD_API.get('/api/admin/content');
        broadcastHistory=Array.isArray(content?.broadcasts)?content.broadcasts:[];
        data.broadcasts=broadcastHistory;
        if(lastSavedData)lastSavedData.broadcasts=clone(broadcastHistory);
      } else {
        if(!supabase)return;
        const {data:row,error}=await supabase.from('site_content').select('broadcasts').eq('id',1).maybeSingle();
        if(error)throw error;
        broadcastHistory=Array.isArray(row?.broadcasts)?row.broadcasts:[];
      }
      initializeNotificationBaseline();
      renderNotificationCenter();
    }catch(error){
      console.warn('Не удалось загрузить историю рассылок:',error?.message||error);
    }
  }
  function notificationItems(){
    return broadcastHistory.map(item=>({
      key:'broadcast:'+String(item.id||item.created_at||item.title),
      type:'broadcast',
      title:item.title||'Уведомление «Город ЧУДЕС»',
      description:item.message||'',
      date:item.created_at||'',
      target:item.url||'./',
      sent:Number(item.sent)||0
    })).sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  }
  function readSeenNotifications(){
    try{
      const saved=JSON.parse(localStorage.getItem(NOTIFICATION_SEEN_KEY)||'[]');
      return Array.isArray(saved)?saved.filter(key=>typeof key==='string'):[];
    }catch{return [];}
  }
  function initializeNotificationBaseline(){
    try{
      if(localStorage.getItem(NOTIFICATION_SEEN_KEY)===null){
        saveSeenNotifications(notificationItems().map(item=>item.key));
      }
    }catch{}
  }
  function saveSeenNotifications(keys){
    try{localStorage.setItem(NOTIFICATION_SEEN_KEY,JSON.stringify([...new Set(keys.filter(key=>typeof key==='string'))]));}catch{}
  }
  function renderNotificationCenter(){
    const root=$('notificationCenterList');if(!root)return;
    const items=notificationItems(),seen=readSeenNotifications();
    const unread=items.filter(item=>!seen.includes(item.key)).length;
    const badge=$('notificationBadge');
    if(badge){badge.hidden=unread===0;badge.textContent=unread>9?'9+':String(unread);}
    const markAllButton=$('markNotificationsRead');
    if(markAllButton){markAllButton.hidden=unread===0;markAllButton.style.display=unread>0?'':'none';}
    root.innerHTML=items.length?items.map(item=>'<article class="notification-entry '+(seen.includes(item.key)?'is-read':'is-unread')+'" data-notification-key="'+esc(item.key)+'"><span class="notification-entry-dot"></span><span class="notification-entry-copy"><b>'+esc(item.title)+'</b><small>'+esc(item.description)+'</small><small class="notification-entry-meta">'+(item.date?new Date(item.date).toLocaleString('ru-RU'):'')+(item.sent?' · доставлено: '+item.sent:'')+'</small></span><a class="notification-entry-arrow" href="'+esc(item.target)+'" aria-label="Открыть ссылку">↗</a></article>').join(''):'<div class="site-search-empty">Пока не было отправленных рассылок. Загляни позже!</div>';
    root.querySelectorAll('.notification-entry-arrow').forEach(link=>link.addEventListener('click',()=>{
      const key=link.closest('[data-notification-key]')?.dataset.notificationKey;
      if(key)saveSeenNotifications([...readSeenNotifications(),key]);
    }));
  }
  function openNotificationCenter(){
    const overlay=$('notificationOverlay');if(!overlay)return;
    renderNotificationCenter();loadBroadcastHistory();overlay.hidden=false;document.body.classList.add('site-tools-open');
  }
  function closeNotificationCenter(){
    const overlay=$('notificationOverlay');if(overlay)overlay.hidden=true;
    document.body.classList.remove('site-tools-open');
  }
  function initSiteTools(){
    $('openSiteSearch')?.addEventListener('click',openSiteSearch);
    $('closeSiteSearch')?.addEventListener('click',closeSiteSearch);
    $('siteSearchInput')?.addEventListener('input',e=>renderSearchResults(e.target.value));
    $('siteSearchOverlay')?.addEventListener('click',e=>{if(e.target.id==='siteSearchOverlay')closeSiteSearch();});
    $('openNotificationCenter')?.addEventListener('click',openNotificationCenter);
    $('closeNotificationCenter')?.addEventListener('click',closeNotificationCenter);
    $('notificationOverlay')?.addEventListener('click',e=>{if(e.target.id==='notificationOverlay')closeNotificationCenter();});
    $('markNotificationsRead')?.addEventListener('click',()=>{
      const root=$('notificationCenterList'),items=root?.querySelectorAll('.notification-entry.is-unread')||[];
      if(!items.length)return;
      items.forEach((item,index)=>{item.style.setProperty('--read-delay',(index*35)+'ms');item.classList.add('is-marking-read');});
      const finish=()=>{saveSeenNotifications(notificationItems().map(item=>item.key));renderNotificationCenter();};
      window.setTimeout(finish,480);
    });
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'){closeSiteSearch();closeNotificationCenter();}
      if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openSiteSearch();}
    });
    renderNotificationCenter();
    loadBroadcastHistory();
    loadStaticSearchItems().then(()=>{
      if(!$('siteSearchOverlay')?.hidden)renderSearchResults($('siteSearchInput')?.value||'');
    });
    window.addEventListener('online', loadBroadcastHistory);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) loadBroadcastHistory();
    });
  }
  function prepareImageSkeletons(){
    document.querySelectorAll('.gallery-item img,.project-image,.story-ring img').forEach(img=>{
      if(img.dataset.skeletonReady)return;
      img.dataset.skeletonReady='1';img.classList.add('media-loading');
      const finish=()=>{img.classList.remove('media-loading');img.classList.toggle('media-failed',!img.naturalWidth);};
      if(img.complete)finish();else{img.addEventListener('load',finish,{once:true});img.addEventListener('error',finish,{once:true});}
    });
  }
  function prepareRevealTransitions(){
    if(!('IntersectionObserver'in window))return;
    if(!revealObserver){
      revealObserver=new IntersectionObserver(entries=>entries.forEach(entry=>{
        if(entry.isIntersecting){entry.target.classList.add('is-revealed');revealObserver.unobserve(entry.target);}
      }),{threshold:.08,rootMargin:'0px 0px -35px 0px'});
    }
    document.querySelectorAll('.section-shell,.feature-card,.committee-card,.person-card,.project-card,.gallery-item').forEach(el=>{
      if(el.dataset.revealReady)return;
      el.dataset.revealReady='1';el.classList.add('reveal-on-scroll');revealObserver.observe(el);
    });
  }


  function trackPublicPageVisit() {
    if ((!supabase&&!window.GOROD_API?.configured) || $('adminLogin') || $('adminWorkspace')) return;
    try {
      let visitorId = sessionStorage.getItem('gorod-chudes-visit-session');
      if (!visitorId) {
        visitorId = (window.crypto && crypto.randomUUID)
          ? crypto.randomUUID()
          : 'xxxxxxxxyxxx4xxxyxxxyxxxxxxxxxxx'.replace(/[xy]/g, ch => {
              const r = Math.random() * 16 | 0;
              return (ch === 'x' ? r : (r & 3 | 8)).toString(16);
            });
        sessionStorage.setItem('gorod-chudes-visit-session', visitorId);
      }
      const pagePath = (location.pathname || '/').slice(0, 200);
      if(window.GOROD_API?.configured)window.GOROD_API.post('/api/analytics/visit',{visitor_id:visitorId,page_path:pagePath}).catch(error=>console.warn('Не удалось записать посещение:',error.message));
      else supabase.from('site_visits').insert({ visitor_id: visitorId, page_path: pagePath })
        .then(({ error }) => { if (error) console.warn('Не удалось записать посещение:', error.message); });
    } catch (error) {
      console.warn('Аналитика посещаемости недоступна:', error);
    }
  }

  async function loadSiteAnalytics() {
    const status = $('analyticsStatus');
    const summary = $('analyticsSummary');
    const daily = $('analyticsDaily');
    const pages = $('analyticsPages');
    if ((!supabase&&!window.GOROD_API?.configured) || !summary || !daily || !pages) return;
    if (status) status.textContent = 'Загружаем статистику…';
    try {
      if(window.GOROD_API?.configured) {
        const result=await window.GOROD_API.get('/api/admin/analytics');
        summary.innerHTML=[
          ['Всего просмотров',result.total||0],
          ['Просмотров за 30 дней',result.recent||0],
          ['Сессий за 30 дней',result.sessions||0]
        ].map(([label,value])=>'<div class="analytics-stat"><b>'+Number(value).toLocaleString('ru-RU')+'</b><span>'+label+'</span></div>').join('');
        const dayMap=new Map();
        for(let offset=6;offset>=0;offset--){const date=new Date();date.setHours(0,0,0,0);date.setDate(date.getDate()-offset);dayMap.set(date.toISOString().slice(0,10),0);}
        (result.daily||[]).forEach(row=>{if(dayMap.has(row.day))dayMap.set(row.day,Number(row.count)||0);});
        const maxDay=Math.max(1,...dayMap.values());
        daily.innerHTML='<h3>Посещения за 7 дней</h3><div class="analytics-bars">'+[...dayMap.entries()].map(([key,value])=>{const label=new Date(key+'T12:00:00').toLocaleDateString('ru-RU',{day:'2-digit',month:'short'});return '<div class="analytics-bar-item"><span>'+value+'</span><i style="height:'+Math.max(4,value/maxDay*100)+'%"></i><small>'+label+'</small></div>';}).join('')+'</div>';
        const pageNames={'index.html':'Главная','ideas.html':'Предложить идею','projects.html':'Проекты','team.html':'Команда','faq.html':'FAQ'};
        const pageLabel=path=>{const leaf=String(path||'').split('/').filter(Boolean).pop()||'index.html';return pageNames[leaf]||String(path||'').replace(/[<>&"]/g,'');};
        pages.innerHTML='<h3>Популярные страницы · 30 дней</h3>'+((result.pages||[]).length?(result.pages||[]).slice(0,6).map(row=>'<div class="analytics-page-row"><span>'+pageLabel(row.page_path)+'</span><b>'+Number(row.count||0)+'</b></div>').join(''):'<p class="admin-help">Пока нет посещений.</p>');
        if(status)status.textContent='Обновлено: '+new Date().toLocaleString('ru-RU')+'. Уникальные посетители считаются по анонимным сессиям браузера.';
        return;
      }
      const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
      const [allResult, recentResult] = await Promise.all([
        supabase.from('site_visits').select('id', { count: 'exact', head: true }),
        supabase.from('site_visits').select('visitor_id,page_path,visited_at', { count: 'exact' })
          .gte('visited_at', since).order('visited_at', { ascending: false }).limit(5000)
      ]);
      if (allResult.error) throw allResult.error;
      if (recentResult.error) throw recentResult.error;
      const rows = recentResult.data || [];
      const uniqueSessions = new Set(rows.map(row => row.visitor_id)).size;
      const totalRecent = recentResult.count ?? rows.length;
      summary.innerHTML = [
        ['Всего просмотров', allResult.count ?? 0],
        ['Просмотров за 30 дней', totalRecent],
        ['Сессий за 30 дней', uniqueSessions]
      ].map(([label, value]) => '<div class="analytics-stat"><b>' + Number(value).toLocaleString('ru-RU') + '</b><span>' + label + '</span></div>').join('');
      const dayMap = new Map();
      for (let offset = 6; offset >= 0; offset--) {
        const date = new Date(); date.setHours(0,0,0,0); date.setDate(date.getDate() - offset);
        dayMap.set(date.toISOString().slice(0,10), 0);
      }
      rows.forEach(row => {
        const key = new Date(row.visited_at).toISOString().slice(0,10);
        if (dayMap.has(key)) dayMap.set(key, dayMap.get(key) + 1);
      });
      const maxDay = Math.max(1, ...dayMap.values());
      daily.innerHTML = '<h3>Посещения за 7 дней</h3><div class="analytics-bars">' +
        [...dayMap.entries()].map(([key, value]) => {
          const label = new Date(key + 'T12:00:00').toLocaleDateString('ru-RU', { day: '2-digit', month: 'short' });
          return '<div class="analytics-bar-item"><span>' + value + '</span><i style="height:' + Math.max(4, value / maxDay * 100) + '%"></i><small>' + label + '</small></div>';
        }).join('') + '</div>';
      const pageCounts = new Map();
      rows.forEach(row => pageCounts.set(row.page_path, (pageCounts.get(row.page_path) || 0) + 1));
      const pageNames = { 'index.html':'Главная', 'ideas.html':'Предложить идею', 'projects.html':'Проекты', 'team.html':'Команда', 'faq.html':'FAQ' };
      const pageLabel = path => {
        const leaf = path.split('/').filter(Boolean).pop() || 'index.html';
        return pageNames[leaf] || path.replace(/[<>&"]/g,'');
      };
      const sortedPages = [...pageCounts.entries()].sort((a,b) => b[1]-a[1]).slice(0,6);
      pages.innerHTML = '<h3>Популярные страницы · 30 дней</h3>' +
        (sortedPages.length ? sortedPages.map(([path,count]) => '<div class="analytics-page-row"><span>' + pageLabel(path) + '</span><b>' + count + '</b></div>').join('') : '<p class="admin-help">Пока нет посещений.</p>');
      if (status) status.textContent = rows.length >= 5000 ? 'Показаны последние 5 000 посещений за 30 дней; счётчики просмотров учитывают все записи.' : 'Обновлено: ' + new Date().toLocaleString('ru-RU') + '. Уникальные посетители считаются по анонимным сессиям браузера.';
    } catch (error) {
      console.error('Analytics load error:', error);
      if (status) status.textContent = 'Не удалось загрузить аналитику: ' + (error.message || 'ошибка доступа');
    }
  }
  function initGalleryLightbox() {
    if (document.body.dataset.galleryLightboxReady === '1') return;
    document.body.dataset.galleryLightboxReady = '1';
    const overlay = document.createElement('div');
    overlay.className = 'gallery-lightbox';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Просмотр фотографии');
    overlay.innerHTML = '<button class="gallery-lightbox-close" type="button" aria-label="Закрыть просмотр">×</button><button class="gallery-lightbox-prev" type="button" aria-label="Предыдущее фото">‹</button><figure class="gallery-lightbox-figure"><img alt=""><figcaption></figcaption></figure><button class="gallery-lightbox-next" type="button" aria-label="Следующее фото">›</button>';
    document.body.appendChild(overlay);
    const image = overlay.querySelector('img');
    const caption = overlay.querySelector('figcaption');
    let current = 0;
    const galleryImages = () => [...document.querySelectorAll('#galleryGrid .gallery-item img')];
    const show = index => {
      const images = galleryImages();
      if (!images.length) return;
      current = (index + images.length) % images.length;
      const source = images[current];
      image.src = source.currentSrc || source.src;
      image.alt = source.alt || '';
      caption.textContent = source.closest('figure')?.querySelector('figcaption')?.textContent || source.alt || '';
      overlay.hidden = false;
      document.body.classList.add('gallery-lightbox-open');
      overlay.querySelector('.gallery-lightbox-close').focus({preventScroll:true});
    };
    const close = () => {
      overlay.hidden = true;
      document.body.classList.remove('gallery-lightbox-open');
      image.removeAttribute('src');
    };
    document.addEventListener('click', event => {
      const target = event.target;
      if (target instanceof HTMLImageElement && target.closest('#galleryGrid .gallery-item')) {
        event.preventDefault();
        show(galleryImages().indexOf(target));
      }
    });
    overlay.addEventListener('click', event => {
      if (event.target === overlay || event.target.closest('.gallery-lightbox-close')) close();
      else if (event.target.closest('.gallery-lightbox-prev')) show(current - 1);
      else if (event.target.closest('.gallery-lightbox-next')) show(current + 1);
    });
    document.addEventListener('keydown', event => {
      if (overlay.hidden) return;
      if (event.key === 'Escape') close();
      if (event.key === 'ArrowLeft') show(current - 1);
      if (event.key === 'ArrowRight') show(current + 1);
    });
  }

  function render() { syncImages(); renderHome(); renderTeam(); renderProjects(); prepareImageSkeletons(); prepareRevealTransitions(); renderNotificationCenter(); }
  document.addEventListener('gorod-data-changed',()=>{data=readData();syncImages();renderHome();renderTeam();renderProjects();});
  if($('menuToggle')) { $('menuToggle').addEventListener('click',()=>{const open=$('mainNav').classList.toggle('open');$('menuToggle').classList.toggle('is-open',open);$('menuToggle').setAttribute('aria-expanded',String(open));$('menuToggle').setAttribute('aria-label',open?'Закрыть меню':'Открыть меню');}); document.querySelectorAll('#mainNav a').forEach(a=>a.addEventListener('click',()=>{$('mainNav').classList.remove('open');$('menuToggle').classList.remove('is-open');$('menuToggle').setAttribute('aria-expanded','false');})); }
  if($('year'))$('year').textContent=new Date().getFullYear();
  function boot() {
    initGalleryLightbox();
    initSiteTools();
    // Сначала показываем содержимое из локальной копии/встроенных данных.
    // Запрос к Supabase не должен блокировать отрисовку всей страницы.
    render();
    trackPublicPageVisit();
    watchRemoteData();
    if ($('adminNotice')) initAdminGate();
    loadRemoteData()
      .then(() => { render(); loadBroadcastHistory(); })
      .catch(error => console.warn('Не удалось обновить данные сайта:', error));
  }
  boot();

  function adminGreetingPeriod() {
    const hour = new Date().getHours();
    if (hour >= 5 && hour < 11) return { text: 'Доброе утро', theme: 'morning' };
    if (hour >= 11 && hour < 17) return { text: 'Добрый день', theme: 'day' };
    if (hour >= 17 && hour < 22) return { text: 'Добрый вечер', theme: 'evening' };
    return { text: 'Доброй ночи', theme: 'night' };
  }
  async function showAdminGreeting(user) {
    const target = $('adminGreeting');
    if (!target || !user) return;
    let profile=null,error=null;
    if (supabase && user.id) ({data:profile,error}=await supabase.from('admin_profiles').select('full_name').eq('user_id',user.id).maybeSingle());
    const name = user.full_name || (!error && profile?.full_name) || 'Администратор';
    const period = adminGreetingPeriod();
    target.hidden = false;
    target.className = 'admin-greeting is-' + period.theme + ' is-intro';
    target.innerHTML = `<div class="admin-greeting-brand"><img src="assets/logo.png" alt=""><span>ГОРОД ЧУДЕС</span></div><div class="admin-greeting-copy"><span class="admin-greeting-kicker">КАБИНЕТ АДМИНИСТРАТОРА</span><h2>${esc(period.text)},<br><strong>${esc(name)}</strong></h2></div><span class="admin-greeting-orb" aria-hidden="true"></span><span class="admin-greeting-horizon" aria-hidden="true"></span>`;
    window.setTimeout(() => {
      target.classList.add('is-leaving');
      window.setTimeout(() => {
        target.hidden = true;
        target.classList.remove('is-intro', 'is-leaving');
      }, 380);
    }, 2000);
  }
  function initAdminGate() {
    const login = $('adminLogin'), workspace = $('adminWorkspace'), form = $('adminLoginForm');
    const username = $('adminUsername'), password = $('adminPassword'), error = $('loginError');
    const workerMode = !!window.GOROD_API?.configured;
    async function openWorkspace(user) {
      await loadRemoteData(); render();
      login.hidden = true; workspace.hidden = false;
      const tabs=$('adminHeaderTabs'); if(tabs)tabs.hidden=false;
      const toggle=$('adminMenuToggle'); if(toggle)toggle.hidden=false;
      await showAdminGreeting(user); initAdmin();
    }
    if (workerMode) {
      window.GOROD_API.get('/api/admin/me').then(user=>{
        if(user.authenticated) openWorkspace(user).catch(e=>{error.textContent=e.message;error.hidden=false;});
      }).catch(()=>{});
    } else if (supabase) {
      supabase.auth.getSession().then(({data})=>{if(data.session)openWorkspace(data.session.user);});
    } else {
      error.textContent='Сервис входа временно недоступен.'; error.hidden=false;
    }
    form.addEventListener('submit',async event=>{
      event.preventDefault(); error.hidden=true;
      const submit=form.querySelector('button[type="submit"],button:not([type])');
      if(submit)submit.disabled=true;
      try {
        if(workerMode) {
          const user=await window.GOROD_API.post('/api/admin/login',{username:username.value.trim(),password:password.value});
          window.GOROD_API.setSession(user.access_token);
          password.value=''; await openWorkspace(user);
        } else {
          if(!supabase)throw new Error('Сервис входа временно недоступен.');
          const {data:loginData,error:loginError}=await supabase.functions.invoke('admin-login',{body:{username:username.value.trim(),password:password.value}});
          if(loginError||!loginData?.access_token||!loginData?.refresh_token)throw new Error('Не удалось войти. Проверьте логин и пароль.');
          const {data:sessionData,error:sessionError}=await supabase.auth.setSession({access_token:loginData.access_token,refresh_token:loginData.refresh_token});
          if(sessionError||!sessionData.session)throw new Error('Не удалось создать защищённую сессию. Повторите вход.');
          const {data:record,error:checkError}=await supabase.from('admin_users').select('user_id').eq('user_id',sessionData.session.user.id).maybeSingle();
          if(checkError||!record){await supabase.auth.signOut();throw new Error('У этой учётной записи нет прав администратора.');}
          password.value=''; await openWorkspace(sessionData.session.user);
        }
      } catch(e) { error.textContent=e?.message||'Не удалось войти. Проверьте логин и пароль.'; error.hidden=false; }
      finally { if(submit)submit.disabled=false; }
    });
    $('adminLogout').addEventListener('click',async()=>{
      try { if(workerMode){await window.GOROD_API.post('/api/admin/logout',{});window.GOROD_API.clearSession();} else if(supabase)await supabase.auth.signOut(); } catch(e){console.warn('Logout:',e);}
      workspace.hidden=true; const tabs=$('adminHeaderTabs');if(tabs)tabs.hidden=true;
      const toggle=$('adminMenuToggle');if(toggle){toggle.hidden=true;toggle.setAttribute('aria-expanded','false');}
      document.body.classList.remove('admin-menu-open');login.hidden=false;password.value='';error.hidden=true;username.focus();
    });
  }
  function initAdmin() {
    const storageModeDescription=$('storageModeDescription'),migrateStorageMedia=$('migrateStorageMedia'),migrateStorageStatus=$('migrateStorageStatus');
    const workerMode=!!window.GOROD_API?.configured;
    if(storageModeDescription&&workerMode)storageModeDescription.textContent='Изменения сохраняются в GitHub и становятся доступны посетителям сайта. Старые фотографии ещё могут храниться в Supabase; их можно безопасно скопировать в GitHub кнопкой ниже.';
    if(migrateStorageMedia){
      migrateStorageMedia.hidden=!workerMode;
      migrateStorageMedia.addEventListener('click',async()=>{
        if(!window.GOROD_API?.configured)return;
        if(!confirm('Скопировать все найденные старые фотографии из Supabase Storage в GitHub и обновить ссылки на сайте? Исходные файлы в Supabase удаляться не будут.'))return;
        migrateStorageMedia.disabled=true;
        if(migrateStorageStatus)migrateStorageStatus.textContent='Переносим фотографии… Не закрывайте страницу.';
        try{
          const result=await window.GOROD_API.post('/api/admin/migrate-storage-media',{});
          if(!result.migrated){
            if(migrateStorageStatus)migrateStorageStatus.textContent='Старых фотографий для переноса не найдено.';
            migrateStorageMedia.disabled=false;
            return;
          }
          await loadRemoteData();
          renderAdmin();
          if(migrateStorageStatus)migrateStorageStatus.textContent='Перенесено файлов: '+result.migrated+'. Ссылки обновлены. GitHub Pages ещё публикует файлы, поэтому изображения могут появиться через минуту.';
          migrateStorageMedia.disabled=true;
        }catch(error){
          console.error('Legacy media migration failed:',error);
          if(migrateStorageStatus)migrateStorageStatus.textContent='Перенос не завершён: '+(error.message||'ошибка');
          migrateStorageMedia.disabled=false;
        }
      });
    }
    const analyticsRefresh = $('analyticsRefresh');
    if (analyticsRefresh) analyticsRefresh.addEventListener('click', loadSiteAnalytics);
    const menuToggle=$('adminMenuToggle');
    const adminMenu=$('adminHeaderTabs');
    if(menuToggle&&adminMenu){
      menuToggle.addEventListener('click',()=>{
        const opened=document.body.classList.toggle('admin-menu-open');
        menuToggle.setAttribute('aria-expanded',String(opened));
        menuToggle.setAttribute('aria-label',opened?'Закрыть меню разделов':'Открыть меню разделов');
      });
      document.addEventListener('click',event=>{
        const path=typeof event.composedPath==='function'?event.composedPath():[];
        const insideMenu=adminMenu.contains(event.target)||path.includes(adminMenu);
        const insideToggle=menuToggle.contains(event.target)||path.includes(menuToggle);
        if(document.body.classList.contains('admin-menu-open')&&!insideMenu&&!insideToggle){
          document.body.classList.remove('admin-menu-open');menuToggle.setAttribute('aria-expanded','false');
        }
      });
      document.addEventListener('keydown',event=>{if(event.key==='Escape'){document.body.classList.remove('admin-menu-open');menuToggle.setAttribute('aria-expanded','false');}});
    }
    const adminTabButtons=[...document.querySelectorAll('[data-tab]')];
    adminTabButtons.forEach(button=>button.addEventListener('click',()=>{
      adminTabButtons.forEach(b=>b.classList.toggle('active',b===button));
      document.body.classList.remove('admin-menu-open');
      if(menuToggle)menuToggle.setAttribute('aria-expanded','false');
      document.querySelectorAll('.admin-tab').forEach(panel=>panel.hidden=panel.id!=='tab-'+button.dataset.tab);
      if (window.matchMedia('(max-width: 760px)').matches) button.scrollIntoView({block:'nearest',inline:'center',behavior:'smooth'});
      if (button.dataset.tab === 'analytics') loadSiteAnalytics();
    }));
    const adminMenuSearch=$('adminMenuSearch');
    if(adminMenuSearch)adminMenuSearch.addEventListener('input',()=>{
      const query=adminMenuSearch.value.trim().toLocaleLowerCase('ru');
      adminTabButtons.forEach(button=>{button.hidden=!button.textContent.toLocaleLowerCase('ru').includes(query);});
    });
    const enableAdminIdeaPush=$('enableAdminIdeaPush');
    if(enableAdminIdeaPush)enableAdminIdeaPush.addEventListener('click',async()=>{
      const status=$('adminIdeaPushStatus');
      enableAdminIdeaPush.disabled=true;
      if(status)status.textContent='Подключаем уведомления…';
      try{
        if((!supabase&&!window.GOROD_API?.configured)||!('serviceWorker'in navigator)||!('PushManager'in window)||!('Notification'in window))throw new Error('Браузер не поддерживает push-уведомления.');
        const permission=await Notification.requestPermission();
        if(permission!=='granted')throw new Error('Разрешение на уведомления не предоставлено.');
        const publicKey='BJUkZ3qO_GhUMalfWw8D8FQ5yL9APtk_QaVrE0d3iDWuLRXNxTqV3RFx-VCrYIJY__YIJYwU4f0fOCNMoYh55i0';
        const padding='='.repeat((4-publicKey.length%4)%4);
        const raw=atob((publicKey+padding).replace(/-/g,'+').replace(/_/g,'/'));
        const applicationServerKey=Uint8Array.from([...raw].map(c=>c.charCodeAt(0)));
        const registration=await navigator.serviceWorker.register('./sw.js');
        let subscription=await registration.pushManager.getSubscription();
        if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey});
        const json=subscription.toJSON();
        if(window.GOROD_API?.configured)await window.GOROD_API.post('/api/admin/push-subscription',{subscription:json});
        else {
          const {error}=await supabase.rpc('register_admin_push_subscription',{p_endpoint:json.endpoint,p_p256dh:json.keys.p256dh,p_auth:json.keys.auth});
          if(error)throw error;
        }
        if(status)status.textContent='Готово! Это устройство будет получать уведомления о новых идеях.';
        enableAdminIdeaPush.textContent='Уведомления администратора включены';
      }catch(error){
        console.error('Admin idea push registration:',error);
        if(status)status.textContent=error.message||'Не удалось включить уведомления.';
      }finally{enableAdminIdeaPush.disabled=false;}
    });
    const pushBroadcastForm=$('pushBroadcastForm');
    if(pushBroadcastForm)pushBroadcastForm.addEventListener('submit',async event=>{
      event.preventDefault();
      const title=val('pushBroadcastTitle');
      const message=val('pushBroadcastMessage');
      const rawUrl=val('pushBroadcastUrl')||'./';
      const result=$('pushBroadcastResult');
      const button=$('pushBroadcastButton');
      if(!title||!message){if(result)result.textContent='Заполните заголовок и текст уведомления.';return;}
      let targetUrl;
      try{
        const parsed=new URL(rawUrl,window.location.href);
        if(!['http:','https:'].includes(parsed.protocol))throw new Error();
        targetUrl=parsed.href;
      }catch{if(result)result.textContent='Укажите корректную ссылку, начинающуюся с https:// или относительный адрес.';return;}
      if(!confirm('Отправить это уведомление всем подписчикам?\\n\\n'+title+'\\n'+message))return;
      if(!supabase&&!window.GOROD_API?.configured){if(result)result.textContent='Сервис уведомлений не подключён.';return;}
      button.disabled=true;
      button.textContent='Отправляем…';
      if(result)result.textContent='Выполняется рассылка…';
      try{
        let response;
        if(window.GOROD_API?.configured)response=await window.GOROD_API.post('/api/admin/notifications/broadcast',{title,message,url:targetUrl});
        else {
          const {data,error}=await supabase.functions.invoke('send-notifications',{body:{title,message,url:targetUrl}});
          if(error)throw error;
          response=data;
        }
        if(!response||typeof response.sent!=='number')throw new Error(response?.error||response?.message||'Сервер вернул неожиданный ответ.');
        const summary='Успешно отправлено: '+response.sent+'. Ошибок: '+(response.failed||0)+'. Удалено недействительных подписок: '+(response.removed||0)+'.';
        if(result)result.textContent=response.sent===0&&!response.failed?'Подписчиков пока нет. '+summary:summary;
        notify(response.sent>0?'Рассылка завершена. '+summary:'Рассылка обработана. '+summary);
        if(response.failed>0)console.warn('Some push notifications failed:',response);
        if(response.history_item) {
          broadcastHistory=[response.history_item,...broadcastHistory].slice(0,100);
          data.broadcasts=broadcastHistory;
          lastSavedData=clone(data);
          try{localStorage.setItem(KEY,JSON.stringify(data));}catch{}
          renderNotificationCenter();
        }
      }catch(error){
        console.error('Manual push broadcast failed:',error);
        if(result)result.textContent='Не удалось отправить уведомление: '+(error.message||'ошибка сервера');
        notify('Не удалось отправить уведомление. Проверьте соединение и настройки push-моста.');
      }finally{
        button.disabled=false;
        button.textContent='Отправить всем';
      }
    });
    const makeId=prefix=>prefix+'-'+Date.now()+'-'+Math.random().toString(36).slice(2,7);
    const val=id=>$(id).value.trim();
    function collectWorkerMediaPaths(value, paths=new Set()) {
      if(typeof value==='string') {
        try {
          const url=new URL(value,window.location.href);
          const siteRoot=window.location.pathname.split('/').filter(Boolean)[0]||'gorodchudes3';
          const marker='/'+siteRoot+'/uploads/';
          const index=url.pathname.indexOf(marker);
          const uploadsIndex=url.pathname.indexOf('/uploads/');
          if(url.hostname==='gorogchudes12.github.io'&&index>=0&&uploadsIndex>=0)paths.add(decodeURIComponent(url.pathname.slice(uploadsIndex+1)));
        } catch {}
      } else if(Array.isArray(value)) value.forEach(item=>collectWorkerMediaPaths(item,paths));
      else if(value&&typeof value==='object') Object.values(value).forEach(item=>collectWorkerMediaPaths(item,paths));
      return [...paths];
    }
    async function cleanupRemovedMedia(value) {
      if(!window.GOROD_API?.configured)return;
      for(const path of collectWorkerMediaPaths(value)) {
        try { await window.GOROD_API.deleteUpload(path); }
        catch(error) { console.info('Медиафайл оставлен, так как он ещё используется или не может быть удалён:',path,error.message); }
      }
    }
    async function uploadMediaFile(file, folder='uploads') {
      if(window.GOROD_API?.configured) {
        const result=await window.GOROD_API.upload('/api/admin/upload',file,folder);
        if(!result?.url)throw new Error('API не вернул ссылку на загруженный файл.');
        return {url:result.url,path:result.path||''};
      }
      if(!supabase)throw new Error('Хранилище недоступно. Обновите страницу и войдите в кабинет заново.');
      const safeFolder=String(folder||'uploads').replace(/^\/+|\/+$/g,'');
      const path=safeFolder+'/'+Date.now()+'-'+Math.random().toString(36).slice(2,9)+'-'+String(file.name||'file').replace(/[^a-zA-Z0-9._-]+/g,'-');
      const {error}=await supabase.storage.from('site-images').upload(path,file,{contentType:file.type||'application/octet-stream',upsert:false});
      if(error)throw error;
      const {data:publicData}=supabase.storage.from('site-images').getPublicUrl(path);
      if(!publicData?.publicUrl)throw new Error('Хранилище не вернуло публичную ссылку.');
      return {url:publicData.publicUrl,path};
    }
    async function compressImage(file, callback) {
      if(!file)return;
      if(!file.type.startsWith('image/')){notify('Выберите файл изображения.');return;}
      const reader=new FileReader(); reader.onload=()=>{
        const img=new Image(); img.onload=()=>{
          const max=1800,scale=Math.min(1,max/Math.max(img.width,img.height));
          const canvas=document.createElement('canvas');canvas.width=Math.round(img.width*scale);canvas.height=Math.round(img.height*scale);
          canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
          canvas.toBlob(async blob=>{
            if(!blob){notify('Не удалось обработать изображение.');return;}
            try{
              const prepared=new File([blob],'site-image.jpg',{type:'image/jpeg'});
              const uploaded=await uploadMediaFile(prepared,'uploads');
              callback(uploaded.url);
            }catch(error){console.error(error);notify('Не удалось загрузить фотографию: '+(error.message||'ошибка'));}
          },'image/jpeg',.82);
        };img.onerror=()=>notify('Не удалось прочитать изображение.');img.src=reader.result;
      };reader.readAsDataURL(file);
    }
    function preview(fileInput,previewId,targetId){$(fileInput).addEventListener('change',e=>compressImage(e.target.files[0],url=>{$(targetId).value=url;$(previewId).src=url;$(previewId).hidden=false;}));}
    function resetForm(ids, heading, title){ids.forEach(id=>{if($(id))$(id).value='';});if($(heading))$(heading).textContent=title;}

    function renderStoriesAdmin(){
      const root=$('storyAdminList');if(!root)return;
      const groups=new Map();(data.stories||[]).forEach(s=>{const key=s.memory_id||s.memory_title||('single-'+s.id);if(!groups.has(key))groups.set(key,{title:s.memory_title||s.title||'Коллекция',stories:[]});groups.get(key).stories.push(s);});
      groups.forEach(g=>g.stories.sort((x,y)=>(x.memory_order??0)-(y.memory_order??0)||(x.created_at||'').localeCompare(y.created_at||'')));
      root.innerHTML=[...groups.entries()].map(([id,g])=>'<section class="story-collection-admin"><div class="story-collection-admin-head"><b>'+esc(g.title)+'</b><small>'+g.stories.length+' '+(g.stories.length===1?'история':'историй')+'</small></div>'+g.stories.map(s=>'<div class="admin-list-row"><div><b>'+esc(s.title||'История')+'</b><small>'+(s.media_type==='video'?'Видео':'Фото')+' · '+(s.created_at?new Date(s.created_at).toLocaleDateString('ru-RU'):'')+'</small></div><div class="admin-row-actions"><button type="button" data-edit-story="'+esc(s.id)+'">Изменить</button><button type="button" class="delete-link" data-delete-story="'+esc(s.id)+'">Удалить</button></div></div>').join('')+'</section>').join('')||'<p class="admin-help">Коллекций пока нет.</p>';
      root.querySelectorAll('[data-edit-story]').forEach(b=>b.onclick=()=>editStory(b.dataset.editStory));
      root.querySelectorAll('[data-delete-story]').forEach(b=>b.onclick=async()=>{if(!confirm('Удалить эту историю?'))return;const previous=[...(data.stories||[])],removed=previous.find(s=>s.id===b.dataset.deleteStory);data.stories=previous.filter(s=>s.id!==b.dataset.deleteStory);if(await save('История удалена.')){await cleanupRemovedMedia(removed);renderStoriesAdmin();}else data.stories=previous;});
    }
    async function loadIdeas(){
      const root=$('ideaAdminList');if(!root)return;
      const workerMode=!!window.GOROD_API?.configured;
      let ideas=[];
      try{
        if(workerMode)ideas=await window.GOROD_API.get('/api/admin/ideas');
        else{
          if(!supabase){root.innerHTML='<p class="admin-help">Сервис идей недоступен.</p>';return;}
          const result=await supabase.from('idea_submissions').select('*').order('created_at',{ascending:false});
          if(result.error)throw result.error;
          ideas=result.data||[];
        }
      }catch(error){
        root.innerHTML='<p class="admin-help">Не удалось загрузить идеи. '+esc(error.message||'Проверьте соединение.')+'</p>';
        console.error('Ideas load failed:',error);return;
      }
      root.innerHTML=ideas.length?ideas.map(i=>`<article class="idea-admin-item"><div class="idea-admin-top"><b>${esc(i.name)} ${i.school_class?`· ${esc(i.school_class)}`:''}</b><span class="idea-category">${i.category==='website'?'Идея для сайта':'Идея для школы'}</span><span class="idea-status idea-status-${esc(i.status)}">${i.status==='pending'?'На рассмотрении':i.status==='approved'?'Одобрена':'Отклонена'}</span></div><p>${esc(i.message)}</p><small>${new Date(i.created_at).toLocaleString('ru-RU')}</small><div class="idea-admin-actions">${i.status!=='approved'?'<button type="button" data-idea-status="approved" data-idea-id="'+esc(i.id)+'">Одобрить</button>':''}${i.status!=='rejected'?'<button type="button" data-idea-status="rejected" data-idea-id="'+esc(i.id)+'">Отклонить</button>':''}<button type="button" class="delete-link" data-idea-delete="${esc(i.id)}">Удалить</button></div></article>`).join(''):'<p class="admin-help">Пока никто не предложил идею.</p>';
      root.querySelectorAll('[data-idea-status]').forEach(b=>b.onclick=async()=>{
        const nextStatus=b.dataset.ideaStatus,ideaId=b.dataset.ideaId;
        b.disabled=true;
        try{
          let workerPatchResult=null;
          if(workerMode)workerPatchResult=await window.GOROD_API.patch('/api/admin/ideas/'+encodeURIComponent(ideaId),{status:nextStatus});
          else{
            const {error}=await supabase.from('idea_submissions').update({status:nextStatus}).eq('id',ideaId);
            if(error)throw error;
          }
          if(nextStatus==='approved'&&!workerMode){
            notify('Идея одобрена. Отправляем автору уведомление…');
            try{
              const {data:pushResult,error:pushError}=await supabase.functions.invoke('send-idea-approval',{body:{idea_id:ideaId}});
              if(pushError)throw pushError;
              if(pushResult?.sent)notify('Идея одобрена и опубликована. Автору отправлено push-уведомление.');
              else if(pushResult?.subscribed===false)notify('Идея одобрена и опубликована. Автор не включил уведомления.');
              else notify('Идея одобрена и опубликована.');
            }catch(pushError){
              console.warn('Не удалось отправить уведомление автору:',pushError);
              notify('Идея одобрена и опубликована, но уведомление автору не отправлено.');
            }
          }else if(nextStatus==='approved'&&workerMode){
            const push=workerPatchResult?.notification||{};
            if((push.sent||0)>0)notify('Идея одобрена и опубликована. Автору отправлено push-уведомление.');
            else if(push.subscribed===false)notify('Идея одобрена и опубликована. Автор не включил push-уведомления.');
            else if(push.error)notify('Идея одобрена и опубликована, но уведомление не отправлено: '+push.error);
            else if((push.failed||0)>0)notify('Идея одобрена и опубликована, но push не удалось доставить на устройство автора.');
            else notify('Идея одобрена и опубликована.');
          } else notify('Статус идеи обновлён.');
          await loadIdeas();
        }catch(error){notify('Не удалось изменить статус идеи: '+(error.message||'ошибка'));b.disabled=false;}
      });
      root.querySelectorAll('[data-idea-delete]').forEach(b=>b.onclick=async()=>{
        if(!confirm('Удалить предложение?'))return;
        b.disabled=true;
        try{
          if(workerMode)await window.GOROD_API.delete('/api/admin/ideas/'+encodeURIComponent(b.dataset.ideaDelete));
          else{
            const {error}=await supabase.from('idea_submissions').delete().eq('id',b.dataset.ideaDelete);
            if(error)throw error;
          }
          notify('Предложение удалено.');await loadIdeas();
        }catch(error){notify('Не удалось удалить идею: '+(error.message||'ошибка'));b.disabled=false;}
      });
    }
    const storyFile=$('storyFile');
    const storyStage=$('storyEditorStage'), storyText=$('storyOverlayText'), storyTextPreview=$('storyTextPreview');
    let editingStoryId=null;
    const updateStoryPreview=()=>{
      if(!storyStage||!storyTextPreview)return;
      storyTextPreview.textContent=storyText?.value||'';
      storyTextPreview.style.color=$('storyTextColor')?.value||'#fff';
      storyTextPreview.style.fontSize=($('storyTextSize')?.value||30)+'px';
      const pos=$('storyTextPosition')?.value||'bottom';
      storyTextPreview.style.alignItems=pos==='top'?'flex-start':pos==='center'?'center':'flex-end';
      if(storyFile?.files?.[0])storyStage.style.setProperty('--story-zoom',(($('storyCropZoom')?.value||100)/100));
      if($('storyZoomValue'))$('storyZoomValue').textContent=($('storyCropZoom')?.value||100)+'%';
    };
    ['storyOverlayText','storyTextColor','storyTextSize','storyTextPosition','storyCropZoom'].forEach(id=>$(id)?.addEventListener('input',updateStoryPreview));
    if(storyFile)storyFile.addEventListener('change',e=>{
      const file=e.target.files[0];if(!file)return;
      const imagePreview=$('storyPreview'),videoPreview=$('storyVideoPreview');
      const ext=(file.name.split('.').pop()||'').toLowerCase(),mime=file.type||(ext==='mp4'?'video/mp4':ext==='webm'?'video/webm':'');
      if(file.type.startsWith('video/')||['mp4','webm'].includes(ext)){
        if(!['video/mp4','video/webm'].includes(mime)){notify('Для видеоисторий выбери MP4 или WebM.');storyFile.value='';return;}
        if(file.size>50*1024*1024){notify('Видео должно быть не больше 50 МБ.');storyFile.value='';return;}
        imagePreview.hidden=true;videoPreview.src=URL.createObjectURL(file);videoPreview.hidden=false;videoPreview.load();
        storyStage.hidden=false;updateStoryPreview();return;
      }
      if(!file.type.startsWith('image/')){notify('Выбери фотографию или видео MP4/WebM.');storyFile.value='';return;}
      videoPreview.pause();videoPreview.removeAttribute('src');videoPreview.hidden=true;imagePreview.hidden=false;
      const reader=new FileReader();reader.onload=()=>{const img=new Image();img.onload=()=>{imagePreview.src=reader.result;storyStage.hidden=false;updateStoryPreview();};img.src=reader.result;};reader.readAsDataURL(file);
    });
    function editStory(id){
      const story=(data.stories||[]).find(item=>item.id===id);if(!story)return;
      editingStoryId=id;$('storyTitle').value=story.title||'';$('storyMemoryTitle').value=story.memory_title||story.title||'';
      $('storyOverlayText').value=story.overlay?.text||'';
      $('storyTextColor').value=story.overlay?.color||'#ffffff';
      $('storyTextSize').value=story.overlay?.size||30;
      $('storyTextPosition').value=story.overlay?.position||'bottom';
      $('storyCropZoom').value=100;$('storyFile').required=false;
      $('storyPreview').hidden=story.media_type==='video';$('storyVideoPreview').hidden=story.media_type!=='video';
      if(story.media_type==='video'){$('storyVideoPreview').src=story.media_url||story.image_url;$('storyVideoPreview').load();}
      else $('storyPreview').src=story.image_url||story.media_url;
      storyStage.hidden=false;$('publishStoryButton').textContent='Сохранить изменения';
      $('storyFormHeading').textContent='Редактирование истории';$('cancelStoryEdit').hidden=false;
      updateStoryPreview();$('storyForm').scrollIntoView({behavior:'smooth',block:'start'});
    }
    $('cancelStoryEdit')?.addEventListener('click',resetStoryEditor);
    function resetStoryEditor(){
      editingStoryId=null;$('storyForm').reset();$('storyMemoryTitle').value='';$('storyFile').required=true;$('storyStage').hidden=true;
      $('storyPreview').removeAttribute('src');$('storyVideoPreview').pause();$('storyVideoPreview').removeAttribute('src');$('storyVideoPreview').hidden=true;$('storyPreview').hidden=false;
      $('publishStoryButton').textContent='Опубликовать историю';$('storyFormHeading').textContent='Редактор Stories';$('cancelStoryEdit').hidden=true;updateStoryPreview();
    }
    async function makeStoryImage(file){
      const image=await new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=reject;img.src=URL.createObjectURL(file);});
      const width=1080,height=1920,zoom=Number($('storyCropZoom')?.value||100)/100,base=Math.max(width/image.width,height/image.height),scale=base*zoom;
      const sw=width/scale,sh=height/scale,sx=(image.width-sw)/2,sy=(image.height-sh)/2;
      const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;canvas.getContext('2d').drawImage(image,sx,sy,sw,sh,0,0,width,height);
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));if(!blob)throw new Error('Не удалось подготовить изображение');
      return new File([blob],'story-edited.jpg',{type:'image/jpeg'});
    }
    if($('storyForm'))$('storyForm').onsubmit=async e=>{
      e.preventDefault();
      const selectedFiles=[...(storyFile?.files||[])],selectedFile=selectedFiles[0]||null;
      if(!editingStoryId&&!selectedFiles.length){notify('Выбери хотя бы одну фотографию или видео.');storyFile?.focus();return;}
      if(!editingStoryId&&!val('storyMemoryTitle').trim()){notify('Укажи название нового воспоминания.');$('storyMemoryTitle').focus();return;}
      if(editingStoryId&&!val('storyTitle')){notify('Добавь название для истории.');$('storyTitle').focus();return;}
      for(const file of selectedFiles){const ext=(file.name.split('.').pop()||'').toLowerCase(),video=file.type.startsWith('video/')||['mp4','webm'].includes(ext),mime=file.type||(ext==='mp4'?'video/mp4':ext==='webm'?'video/webm':''),maxVideoBytes=window.GOROD_API?.configured?20*1024*1024:50*1024*1024;if(video&&(!['video/mp4','video/webm'].includes(mime)||file.size>maxVideoBytes)){notify('Видео поддерживается в MP4 и WebM до '+(window.GOROD_API?.configured?'20':'50')+' МБ: '+file.name);return;}}
      const submit=$('publishStoryButton');if(submit)submit.disabled=true;
      notify(editingStoryId?'Сохраняем изменения истории…':'Загружаем истории в воспоминание…');
      try{
        if(!window.GOROD_API?.configured&&!supabase)throw new Error('Нет доступного хранилища. Обновите страницу и войдите в кабинет заново.');
        const uploadStoryFile=async file=>{const ext=(file.name.split('.').pop()||'').toLowerCase(),isVideo=file.type.startsWith('video/')||['mp4','webm'].includes(ext),mime=file.type||(ext==='mp4'?'video/mp4':ext==='webm'?'video/webm':''),edited=isVideo?file:await makeStoryImage(file),extension=isVideo?(ext==='webm'?'webm':'mp4'):'jpg',prepared=isVideo?new File([edited],file.name,{type:mime}):new File([edited],'story.jpg',{type:'image/jpeg'}),uploaded=await uploadMediaFile(prepared,'uploads');return{url:uploaded.url,path:uploaded.path,type:isVideo?'video':'image'};};
        const previous=[...(data.stories||[])],overlay={text:$('storyOverlayText')?.value?.trim()||'',color:$('storyTextColor')?.value||'#ffffff',size:Number($('storyTextSize')?.value||30),position:$('storyTextPosition')?.value||'bottom'},memoryTitle=val('storyMemoryTitle').trim()||val('storyTitle')||'Воспоминание',existing=previous.find(s=>(s.memory_title||s.title)===memoryTitle),memoryId=existing?.memory_id||('memory-'+memoryTitle.toLowerCase().replace(/[^a-zа-я0-9]+/gi,'-').slice(0,48));
        if(editingStoryId){let uploaded=null;if(selectedFile)uploaded=await uploadStoryFile(selectedFile);data.stories=data.stories.map(story=>story.id===editingStoryId?{...story,title:val('storyTitle')||story.title||'История',memory_id:memoryId,memory_title:memoryTitle,memory_cover:story.memory_cover||story.image_url||uploaded?.url,...(uploaded?{media_type:uploaded.type,media_url:uploaded.url,image_url:uploaded.type==='video'?'':uploaded.url}:{}),overlay,updated_at:new Date().toISOString()}:story);}
        else{const created=[];for(const file of selectedFiles){const uploaded=await uploadStoryFile(file),title=selectedFiles.length===1&&val('storyTitle').trim()?val('storyTitle').trim():file.name.replace(/\.[^.]+$/,'').replace(/[_-]+/g,' ');created.push({id:makeId('story'),title,memory_id:memoryId,memory_title:memoryTitle,memory_cover:existing?.memory_cover||created.find(s=>s.media_type==='image')?.image_url||(uploaded.type==='image'?uploaded.url:''),media_type:uploaded.type,media_url:uploaded.url,image_url:uploaded.type==='video'?'':uploaded.url,overlay,created_at:new Date(Date.now()+created.length).toISOString()});}data.stories.unshift(...created.reverse());}
        if(!await save(editingStoryId?'История обновлена.':'Воспоминание опубликовано.')){data.stories=previous;return;}
        resetStoryEditor();renderStoriesAdmin();
      }catch(error){console.error('Story editor error:',error);notify(error.message||'Не удалось сохранить воспоминание. Попробуй ещё раз.');}
      finally{if(submit)submit.disabled=false;}
    };

    function renderAlbumsAdmin(){
      const root=$('albumAdminList'),select=$('albumEvent');if(!root||!select)return;
      select.innerHTML=data.projects.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.title)+'</option>').join('')||'<option value="">Сначала создайте событие</option>';
      root.innerHTML=(data.albums||[]).map(a=>{const p=data.projects.find(x=>x.id===a.event_id);return '<div class="admin-list-row"><div><b>'+esc(a.title)+'</b><small>'+esc(p?.title||'Событие не найдено')+' · '+(a.photos||[]).length+' фото</small></div><button class="delete-link" type="button" data-delete-album="'+esc(a.id)+'">Удалить</button></div>';}).join('')||'<p class="admin-help">Альбомов пока нет.</p>';
      root.querySelectorAll('[data-delete-album]').forEach(b=>b.onclick=async()=>{if(!confirm('Удалить альбом? Неиспользуемые фотографии будут удалены из нового хранилища.'))return;const previous=clone(data.albums||[]),previousProjects=clone(data.projects),removed=previous.find(a=>a.id===b.dataset.deleteAlbum);data.albums=previous.filter(a=>a.id!==b.dataset.deleteAlbum);data.projects=data.projects.map(p=>p.album_id===b.dataset.deleteAlbum?({...p,album_id:''}):p);if(await save('Альбом удалён.')){await cleanupRemovedMedia(removed);renderAdmin();}else{data.albums=previous;data.projects=previousProjects;}});
    }
    const albumForm=$('albumForm');
    if(albumForm){
      $('albumFiles').addEventListener('change',()=>{$('albumFileNames').textContent=[...$('albumFiles').files].map(f=>f.name).join(' · ');});
      albumForm.onsubmit=async e=>{
        e.preventDefault();const files=[...$('albumFiles').files],eventId=$('albumEvent').value,title=val('albumTitle');if(!files.length||!eventId)return;
        if(files.some(f=>!f.type.startsWith('image/'))){notify('В альбом можно добавлять только изображения.');return;}
        const button=$('albumSaveButton');button.disabled=true;button.textContent='Загружаем фотографии…';
        try{
          const photos=[];
          for(const file of files){
            const ext=(file.name.split('.').pop()||'jpg').toLowerCase().replace(/[^a-z0-9]/g,'')||'jpg';
            const uploaded=await uploadMediaFile(file,'uploads/albums');
            photos.push({id:makeId('photo'),image_url:uploaded.url,caption:file.name.replace(/\.[^.]+$/,'')});
          }
          const album={id:makeId('album'),title,event_id:eventId,photos,created_at:new Date().toISOString()};
          data.albums=Array.isArray(data.albums)?data.albums:[];data.albums.unshift(album);
          data.projects=data.projects.map(p=>p.id===eventId?({...p,album_id:album.id}):p);
          if(!await save('Фотоальбом создан и привязан к событию.'))return;
          albumForm.reset();$('albumFileNames').textContent='';renderAdmin();
        }catch(error){notify('Не удалось создать альбом: '+(error.message||'ошибка загрузки'));}
        finally{button.disabled=false;button.textContent='Создать альбом';}
      };
    }

    function renderAdmin(){
      $('memberList').innerHTML=data.members.map(m=>`<div class="admin-list-row"><div><b>${esc(m.name)}</b><small>${esc(m.kind)} · ${esc(m.role)}</small></div><div><button data-edit-member="${esc(m.id)}">Изменить</button><button data-delete-member="${esc(m.id)}" class="delete-link">Удалить</button></div></div>`).join('')||'<p class="admin-help">Участников пока нет.</p>';
      $('committeeList').innerHTML=defaults.committees.map(c=>`<div class="admin-list-row"><div><b>${esc(c.name)}</b><small>${esc(c.description)} · Председатель: ${esc(c.chair||'не указан')}</small></div><span class="admin-help">В коде сайта</span></div>`).join('')||'<p class="admin-help">Комитетов пока нет.</p>';
      $('projectList').innerHTML=data.projects.map(p=>`<div class="admin-list-row"><div><b>${esc(p.title)}</b><small>${esc(p.status)} · ${esc(p.date)}</small></div><div><button data-edit-project="${esc(p.id)}">Изменить</button><button data-delete-project="${esc(p.id)}" class="delete-link">Удалить</button></div></div>`).join('')||'<p class="admin-help">Проектов пока нет.</p>';
      $('galleryList').innerHTML=data.gallery.map(g=>`<div class="gallery-admin-item"><img src="${esc(g.image_url)}" alt=""><div><b>${esc(g.caption)}</b><button class="delete-link" data-delete-gallery="${esc(g.id)}">Удалить</button></div></div>`).join('')||'<p class="admin-help">Фотографий пока нет.</p>';
      renderStoriesAdmin();
      renderAlbumsAdmin();
      document.querySelectorAll('[data-edit-member]').forEach(b=>b.onclick=()=>{const m=data.members.find(x=>x.id===b.dataset.editMember);if(!m)return;Object.entries({memberId:m.id,memberName:m.name,memberRole:m.role,memberKind:m.kind,memberClass:m.schoolClass,memberCommittee:m.committee,memberQuote:m.quote||m.bio,memberPhoto:m.photo_url}).forEach(([id,v])=>$(id).value=v||'');$('memberPreview').src=m.photo_url||'';$('memberPreview').hidden=!m.photo_url;$('memberFormHeading').textContent='Изменить участника';});
      document.querySelectorAll('[data-delete-member]').forEach(b=>b.onclick=async()=>{if(confirm('Удалить участника?')){const removed=data.members.find(x=>x.id===b.dataset.deleteMember),previous=data.members;data.members=previous.filter(x=>x.id!==b.dataset.deleteMember);if(await save('Участник удалён.')){await cleanupRemovedMedia(removed);renderAdmin();}else data.members=previous;}});
      document.querySelectorAll('[data-edit-project]').forEach(b=>b.onclick=()=>{const p=data.projects.find(x=>x.id===b.dataset.editProject);if(!p)return;Object.entries({projectId:p.id,projectTitle:p.title,projectDescription:p.description,projectStatus:p.status,projectDate:p.date,projectImage:p.image_url}).forEach(([id,v])=>$(id).value=v||'');$('projectPreview').src=p.image_url||'';$('projectPreview').hidden=!p.image_url;$('projectFormHeading').textContent='Изменить проект / событие';});
      document.querySelectorAll('[data-delete-project]').forEach(b=>b.onclick=async()=>{if(confirm('Удалить проект или событие?')){const removed=data.projects.find(x=>x.id===b.dataset.deleteProject),previous=data.projects;data.projects=previous.filter(x=>x.id!==b.dataset.deleteProject);if(await save('Проект удалён.')){await cleanupRemovedMedia(removed);renderAdmin();}else data.projects=previous;}});
      document.querySelectorAll('[data-delete-gallery]').forEach(b=>b.onclick=async()=>{if(confirm('Удалить фотографию из галереи?')){const removed=data.gallery.find(x=>x.id===b.dataset.deleteGallery),previous=data.gallery;data.gallery=previous.filter(x=>x.id!==b.dataset.deleteGallery);if(await save('Фотография удалена.')){await cleanupRemovedMedia(removed);renderAdmin();}else data.gallery=previous;}});
    }
    $('memberForm').onsubmit=e=>{e.preventDefault();const id=val('memberId')||makeId('member');const item={id,name:val('memberName'),role:val('memberRole'),kind:$('memberKind').value,schoolClass:val('memberClass'),committee:val('memberCommittee'),quote:val('memberQuote'),photo_url:val('memberPhoto')};const i=data.members.findIndex(x=>x.id===id);if(i>=0)data.members[i]=item;else data.members.push(item);save('Карточка участника сохранена.');resetForm(['memberId','memberName','memberRole','memberClass','memberCommittee','memberQuote','memberPhoto'],'memberFormHeading','Добавить участника');$('memberPreview').hidden=true;$('memberPhotoFile').value='';renderAdmin();};
    $('projectForm').onsubmit=e=>{e.preventDefault();const id=val('projectId')||makeId('project');const item={id,title:val('projectTitle'),description:val('projectDescription'),status:$('projectStatus').value,date:val('projectDate'),image_url:val('projectImage')};const i=data.projects.findIndex(x=>x.id===id);if(i>=0)data.projects[i]=item;else data.projects.unshift(item);save('Проект или событие сохранено.');resetForm(['projectId','projectTitle','projectDescription','projectDate','projectImage'],'projectFormHeading','Добавить проект / событие');$('projectStatus').value='Планируется';$('projectPreview').hidden=true;$('projectImageFile').value='';renderAdmin();};
    $('galleryForm').onsubmit=e=>{e.preventDefault();const image=val('galleryUrl');if(!image){notify('Добавьте фотографию: выберите файл или укажите URL.');return;}data.gallery.unshift({id:makeId('photo'),caption:val('galleryCaption'),image_url:image});save('Фотография добавлена в галерею.');$('galleryCaption').value='';$('galleryUrl').value='';$('galleryFile').value='';$('galleryPreview').hidden=true;renderAdmin();};
    $('clearMember').onclick=()=>{resetForm(['memberId','memberName','memberRole','memberClass','memberCommittee','memberQuote','memberPhoto'],'memberFormHeading','Добавить участника');$('memberPreview').hidden=true;};
    $('clearProject').onclick=()=>{resetForm(['projectId','projectTitle','projectDescription','projectDate','projectImage'],'projectFormHeading','Добавить проект / событие');$('projectStatus').value='Планируется';$('projectPreview').hidden=true;};
    preview('memberPhotoFile','memberPreview','memberPhoto');preview('projectImageFile','projectPreview','projectImage');preview('galleryFile','galleryPreview','galleryUrl');
    document.querySelectorAll('.photo-setting').forEach(form=>{
      const key=form.dataset.setting,input=form.querySelector('input[type=file]'),url=form.querySelector('.setting-url'),img=$('preview-'+key);url.value=data.settings[key]||'';img.src=data.settings[key]||'';
      input.onchange=e=>compressImage(e.target.files[0],v=>{url.value=v;img.src=v;});
      form.onsubmit=e=>{e.preventDefault();data.settings[key]=url.value.trim();save('Изображение обновлено.');};
    });
    $('homeTitleInput').value=data.settings.homeTitle;$('homeTextInput').value=data.settings.homeText;
    $('concertTitleInput').value=data.settings.concertTitle||defaults.settings.concertTitle;$('concertDescriptionInput').value=data.settings.concertDescription||defaults.settings.concertDescription;$('concertDateInput').value=data.settings.concertDate||defaults.settings.concertDate;$('concertLocationInput').value=data.settings.concertLocation||defaults.settings.concertLocation;$('concertNoteInput').value=data.settings.concertNote||defaults.settings.concertNote;$('concertPosterInput').value=data.settings.concertPoster||defaults.settings.concertPoster;$('concertPosterPreview').src=$('concertPosterInput').value;$('concertPosterPreview').hidden=!$('concertPosterInput').value;$('concertPosterFile').onchange=e=>compressImage(e.target.files[0],url=>{$('concertPosterInput').value=url;$('concertPosterPreview').src=url;$('concertPosterPreview').hidden=false;});
    if($('joinOpenInput'))$('joinOpenInput').checked=!!data.settings.joinOpen;
    if($('joinDescriptionInput'))$('joinDescriptionInput').value=data.settings.joinDescription||defaults.settings.joinDescription;
    const textInputs={homeSectionTitleInput:'homeSectionTitle',committeesTitleInput:'committeesTitle',galleryTitleInput:'galleryTitle',teamPageTitleInput:'teamPageTitle',teamPageTextInput:'teamPageText',projectsPageTitleInput:'projectsPageTitle',projectsPageTextInput:'projectsPageText'};
    Object.entries(textInputs).forEach(([id,key])=>{if($(id))$(id).value=data.settings[key]||'';});
    $('textsForm').onsubmit=e=>{e.preventDefault();data.settings.homeTitle=val('homeTitleInput');data.settings.homeText=val('homeTextInput');data.settings.concertTitle=val('concertTitleInput');data.settings.concertDescription=val('concertDescriptionInput');data.settings.concertDate=val('concertDateInput');data.settings.concertLocation=val('concertLocationInput');data.settings.concertNote=val('concertNoteInput');data.settings.concertPoster=val('concertPosterInput');data.settings.joinOpen=$('joinOpenInput').checked;data.settings.joinDescription=val('joinDescriptionInput');
      const textInputs={homeSectionTitleInput:'homeSectionTitle',committeesTitleInput:'committeesTitle',galleryTitleInput:'galleryTitle',teamPageTitleInput:'teamPageTitle',teamPageTextInput:'teamPageText',projectsPageTitleInput:'projectsPageTitle',projectsPageTextInput:'projectsPageText'};
      Object.entries(textInputs).forEach(([id,key])=>{if($(id))data.settings[key]=val(id);});
      save('Тексты сайта обновлены.');};
    $('exportData').onclick=()=>{
      const blob=new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
      const url=URL.createObjectURL(blob),a=document.createElement('a');
      a.href=url;a.download='gorod-chudes-backup.json';
      document.body.appendChild(a);a.click();a.remove();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    $('importData').onchange=e=>{const file=e.target.files[0];if(!file)return;const reader=new FileReader();reader.onload=()=>{try{const d=JSON.parse(reader.result);if(!Array.isArray(d.members)||!Array.isArray(d.committees)||!Array.isArray(d.projects)||!Array.isArray(d.gallery)||!Array.isArray(d.albums||[])||!d.settings)throw Error();data=d;save('Резервная копия восстановлена.');renderAdmin();}catch{notify('Не удалось прочитать резервную копию: проверьте формат JSON.');}};reader.readAsText(file);};
    $('resetData').onclick=async()=>{
      if(!confirm('Сбросить все изменения и восстановить исходное содержимое сайта?'))return;
      const previousData=clone(data),button=$('resetData');
      if(button)button.disabled=true;
      data=clone(defaults);
      try{
        const saved=await save('Исходные данные восстановлены.');
        if(!saved){
          data=previousData;
          try{localStorage.setItem(KEY,JSON.stringify(data));}catch{}
          document.dispatchEvent(new Event('gorod-data-changed'));
          renderAdmin();
          return;
        }
        window.location.reload();
      }finally{
        if(button)button.disabled=false;
      }
    };
    renderAdmin();
    loadIdeas();
  }
})();
