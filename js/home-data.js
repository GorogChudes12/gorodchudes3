(() => {
'use strict';
const fallback={members:[],committees:[],projects:[],gallery:[],albums:[],stories:[]};
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const parseDate=v=>{const m=String(v||'').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);return m?new Date(+m[3],+m[2]-1,+m[1],23,59,59):null};
function eventState(p){const s=String(p.status||'').toLocaleLowerCase('ru');if(/заверш|прош[её]л|архив/.test(s))return'past';if(/актив|ид[её]т|проводится|в работе/.test(s))return'active';const d=parseDate(p.date);if(d&&d<new Date())return'past';return'upcoming'}
function plural(n,a,b,c){const x=n%10,y=n%100;return x===1&&y!==11?a:x>=2&&x<=4&&(y<12||y>14)?b:c}
let galleryItems=[],storyItems=[],storyTimer=null,storyIndex=0;
let selectedTeamCampus='second',selectedCommitteeCampus='second';
function render(data){
 const allCommittees=Array.isArray(window.GOROD_DEFAULTS?.committees)?window.GOROD_DEFAULTS.committees:[];
 const allMembers=Array.isArray(data.members)?data.members:[];
 const firstLeaders=[
  {id:'first-chair-varvara',name:'Праздникова Варвара',role:'Председатель ученического самоуправления',kind:'Председатель',schoolClass:'9 «Б»',campus:'first'},
  {id:'first-deputy-lyubov',name:'Кислова Любовь',role:'Заместитель председателя',kind:'Заместитель председателя',schoolClass:'8 «А»',campus:'first'}
 ];
 const members=selectedTeamCampus==='first'
  ? allMembers.filter(m=>m.campus==='first').concat(firstLeaders.filter(p=>!allMembers.some(m=>m.id===p.id||m.name===p.name)))
  : allMembers.filter(m=>m.campus!=='first');
 const committees=allCommittees,projects=Array.isArray(data.projects)?data.projects:[],gallery=Array.isArray(data.gallery)?data.gallery:[],albums=Array.isArray(data.albums)?data.albums:[],stories=Array.isArray(data.stories)?data.stories:[];
 if($('homeText')&&data.settings?.homeText)$('homeText').textContent=data.settings.homeText.replace(/второго корпуса/gi,'первого и второго корпусов');
 $('committeeCount').textContent=committees.length+' '+plural(committees.length,'комитет','комитета','комитетов');
 document.querySelectorAll('[data-team-campus]').forEach(b=>{b.classList.toggle('is-active',b.dataset.teamCampus===selectedTeamCampus);b.setAttribute('aria-pressed',String(b.dataset.teamCampus===selectedTeamCampus))});
 document.querySelectorAll('[data-committee-campus]').forEach(b=>{b.classList.toggle('is-active',b.dataset.committeeCampus===selectedCommitteeCampus);b.setAttribute('aria-pressed',String(b.dataset.committeeCampus===selectedCommitteeCampus))});
 document.querySelectorAll('[data-team-campus]').forEach(b=>{b.classList.toggle('is-active',b.dataset.teamCampus===selectedTeamCampus);b.setAttribute('aria-pressed',String(b.dataset.teamCampus===selectedTeamCampus))});
 document.querySelectorAll('[data-committee-campus]').forEach(b=>{b.classList.toggle('is-active',b.dataset.committeeCampus===selectedCommitteeCampus);b.setAttribute('aria-pressed',String(b.dataset.committeeCampus===selectedCommitteeCampus))});
 $('memberCount').textContent=members.length+' '+plural(members.length,'лидер','лидера','лидеров');
 $('eventCount').textContent=projects.length+' '+plural(projects.length,'событие','события','событий');
 $('committeeGrid').innerHTML=committees.length?committees.map((c,i)=>'<article class="committee-dashboard-card"><div class="committee-card-top"></div><h3>'+esc(c.name)+'</h3><p>'+esc(c.description||'Работаем над инициативами и школьными проектами.')+'</p>'+(selectedCommitteeCampus==='first'?'':'<div class="committee-card-bottom"><span>ПРЕДСЕДАТЕЛЬ</span><b>'+esc(c.chair||'Не указан')+'</b></div>')+'</article>').join(''):'<p class="empty-state">Комитеты пока не добавлены.</p>';
 const order=selectedTeamCampus==='first'?['Председатель','Заместитель председателя']:['Наставник','Куратор','Председатель','Заместитель председателя'],leadership=order.flatMap(r=>members.filter(m=>(m.kind||'Участник')===r)),others=members.filter(m=>!order.includes(m.kind||'Участник'));
 const card=(m,featured=false)=>'<article class="member-card '+(featured?'member-card-featured':'')+'"><span class="member-role">'+esc(m.role||m.kind||'Участник')+'</span><h3>'+esc(m.name)+'</h3><div class="member-details">'+(m.schoolClass?'<span>'+esc(m.schoolClass)+'</span>':'')+(m.committee?'<span>'+esc(m.committee)+'</span>':'')+'</div>'+((m.quote||m.bio)?'<blockquote class="member-quote"><span>“</span><p>'+esc(m.quote||m.bio)+'</p></blockquote>':'')+'</article>';
 let team='';if(leadership.length)team+='<div class="leadership-grid">'+leadership.map(m=>card(m,true)).join('')+'</div>';if(others.length)team+='<div class="team-subheading"><span>АКТИВ И УЧАСТНИКИ</span><b>'+others.length+'</b></div><div class="members-grid">'+others.map(m=>card(m)).join('')+'</div>';
 $('teamGroups').innerHTML=team||'<p class="empty-state">Состав команды пока не добавлен.</p>';
 const cutoff=new Date();cutoff.setDate(cutoff.getDate()-30);
 const sorted=[...projects].sort((a,b)=>{const rank={active:0,upcoming:1,past:2},sa=eventState(a),sb=eventState(b);return rank[sa]-rank[sb]||((parseDate(b.date)?.getTime()||0)-(parseDate(a.date)?.getTime()||0))});
 const isOld=p=>{const d=parseDate(p.date);return eventState(p)==='past'&&d&&d<cutoff};
 const recent=sorted.filter(p=>!isOld(p)),old=sorted.filter(isOld);
 const eventCard=p=>{const s=eventState(p),label=s==='past'?'ЗАВЕРШЕНО':s==='active'?'СЕЙЧАС ИДЁТ':'ПРЕДСТОИТ';return '<a class="event-dashboard-card event-'+s+'" href="event.html?id='+encodeURIComponent(p.id)+'"><div class="event-card-meta"><span>'+esc(p.date||'Дата уточняется')+'</span><b><i></i>'+label+'</b></div><div class="event-card-content"><h3>'+esc(p.title)+'</h3></div><span class="event-open-mark" aria-hidden="true">↗</span></a>'};
 $('projectGrid').innerHTML=recent.map(eventCard).join('');$('oldEventsGrid').innerHTML=old.map(eventCard).join('');
 $('oldEventsToggle').hidden=!old.length;$('oldEventsToggle').textContent='Показать старые события ('+old.length+') ↓';$('oldEventsGrid').hidden=true;
 $('oldEventsToggle').onclick=()=>{const show=$('oldEventsGrid').hidden;$('oldEventsGrid').hidden=!show;$('oldEventsToggle').innerHTML=show?'Скрыть старые события ↑':'Показать старые события ('+old.length+') ↓'};
 $('projectEmpty').hidden=projects.length>0;
 renderStories(stories);
 const albumPhotoList=albums.map(a=>{
  const photos=Array.isArray(a.photos)?a.photos:Array.isArray(a.images)?a.images:[];
  const first=photos.map(p=>typeof p==='string'?p:(p?.image_url||p?.url||p?.src||p?.publicUrl||p?.media_url||'')).find(Boolean)||'';
  const event=projects.find(p=>p.id===a.event_id)||projects.find(p=>p.album_id===a.id);
  return {...a,cover:first,photoCount:photos.length,eventTitle:event?.title||'Фотоальбом мероприятий'};
 });
 $('galleryPreview').innerHTML=albumPhotoList.length?albumPhotoList.slice(0,6).map(a=>'<a class="gallery-album-preview" href="gallery.html?album='+encodeURIComponent(a.id)+'"><div class="gallery-album-preview-cover">'+(a.cover?'<img src="'+esc(a.cover)+'" alt="" loading="lazy">':'<span class="gallery-album-no-cover">Фото скоро появятся</span>')+'<span>'+a.photoCount+' фото</span></div><div class="gallery-album-preview-copy"><b>'+esc(a.title||'Фотоальбом')+'</b><small>'+esc(a.eventTitle)+'</small></div></a>').join(''):'<p class="empty-state">Фотоальбомы скоро появятся.</p>';
}
function storyCollections(){
 const groups=new Map();
 [...storyItems].sort((a,b)=>(a.memory_order??0)-(b.memory_order??0)||(a.created_at||'').localeCompare(b.created_at||'')).forEach(s=>{
  const key=s.memory_id||s.memory_title||('single-'+s.id);
  if(!groups.has(key))groups.set(key,{id:key,title:s.memory_title||s.title||'Коллекция',cover:s.memory_cover||s.image_url||s.media_url||'',created_at:s.created_at,stories:[]});
  const g=groups.get(key);g.stories.push(s);if(!g.cover)g.cover=s.image_url||s.media_url||'';
 });
 return [...groups.values()].sort((a,b)=>(b.created_at||'').localeCompare(a.created_at||''));
}
function storyVisitor(){
 try{let id=localStorage.getItem('gorod-chudes-story-visitor');if(!id){id=crypto.randomUUID?crypto.randomUUID():'visitor-'+Date.now()+'-'+Math.random().toString(36).slice(2);localStorage.setItem('gorod-chudes-story-visitor',id)}return id}catch{return 'visitor-'+Math.random().toString(36).slice(2)}
}
let storyLikes={},storyLikeCounts={},storyLikedIds=new Set();
async function loadStoryLikes(){
 const ids=storyItems.map(s=>s.id).filter(Boolean);if(!ids.length)return;
 try{
  if(window.gorodApi?.configured){
   const result=await window.gorodApi.getLikes(ids,storyVisitor());
   storyLikeCounts=result.counts||{};storyLikedIds=new Set(result.likedIds||[]);
   updateStoryLikeUI();
   document.querySelectorAll('[data-story-like-count]').forEach(el=>{el.textContent=String(storyLikeCounts[el.dataset.storyLikeCount]||0)});
   return;
  }
  const cfg=window.GOROD_CONFIG,db=window.supabase?.createClient&&window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:false}});if(!db)return;
  const {data,error}=await db.from('story_likes').select('story_id,visitor_id').in('story_id',ids);if(error)throw error;
  storyLikes={};(data||[]).forEach(row=>(storyLikes[row.story_id]||(storyLikes[row.story_id]=[])).push(row.visitor_id));updateStoryLikeUI();
 }catch(e){console.warn('Лайки Stories недоступны:',e.message)}
}
function updateStoryLikeUI(){
 const s=storyItems[storyIndex],button=$('storyLikeButton'),count=$('storyLikeCount');if(!s||!button||!count)return;
 const likes=storyLikes[s.id]||[];
 const liked=window.gorodApi?.configured?storyLikedIds.has(s.id):likes.includes(storyVisitor());
 const total=window.gorodApi?.configured?(storyLikeCounts[s.id]||0):likes.length;
 button.classList.toggle('is-liked',liked);button.setAttribute('aria-pressed',String(liked));count.textContent=String(total);
 const heart=button.querySelector('.story-heart-icon');if(heart)heart.classList.toggle('is-liked',liked);
}
async function toggleStoryLike(){
 const s=storyItems[storyIndex];if(!s)return;
 const visitor=storyVisitor(),button=$('storyLikeButton');
 if(window.gorodApi?.configured){
  if(button)button.disabled=true;
  try{
   const result=await window.gorodApi.toggleLike(s.id,visitor);
   storyLikeCounts[s.id]=Number(result.count||0);
   if(result.liked)storyLikedIds.add(s.id);else storyLikedIds.delete(s.id);
   updateStoryLikeUI();
   if(result.liked&&button){button.classList.remove('like-pop');void button.offsetWidth;button.classList.add('like-pop')}
  }catch(e){console.warn('Не удалось поставить лайк:',e.message)}
  finally{if(button)button.disabled=false}
  return;
 }
 const cfg=window.GOROD_CONFIG,db=window.supabase?.createClient&&window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:false}});if(!db)return;
 const likes=storyLikes[s.id]||[],liked=likes.includes(visitor);if(button)button.disabled=true;
 try{
  const result=liked?await db.from('story_likes').delete().eq('story_id',s.id).eq('visitor_id',visitor):await db.from('story_likes').insert({story_id:s.id,visitor_id:visitor});
  if(result.error)throw result.error;storyLikes[s.id]=liked?likes.filter(x=>x!==visitor):[...likes,visitor];updateStoryLikeUI();
  if(!liked&&button){button.classList.remove('like-pop');void button.offsetWidth;button.classList.add('like-pop')}
 }catch(e){console.warn('Не удалось поставить лайк:',e.message)}finally{if(button)button.disabled=false}
}
function renderStories(stories){
 storyItems=[...stories];const groups=storyCollections(),root=$('storiesRail'),section=root?.closest('.stories-section');if(!root)return;
 if(section)section.hidden=!groups.length;
 root.innerHTML=groups.map(g=>'<button type="button" class="story-bubble" data-collection="'+esc(g.id)+'" aria-label="Открыть коллекцию: '+esc(g.title)+'"><span class="story-ring">'+(g.cover?'<img src="'+esc(g.cover)+'" alt="">':'<span class="story-video-placeholder">▶</span>')+'</span><b>'+esc(g.title)+'</b></button>').join('')||'<p class="empty-state">Новых историй пока нет.</p>';
 root.querySelectorAll('[data-collection]').forEach(b=>b.addEventListener('click',()=>openCollection(b.dataset.collection)));
 loadStoryLikes();
}
function activeCollection(){const s=storyItems[storyIndex];return s?storyCollections().find(g=>g.id===(s.memory_id||s.memory_title||('single-'+s.id))):null}
function setStoryDockHidden(hidden){document.querySelectorAll('nav.mobile-dock').forEach(nav=>{nav.style.display=hidden?'none':'';nav.setAttribute('aria-hidden',String(hidden))})}
function renderStoryProgress(collection){
 const root=$('storyProgress');if(!root)return;const at=collection.stories.findIndex(s=>s.id===storyItems[storyIndex]?.id);
 root.innerHTML=collection.stories.map((s,i)=>'<span class="'+(i<at?'is-past':i===at?'is-active':'')+'"><i></i></span>').join('');
}
function updateStoryProgress(value){
 const active=$('storyProgress')?.querySelector('.is-active i');if(active&&$('storyViewer').classList.contains('story-video-progress'))active.style.transform='scaleX('+Math.max(0,Math.min(1,value))+')';
}
function startPhotoTimer(delay){clearTimeout(storyTimer);photoRemaining=Math.max(0,delay);photoStartedAt=Date.now();storyTimer=setTimeout(()=>{updateStoryProgress(1);advanceStoryInCollection()},photoRemaining)}
function stopStoryMedia(){
 clearTimeout(storyTimer);photoRemaining=3000;photoStartedAt=0;const v=$('storyViewerVideo');if(v){v.pause();v.onended=null;v.ontimeupdate=null;v.removeAttribute('src');v.load();v.hidden=true}
}
function closeStory(){
 stopStoryMedia();$('storyViewer').hidden=true;document.body.classList.remove('story-open');setStoryDockHidden(false);
}
function openCollection(id){
 const group=storyCollections().find(g=>g.id===id);if(!group?.stories.length)return;
 openStory(storyItems.findIndex(s=>s.id===group.stories[0].id));
}
function openStory(index){
 stopStoryMedia();if(!storyItems.length)return;storyIndex=(index+storyItems.length)%storyItems.length;
 const s=storyItems[storyIndex],viewer=$('storyViewer'),image=$('storyViewerImage'),video=$('storyViewerVideo'),group=activeCollection();
 if(!group)return;
 renderStoryProgress(group);viewer.classList.remove('story-video-progress','story-holding');viewer.style.setProperty('--story-duration','3s');updateStoryProgress(0);
 $('storyViewerTitle').textContent=group.title||'Город ЧУДЕС';
 const date=s.created_at?new Date(s.created_at):null;
 $('storyViewerDate').textContent=date&&!Number.isNaN(date.getTime())?(()=>{const m=Math.max(0,Math.floor((Date.now()-date.getTime())/60000));return m<1?'только что':m<60?m+' мин. назад':m<1440?Math.floor(m/60)+' ч. назад':Math.floor(m/1440)+' дн. назад'})():'';
 const overlay=s.overlay||{};const text=$('storyViewerOverlay');text.textContent=overlay.text||'';text.hidden=!overlay.text;text.style.color=overlay.color||'#fff';text.style.fontSize=(Number(overlay.size)||30)+'px';text.dataset.position=overlay.position||'bottom';
 $('storyViewerDescription').textContent=overlay.text||'';$('storyViewerDescription').hidden=!overlay.text;
 if(s.media_type==='video'){
  viewer.classList.add('story-video-progress');image.hidden=true;video.hidden=false;video.controls=false;video.muted=false;video.src=s.media_url||s.image_url;video.currentTime=0;
  video.onended=()=>advanceStoryInCollection();video.ontimeupdate=()=>{if(Number.isFinite(video.duration)&&video.duration>0)updateStoryProgress(video.currentTime/video.duration)};
  video.play().catch(()=>{});
 }else{
  viewer.classList.remove('story-video-progress');video.hidden=true;image.hidden=false;image.src=s.image_url||s.media_url||'';
  startPhotoTimer(3000);
 }
 const sound=$('storySoundToggle');sound.hidden=s.media_type!=='video';sound.setAttribute('aria-label',video.muted?'Включить звук':'Выключить звук');
 updateStoryLikeUI();viewer.hidden=false;document.body.classList.add('story-open');setStoryDockHidden(true);
}
function advanceStoryInCollection(){
 clearTimeout(storyTimer);const group=activeCollection();if(!group){closeStory();return}
 const at=group.stories.findIndex(s=>s.id===storyItems[storyIndex]?.id);
 if(at>=0&&at<group.stories.length-1)openStory(storyItems.findIndex(s=>s.id===group.stories[at+1].id));else closeStory();
}
function moveCollection(step){
 const groups=storyCollections();if(!groups.length)return;const current=activeCollection(),at=groups.findIndex(g=>g.id===current?.id),next=groups[(at+step+groups.length)%groups.length];openCollection(next.id);
}
function moveStoryWithin(step){
 const group=activeCollection();if(!group)return;const at=group.stories.findIndex(s=>s.id===storyItems[storyIndex]?.id),next=at+step;
 if(next>=0&&next<group.stories.length)openStory(storyItems.findIndex(s=>s.id===group.stories[next].id));
}
$('storyClose').addEventListener('click',closeStory);
$('storyLikeButton').addEventListener('click',toggleStoryLike);
$('storySoundToggle').addEventListener('click',()=>{
 const v=$('storyViewerVideo');if(v.hidden)return;v.muted=!v.muted;
 $('storySoundToggle').innerHTML=v.muted?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m16 9 5 6m0-6-5 6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>':'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9v6h4l5 4V5L7 9H3Z" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 9a5 5 0 0 1 0 6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
 $('storySoundToggle').setAttribute('aria-label',v.muted?'Включить звук':'Выключить звук');
});
const storyProgress=$('storyProgress');
let progressTouch=null;
storyProgress.addEventListener('touchstart',e=>{const t=e.changedTouches[0];progressTouch={x:t.clientX,y:t.clientY}},{passive:true});
storyProgress.addEventListener('touchend',e=>{if(!progressTouch)return;const t=e.changedTouches[0],dx=t.clientX-progressTouch.x;progressTouch=null;if(Math.abs(dx)>35)moveCollection(dx<0?1:-1)},{passive:true});
$('storyViewerCard').addEventListener('click',e=>{
 if(e.target.closest('button')||e.target.closest('.story-topbar')||e.target.closest('.story-progress')||e.target.closest('.story-bottom-bar'))return;
 const rect=$('storyViewerCard').getBoundingClientRect(),x=e.clientX-rect.left;
 if(x>rect.width*.58)moveStoryWithin(1);else if(x<rect.width*.42)moveStoryWithin(-1);
});
let holdStart=0,holdVideoPlaying=false,photoRemaining=3000,photoStartedAt=0;
$('storyViewerCard').addEventListener('pointerdown',e=>{
 if(e.target.closest('button')||e.target.closest('.story-topbar')||e.target.closest('.story-progress')||e.target.closest('.story-bottom-bar'))return;
 holdStart=Date.now();const v=$('storyViewerVideo');holdVideoPlaying=!v.hidden&&!v.paused;
 if(holdVideoPlaying)v.pause();else if(v.hidden&&storyTimer){clearTimeout(storyTimer);photoRemaining=Math.max(0,photoRemaining-(Date.now()-photoStartedAt));}
 $('storyViewer').classList.add('story-holding');
});
document.addEventListener('pointerup',()=>{if(!holdStart)return;$('storyViewer').classList.remove('story-holding');const v=$('storyViewerVideo');if(holdVideoPlaying&&!v.hidden)v.play().catch(()=>{});else if(v.hidden&&photoRemaining>0)startPhotoTimer(photoRemaining);holdStart=0;holdVideoPlaying=false});
document.addEventListener('keydown',e=>{if($('storyViewer').hidden)return;if(e.key==='Escape')closeStory();if(e.key==='ArrowRight')moveStoryWithin(1);if(e.key==='ArrowLeft')moveStoryWithin(-1)});
async function load(){let data=fallback;try{if(window.gorodApi?.configured){const remote=await window.gorodApi.getContent();data={...fallback,...remote}}else{const cfg=window.GOROD_CONFIG;if(!cfg||!window.supabase?.createClient)throw new Error('Supabase не настроен');const db=window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:false}});const {data:row,error}=await db.from('site_content').select('data').eq('id',1).maybeSingle();if(error)throw error;if(row?.data)data={...fallback,...row.data}}}catch(e){console.warn('Не удалось загрузить данные сайта:',e)}render(data)}
document.querySelectorAll('[data-team-campus]').forEach(button=>button.addEventListener('click',()=>{selectedTeamCampus=button.dataset.teamCampus;load()}));
document.querySelectorAll('[data-committee-campus]').forEach(button=>button.addEventListener('click',()=>{selectedCommitteeCampus=button.dataset.committeeCampus;load()}));
load();
})();