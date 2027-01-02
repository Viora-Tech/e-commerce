(function(){
// "Leave a review" on the account order page the Rust storefront draws: React's `ReviewSheet`
// (components/account/review-sheet.tsx) without React. Each "Leave a review" button in the items
// card opens the sheet for its item (D.items, in the same order); photos go to the Reviews app's
// `/reviews/photo`, the review to `/theme-actions/review-leave` (`leaveReviewAction`).
var D=__DATA__,d=document,sec=d.querySelector('[aria-labelledby="order-items"]');if(!sec)return;
var NAMES=['','Poor','Fair','Okay','Good','Excellent'];
var ERR={rating:'Pick 1 to 5 stars.',body:'Write a few words about it.',name:'Add the name to show with your review.',title:'Shorten the title.',photo:'That photo could not be added. Try a JPG, PNG or WebP picture.',already:'You have already reviewed this item.',not_bought:'You can review items from your delivered orders only.',off:'Reviews are not open in this shop right now.',limit:'You have sent a lot of reviews today. Try again tomorrow.',busy:'Too many tries. Wait a few minutes and try again.',signin:'Sign in again to send your review.',generic:'Your review could not be sent. Please try again.'};
var FOCUS='a[href],button:not([disabled]),input:not([disabled]):not([tabindex="-1"]),textarea:not([disabled])';
function esc(v){return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function ic(n,c){return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false" class="inline-block! h-auto shrink-0 '+c+'">'+D.icons[n]+'</svg>'}
function errHtml(id,m){return m?'<p'+(id?' id="'+id+'"':'')+' class="'+D.cls.err+'" role="alert">'+ic('alert','mt-0.5! size-4')+esc(m)+'</p>':''}
function starCls(n,v){return 'pointer-events-none size-9 text-ck-star transition-[fill,color] duration-150 motion-reduce:transition-none '+(n<=v?'fill-current':'text-ck-muted/60')}
// A JPEG no longer than 2000 on its long side; the original when the browser cannot decode it.
function shrink(file){
  if(!window.createImageBitmap)return Promise.resolve(file);
  return createImageBitmap(file).then(function(bm){
    var k=Math.min(1,2000/Math.max(bm.width,bm.height)),c=d.createElement('canvas');
    c.width=Math.round(bm.width*k);c.height=Math.round(bm.height*k);
    var g=c.getContext('2d');if(g)g.drawImage(bm,0,0,c.width,c.height);if(bm.close)bm.close();
    return new Promise(function(res){c.toBlob(function(b){res(b||file)},'image/jpeg',0.85)});
  }).catch(function(){return file});
}
function upload(file){
  return shrink(file).then(function(blob){
    var body=new FormData();body.set('photo',blob,file.name.replace(/\.[^.]+$/,'')||'photo');
    return fetch('/reviews/photo',{method:'POST',body:body,credentials:'same-origin'}).then(function(r){
      return r.json().catch(function(){return null}).then(function(j){return r.ok&&j&&j.ok?{token:j.token,url:j.url}:null});
    });
  }).catch(function(){return null});
}
var btns=sec.querySelectorAll('li button');
for(var i=0;i<btns.length;i++)(function(b,it){if(it)b.addEventListener('click',function(){open(it,b)})})(btns[i],D.items[i]);

function open(it,trigger){
  var frame=trigger.closest('.ck')||d.body,rating=0,photos=[],uploading=0,sending=false,done=null,failed=null,photoErr=null;
  var ov=d.createElement('div');ov.className='glass-scrim fixed inset-0 isolate z-50 bg-ck-scrim';
  var pop=d.createElement('div');pop.className=D.cls.popup;pop.tabIndex=-1;
  pop.setAttribute('role','dialog');pop.setAttribute('aria-modal','true');pop.setAttribute('aria-labelledby','review-sheet-title');pop.setAttribute('aria-describedby','review-sheet-desc');
  var meta=(it.variant?it.variant+' · ':'')+'Order #'+D.order;
  pop.innerHTML='<span aria-hidden="true" class="mx-auto h-1 w-10 rounded-full bg-ck-line-strong sm:hidden"></span>'
    +'<div class="flex items-center justify-between gap-3 max-sm:justify-center"><h2 id="review-sheet-title" class="'+D.cls.title+'">Leave a review</h2>'
    +'<button type="button" data-close="" aria-label="Close" class="flex size-10 items-center justify-center rounded-ck bg-transparent! p-0! text-ck-muted! outline-none hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:opacity-55 max-sm:hidden">'+ic('plus','size-5 rotate-45')+'</button></div>'
    +'<div class="flex items-center gap-3.5 rounded-ck bg-ck-canvas p-3">'
    +(it.image?'<span class="size-16 shrink-0 overflow-hidden rounded-ck bg-ck-soft"><img src="'+esc(it.image)+'" alt="" class="size-full! object-cover"></span>':'')
    +'<div class="flex min-w-0 flex-1 flex-col items-start gap-1"><p class="text-[0.9375rem] font-semibold wrap-anywhere">'+esc(it.title)+'</p><p class="text-[0.8125rem] text-ck-muted">'+esc(meta)+'</p>'
    +'<span class="rounded-full bg-ck-success-soft px-2.5 py-0.5 text-[0.75rem] font-semibold text-ck-success">Delivered</span></div></div>'
    +'<div class="contents" data-body=""></div>';
  var body=pop.querySelector('[data-body]'),stars='';
  for(var n=1;n<=5;n++)stars+='<span class="relative flex size-11 items-center justify-center rounded-ck transition-[scale] duration-(--duration-press) ease-out has-[:active]:scale-(--motion-press-scale) has-[:focus-visible]:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none">'
    +'<input type="radio" name="review-rating" value="'+n+'" aria-label="'+n+(n===1?' star':' stars')+'" style="margin:0;appearance:none" class="absolute! inset-0 size-full! cursor-pointer rounded-ck border-0! bg-transparent! opacity-0">'+ic('star',starCls(n,0))+'</span>';
  body.innerHTML='<form class="flex flex-col gap-4.5" novalidate="">'
    +'<div class="flex flex-col items-center gap-1.5 text-center"><p class="font-ck text-[1.375rem] font-bold">How was it?</p><p id="review-sheet-desc" class="text-[0.875rem]! text-ck-muted!">Tap a star. A few words help other shoppers choose.</p></div>'
    +'<div class="flex flex-col items-center gap-2"><div class="flex flex-col items-center gap-3"><span id="review-rating-label" class="sr-only">Your rating</span>'
    +'<div role="radiogroup" aria-labelledby="review-rating-label" class="flex w-auto justify-center gap-1 sm:gap-2">'+stars+'</div>'
    +'<p data-value="" class="text-center text-[0.875rem] font-medium text-ck-star-ink" aria-live="polite"></p></div><div class="contents" data-err="rating"></div></div>'
    +'<div class="flex flex-col gap-1.5"><label for="review-title" class="'+D.cls.label+'">Title (optional)</label><input id="review-title" name="title" maxlength="150" placeholder="Sum it up in a few words" class="'+D.cls.input+' h-11"></div>'
    +'<div class="flex flex-col gap-1.5"><label for="review-body" class="'+D.cls.label+'">Your review</label><textarea id="review-body" name="body" required="" maxlength="5000" rows="4" placeholder="What did you like or not like?" class="'+D.cls.input+' min-h-25 resize-y py-2.5 leading-normal"></textarea><div class="contents" data-err="body"></div></div>'
    +'<div class="flex flex-col gap-2" data-photos=""></div><div class="contents" data-err="photo"></div>'
    +'<div class="flex flex-col gap-1.5"><label for="review-name" class="'+D.cls.label+'">Name shown with your review</label><input id="review-name" name="name" required="" maxlength="80" autocomplete="name" value="'+esc(D.name)+'" aria-describedby="review-name-hint" class="'+D.cls.input+' h-11">'
    +'<span id="review-name-hint" class="text-[0.8125rem] text-ck-muted">Shown as first name and last initial.</span><div class="contents" data-err="name"></div></div>'
    +'<div class="contents" data-err="form"></div>'
    +'<div class="flex gap-3"><button type="button" data-close="" class="'+D.cls.sec+' h-12 min-w-0 flex-1 whitespace-nowrap">Cancel</button><button type="submit" class="'+D.cls.pri+' h-12 min-w-0 flex-1 whitespace-nowrap">Submit review</button></div></form>';
  var form=body.querySelector('form'),box=body.querySelector('[data-photos]'),value=body.querySelector('[data-value]'),group=body.querySelector('[role="radiogroup"]');
  function slot(k){return body.querySelector('[data-err="'+k+'"]')}
  function paintStars(){
    var svgs=group.querySelectorAll('svg');
    for(var k=0;k<svgs.length;k++)svgs[k].setAttribute('class','inline-block! h-auto shrink-0 '+starCls(k+1,rating));
    value.innerHTML=rating>0?esc(rating+' of 5 · '+NAMES[rating]):'<span class="text-ck-muted">No stars picked yet</span>';
  }
  function showErrors(){
    var f=failed,msg=f?(ERR[f.error]||ERR.generic):null;
    var field=function(k){return f&&f.field===k?msg:null};
    slot('rating').innerHTML=errHtml('review-rating-error',field('rating'));
    if(field('rating')){group.setAttribute('aria-invalid','true');group.setAttribute('aria-describedby','review-rating-error')}else{group.removeAttribute('aria-invalid');group.removeAttribute('aria-describedby')}
    var ta=form.elements.body,nm=form.elements.name;
    slot('body').innerHTML=errHtml('review-body-error',field('body'));
    if(field('body')){ta.setAttribute('aria-invalid','true');ta.setAttribute('aria-describedby','review-body-error')}else{ta.removeAttribute('aria-invalid');ta.removeAttribute('aria-describedby')}
    slot('name').innerHTML=errHtml('review-name-error',field('name'));
    if(field('name'))nm.setAttribute('aria-invalid','true');else nm.removeAttribute('aria-invalid');
    nm.setAttribute('aria-describedby',field('name')?'review-name-error':'review-name-hint');
    slot('photo').innerHTML=errHtml(null,photoErr);
    slot('form').innerHTML=errHtml(null,f&&!f.field?msg:null);
  }
  function drawPhotos(){
    var h='<input type="file" accept="image/jpeg,image/png,image/webp" multiple="" class="sr-only" tabindex="-1" aria-hidden="true">';
    if(photos.length||uploading){
      h+='<ul class="flex flex-wrap gap-2">';
      photos.forEach(function(p,k){h+='<li class="relative size-16 overflow-hidden rounded-ck border border-ck-line bg-ck-soft"><img src="'+esc(p.url)+'" alt="" class="size-full! object-cover">'
        +'<button type="button" data-rm="'+k+'" aria-label="Remove photo"'+(sending?' disabled=""':'')+' class="absolute top-0.5 right-0.5 flex size-6 touch-manipulation items-center justify-center rounded-full bg-ck-bg/90! p-0! text-ck-ink! outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]">'+ic('plus','size-3.5 rotate-45')+'</button></li>'});
      for(var k=0;k<uploading;k++)h+='<li class="flex size-16 items-center justify-center rounded-ck border border-ck-line bg-ck-soft text-ck-muted" aria-label="Adding photo…">'+ic('spinner','size-4 animate-spin motion-reduce:animate-none')+'</li>';
      h+='</ul>';
    }
    if(photos.length+uploading<D.max)h+='<button type="button" data-add=""'+(sending?' disabled=""':'')+' class="flex min-h-12 w-full touch-manipulation items-center justify-center gap-2.5 rounded-ck border! border-dashed! border-ck-line-strong! bg-transparent! px-4 text-[0.875rem]! font-medium! text-ck-muted! outline-none transition-colors duration-150 hover:text-ck-ink! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] disabled:cursor-not-allowed disabled:opacity-55 motion-reduce:transition-none">'
      +ic('camera','size-4.5')+(photos.length?'Add photos (up to '+(D.max-photos.length)+' more)':'Add photos (optional)')+'</button>';
    box.innerHTML=h;
    box.querySelector('input').addEventListener('change',pick);
  }
  function pick(e){
    var files=[].slice.call(e.target.files||[],0,D.max-photos.length);e.target.value='';
    if(!files.length)return;
    photoErr=null;uploading=files.length;drawPhotos();showErrors();
    var added=[],k=0;
    (function next(){
      if(k>=files.length){photos=photos.concat(added).slice(0,D.max);drawPhotos();return}
      upload(files[k++]).then(function(p){if(p)added.push(p);else{photoErr=ERR.photo;showErrors()}uploading--;drawPhotos();next()});
    })();
  }
  function setSending(on){
    sending=on;
    var els=pop.querySelectorAll('input,textarea,button');
    for(var k=0;k<els.length;k++)els[k].disabled=on;
    var sub=form.querySelector('[type="submit"]');
    sub.innerHTML=on?ic('spinner','size-4 animate-spin motion-reduce:animate-none')+'Sending…':'Submit review';
  }
  function drawDone(){
    pop.removeAttribute('aria-describedby');
    body.innerHTML='<div class="flex flex-col items-center gap-4 py-2 text-center" role="status">'+ic('check','size-8 text-ck-success')
      +'<p class="text-[1.0625rem] font-semibold">'+(done==='published'?'Thanks! Your review is live':'Thanks! Your review shows once the shop approves it')+'</p>'
      +'<button type="button" data-close="" class="'+D.cls.pri+'">Done</button></div>';
    var b=body.querySelector('button');if(b)b.focus();
  }
  function close(){
    if(sending)return;
    d.removeEventListener('keydown',key,true);
    ov.remove();pop.remove();d.documentElement.style.overflow=was;
    // A sent review shows as "You reviewed this" once the page loads its data again.
    if(done)location.reload();else trigger.focus();
  }
  function key(e){
    if(e.key==='Escape'){e.preventDefault();close();return}
    if(e.key!=='Tab')return;
    var f=[].filter.call(pop.querySelectorAll(FOCUS),function(x){return x.offsetParent!==null});
    if(!f.length){e.preventDefault();return}
    var a=f[0],z=f[f.length-1];
    if(e.shiftKey&&(d.activeElement===a||d.activeElement===pop)){e.preventDefault();z.focus()}
    else if(!e.shiftKey&&d.activeElement===z){e.preventDefault();a.focus()}
  }
  group.addEventListener('change',function(e){
    rating=Number(e.target.value)||0;paintStars();
    if(failed&&failed.field==='rating'){failed=null;showErrors()}
  });
  box.addEventListener('click',function(e){
    var t=e.target.closest('button');if(!t||sending)return;
    if(t.hasAttribute('data-add'))box.querySelector('input').click();
    else if(t.hasAttribute('data-rm')){photos.splice(Number(t.getAttribute('data-rm')),1);drawPhotos()}
  });
  pop.addEventListener('click',function(e){if(e.target.closest('[data-close]'))close()});
  ov.addEventListener('click',close);
  form.addEventListener('submit',function(e){
    e.preventDefault();if(sending)return;
    if(rating===0){failed={ok:false,error:'rating',field:'rating'};showErrors();return}
    var fd=new FormData(form);fd.delete('review-rating');
    fd.set('order_number',String(D.order));fd.set('product_id',it.productId);fd.set('rating',String(rating));
    photos.forEach(function(p){fd.append('photos',p.token)});
    failed=null;showErrors();setSending(true);
    fetch('/theme-actions/review-leave',{method:'POST',body:fd,credentials:'same-origin',headers:{accept:'application/json'}})
      .then(function(r){return r.ok?r.json():null}).catch(function(){return null})
      .then(function(res){
        setSending(false);
        if(res&&res.ok){done=res.status||'held';drawDone()}
        else{failed=res&&res.error?res:{ok:false,error:'generic'};showErrors()}
      });
  });
  paintStars();drawPhotos();
  var was=d.documentElement.style.overflow;d.documentElement.style.overflow='hidden';
  frame.appendChild(ov);frame.appendChild(pop);
  d.addEventListener('keydown',key,true);
  pop.focus();
}
})();
