(() => {
'use strict';
const fallback={members:[],committees:[],projects:[],gallery:[],albums:[],stories:[]};
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const parseDate=v=>{const m=String(v||'').match(/^(\d{2})\.(\d{2})\.(\d{4})$/);return m?new Date(+m[3],+m[2]-1,+m[1],23,59,59):null};
function eventState(p){const s=String(p.status||'').toLocaleLowerCase('ru');if(/заверш|прош[её]л|архив/.test(s))return'past';if(/актив|ид[её]т|проводится|в работе/.test(s))return'active';const d=parseDate(p.date);if(d&&d<new Date())return'past';return'upcoming'}
function plural(n,a,b,c){const x=n%10,y=n%100;return x===1&&y!==11?a:x>=2&&x<=4&&(y<12||y>14)?b:c}
let galleryItems=[],storyItems=[],storyTimer=null,storyIndex=0;
function render(data){
 const committees=Array.isArray(data.committees)?data.committees:[],members=Array.isArray(data.members)?data.members:[],projects=Array.isArray(data.projects)?data.projects:[],gallery=Array.isArray(data.gallery)?data.gallery:[],albums=Array.isArray(data.albums)?data.albums:[],stories=Array.isArray(data.stories)?data.stories:[];
 if($('homeText')&&data.settings?.homeText)$('homeText').textContent=data.settings.homeText;
 $('committeeCount').textContent=committees.length+' '+plural(committees.length,'комитет','комитета','комитетов');
 $('memberCount').textContent=members.length+' '+plural(members.length,'участник','участника','участников');
 $('eventCount').textContent=projects.length+' '+plural(projects.length,'событие','события','событий');
 $('committeeGrid').innerHTML=committees.length?committees.map((c,i)=>'<article class="committee-dashboard-card"><div class="committee-card-top"><span class="committee-number">'+String(i+1).padStart(2,'0')+'</span><span class="committee-card-mark">✳</span></div><h3>'+esc(c.name)+'</h3><p>'+esc(c.description||'Работаем над инициативами и школьными проектами.')+'</p><div class="committee-card-bottom"><span>ПРЕДСЕДАТЕЛЬ</span><b>'+esc(c.chair||'Не указан')+'</b></div></article>').join(''):'<p class="empty-state">Комитеты пока не добавлены.</p>';
 const order=['Наставник','Куратор','Председатель','Заместитель председателя'],leadership=order.flatMap(r=>members.filter(m=>(m.kind||'Участник')===r)),others=members.filter(m=>!order.includes(m.kind||'Участник'));
 const card=(m,featured=false)=>'<article class="member-card '+(featured?'member-card-featured':'')+'"><span class="member-role">'+esc(m.role||m.kind||'Участник')+'</span><h3>'+esc(m.name)+'</h3><div class="member-details">'+(m.schoolClass?'<span>'+esc(m.schoolClass)+'</span>':'')+(m.committee?'<span>'+esc(m.committee)+'</span>':'')+'</div>'+(m.bio?'<p>'+esc(m.bio)+'</p>':'')+'</article>';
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
 galleryItems=[];const addPhoto=g=>{if(g?.image_url&&!galleryItems.some(x=>x.image_url===g.image_url))galleryItems.push(g)};
 gallery.forEach(addPhoto);albums.forEach(a=>(a.photos||[]).forEach(addPhoto));
 $('galleryPreview').innerHTML=galleryItems.length?galleryItems.map((g,i)=>'<button type="button" class="gallery-photo" data-photo-index="'+i+'" aria-label="Открыть фотографию '+(i+1)+'"><img src="'+esc(g.image_url)+'" alt="'+esc(g.caption||'Фотография с мероприятия')+'" loading="lazy"><span>'+esc(g.caption||'')+'</span></button>').join(''):'<p class="empty-state">Фотографии скоро появятся.</p>';
 $('galleryPreview').querySelectorAll('[data-photo-index]').forEach(b=>b.addEventListener('click',()=>openPhoto(Number(b.dataset.photoIndex))));
}
function renderStories(stories){
 storyItems=[...stories].sort((a,b)=>(a.memory_order??0)-(b.memory_order??0)||(a.created_at||'').localeCompare(b.created_at||''));
 const groups=new Map();storyItems.forEach(s=>{const k=s.memory_id||s.memory_title||('single-'+s.id);if(!groups.has(k))groups.set(k,{title:s.memory_title||s.title||'История',cover:s.memory_cover||s.image_url||'',stories:[]});const g=groups.get(k);g.stories.push(s);if(!g.cover)g.cover=s.image_url||''});
 const root=$('storiesRail');root.innerHTML=[...groups.values()].map((g,i)=>'<button type="button" class="story-bubble" data-story-index="'+storyItems.indexOf(g.stories[0])+'" aria-label="Открыть историю: '+esc(g.title)+'"><span class="story-bubble-ring">'+(g.cover?'<img src="'+esc(g.cover)+'" alt="">':'<span class="story-video-placeholder">▶</span>')+'</span><small>'+esc(g.title)+'</small></button>').join('')||'<p class="empty-state">Новых историй пока нет.</p>';
 root.querySelectorAll('[data-story-index]').forEach(b=>b.addEventListener('click',()=>openStory(Number(b.dataset.storyIndex))));
}
function openPhoto(index){if(!galleryItems.length)return;photoIndex=(index+galleryItems.length)%galleryItems.length;const p=galleryItems[photoIndex];$('photoViewerImage').src=p.image_url;$('photoViewerImage').alt=p.caption||'';$('photoViewerCaption').textContent=p.caption||'';const d=$('photoViewer');if(d.showModal)d.showModal();else d.setAttribute('open','')}
let photoIndex=0;function movePhoto(dir){openPhoto(photoIndex+dir)}
$('photoViewerClose').addEventListener('click',()=>$('photoViewer').close());$('photoViewerPrev').addEventListener('click',()=>movePhoto(-1));$('photoViewerNext').addEventListener('click',()=>movePhoto(1));$('photoViewer').addEventListener('click',e=>{if(e.target===$('photoViewer'))$('photoViewer').close()});
function closeStory(){clearTimeout(storyTimer);$('storyVideo').pause();$('storyVideo').removeAttribute('src');$('storyVideo').hidden=true;$('storyImage').hidden=false;$('storyViewer').hidden=true;document.body.classList.remove('story-open')}
function openStory(index){if(!storyItems.length)return;clearTimeout(storyTimer);storyIndex=(index+storyItems.length)%storyItems.length;const s=storyItems[storyIndex],video=$('storyVideo'),image=$('storyImage'),viewer=$('storyViewer');video.pause();video.removeAttribute('src');video.hidden=true;image.hidden=false;
 if(s.media_type==='video'){image.hidden=true;video.hidden=false;video.src=s.media_url||s.image_url;video.currentTime=0;video.onended=()=>moveStory(1);video.play().catch(()=>{});viewer.classList.add('is-video')}else{image.src=s.image_url||s.media_url||'';viewer.classList.remove('is-video');}
 $('storyOverlayText').textContent=s.overlay?.text||'';$('storyOverlayText').style.color=s.overlay?.color||'#fff';$('storyOverlayText').style.fontSize=(Number(s.overlay?.size)||30)+'px';$('storyOverlayText').dataset.position=s.overlay?.position||'bottom';
 $('storyCaption').textContent=s.title||'';$('storyProgress').innerHTML=storyItems.map((x,i)=>'<span class="'+(i<storyIndex?'done':i===storyIndex?'current':'')+'"><i></i></span>').join('');
 viewer.hidden=false;document.body.classList.add('story-open');
 if(s.media_type!=='video')storyTimer=setTimeout(()=>moveStory(1),6500);
}
function moveStory(dir){clearTimeout(storyTimer);if(storyIndex+dir>=storyItems.length||storyIndex+dir<0){closeStory();return}openStory(storyIndex+dir)}
$('storyClose').addEventListener('click',closeStory);$('storyPrev').addEventListener('click',()=>moveStory(-1));$('storyNext').addEventListener('click',()=>moveStory(1));document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeStory();if($('photoViewer').open)$('photoViewer').close()}if(!$('storyViewer').hidden&&e.key==='ArrowRight')moveStory(1);if(!$('storyViewer').hidden&&e.key==='ArrowLeft')moveStory(-1)});
async function load(){let data=fallback;try{const cfg=window.GOROD_CONFIG;if(!cfg||!window.supabase?.createClient)throw new Error('Supabase не настроен');const db=window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:false}});const {data:row,error}=await db.from('site_content').select('data').eq('id',1).maybeSingle();if(error)throw error;if(row?.data)data={...fallback,...row.data}}catch(e){console.warn('Не удалось загрузить данные сайта:',e)}render(data)}
load();
})();