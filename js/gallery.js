(() => {
'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let albums=[],projects=[],activeAlbum=null,activePhotoIndex=0;
const root=$('albumGallery');
function photoRecord(photo){
 if(typeof photo==='string')return {image_url:photo,caption:''};
 if(!photo||typeof photo!=='object')return null;
 const image_url=photo.image_url||photo.url||photo.src||photo.publicUrl||photo.public_url||photo.media_url||'';
 return image_url?{...photo,image_url,caption:photo.caption||photo.title||photo.name||''}:null;
}
function albumPhotos(album){
 const source=Array.isArray(album?.photos)?album.photos:Array.isArray(album?.images)?album.images:[];
 return source.map(photoRecord).filter(Boolean);
}
function renderAlbums(){
  activeAlbum=null;
  root.className='gallery-album-list';
  if(!albums.length){root.innerHTML='<div class="gallery-empty">Фотоальбомы мероприятий появятся здесь после публикации фотографий.</div>';return}
  root.innerHTML=albums.map((a,i)=>{
    const photos=albumPhotos(a),project=projects.find(p=>p.id===a.event_id)||projects.find(p=>p.album_id===a.id);
    const cover=photos[0]?.image_url;
    return '<button type="button" class="gallery-album-card" data-album-index="'+i+'" aria-label="Открыть альбом: '+esc(a.title)+'"><div class="gallery-album-cover">'+(cover?'<img src="'+esc(cover)+'" alt="" loading="lazy">':'<span class="album-cover-empty">Фото скоро появятся</span>')+'<span>'+photos.length+' '+plural(photos.length)+'</span></div><div class="gallery-album-info"><small>'+esc(project?.date||'ФОТОАЛЬБОМ')+'</small><h2>'+esc(a.title||'Без названия')+'</h2><p>'+esc(project?.title||'Альбом мероприятий')+'</p></div></button>';
  }).join('');
  root.querySelectorAll('[data-album-index]').forEach(button=>button.addEventListener('click',()=>openAlbum(Number(button.dataset.albumIndex))));
}
function plural(n){const x=n%10,y=n%100;return x===1&&y!==11?'фото':x>=2&&x<=4&&(y<12||y>14)?'фото':'фото'}
function openAlbum(index,updateUrl=true){
  const album=albums[index];if(!album)return;
  activeAlbum=album;
  const photos=albumPhotos(album),project=projects.find(p=>p.id===album.event_id)||projects.find(p=>p.album_id===album.id);
  root.className='album-detail';
  root.innerHTML='<button type="button" class="album-back" id="albumBack"><span aria-hidden="true">←</span> Все альбомы</button><header class="album-detail-heading"><span class="eyebrow">'+esc(project?.date||'ФОТОАЛЬБОМ')+'</span><h2>'+esc(album.title||'Без названия')+'</h2><p>'+esc(project?.title||'')+(project?.title?' · ':'')+photos.length+' фотографий</p></header>'+(photos.length?'<div class="album-photo-grid">'+photos.map((photo,i)=>'<button type="button" class="album-photo" data-photo-index="'+i+'" aria-label="Открыть фотографию '+(i+1)+'"><img src="'+esc(photo.image_url)+'" alt="'+esc(photo.caption||album.title)+'" loading="lazy">'+(photo.caption?'<span>'+esc(photo.caption)+'</span>':'')+'</button>').join('')+'</div>':'<div class="gallery-empty">В этом альбоме пока нет фотографий.</div>');
  $('albumBack').addEventListener('click',closeAlbum);
  root.querySelectorAll('[data-photo-index]').forEach(button=>button.addEventListener('click',()=>openPhoto(Number(button.dataset.photoIndex))));
  if(updateUrl)history.pushState({albumId:album.id},'', '?album='+encodeURIComponent(album.id));
}
function closeAlbum(updateUrl=true){
  activeAlbum=null;renderAlbums();
  if(updateUrl&&new URLSearchParams(location.search).has('album'))history.pushState({},'','gallery.html');
}
function openPhoto(index){
  const photos=albumPhotos(activeAlbum);if(!photos.length)return;
  activePhotoIndex=(index+photos.length)%photos.length;
  const photo=photos[activePhotoIndex];
  $('albumPhotoImage').src=photo.image_url;
  $('albumPhotoImage').alt=photo.caption||activeAlbum.title||'Фотография';
  $('albumPhotoCaption').textContent=photo.caption||activeAlbum.title||'';
  $('albumPhotoViewer').showModal();
  const multiple=photos.length>1;
  $('albumPhotoPrev').hidden=!multiple;$('albumPhotoNext').hidden=!multiple;
}
function movePhoto(direction){if(!$('albumPhotoViewer').open)return;openPhoto(activePhotoIndex+direction)}
function closePhoto(){$('albumPhotoViewer').close();$('albumPhotoImage').removeAttribute('src')}
$('albumPhotoClose').addEventListener('click',closePhoto);
$('albumPhotoPrev').addEventListener('click',()=>movePhoto(-1));
$('albumPhotoNext').addEventListener('click',()=>movePhoto(1));
$('albumPhotoViewer').addEventListener('click',e=>{if(e.target===$('albumPhotoViewer'))closePhoto()});
$('albumPhotoViewer').addEventListener('close',()=>{$('albumPhotoImage').removeAttribute('src')});
document.addEventListener('keydown',e=>{if(!$('albumPhotoViewer').open)return;if(e.key==='ArrowRight')movePhoto(1);if(e.key==='ArrowLeft')movePhoto(-1)});
window.addEventListener('popstate',()=>{
  const id=new URLSearchParams(location.search).get('album');
  if(id){const index=albums.findIndex(a=>String(a.id)===id);if(index>=0)openAlbum(index,false)}
  else if(activeAlbum)renderAlbums();
});
async function load(){
  try{
    let data;
    if(window.gorodApi?.configured) data=await window.gorodApi.getContent();
    else {
      const cfg=window.GOROD_CONFIG,db=window.supabase.createClient(cfg.supabaseUrl,cfg.supabasePublishableKey,{auth:{persistSession:false}});
      const {data:row,error}=await db.from('site_content').select('data').eq('id',1).single();
      if(error)throw error;
      data=row.data||{};
    }
    albums=(Array.isArray(data.albums)?data.albums:[]).map(a=>({...a,photos:albumPhotos(a)}));projects=Array.isArray(data.projects)?data.projects:[];
    const id=new URLSearchParams(location.search).get('album');
    const index=id?albums.findIndex(a=>String(a.id)===id):-1;
    if(index>=0)openAlbum(index,false);else renderAlbums();
  }catch(error){root.innerHTML='<p class="gallery-empty">Не удалось загрузить фотоальбомы. Попробуйте обновить страницу.</p>';console.error(error)}
}
load();
})();