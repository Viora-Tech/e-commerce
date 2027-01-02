(function(){
// The account's return request form the Rust storefront draws: React's `ReturnForm`
// (components/account/return-form.tsx, with `ReturnPhotos` and `CheckoutSelect`) without React.
// Photos go to `/theme-actions/return-photo` (`uploadReturnPhotoAction`) as soon as they are
// picked; the request to `/theme-actions/return-request` (`submitReturnAction`, which checks every
// rule again). Send with parts left empty marks each card in red and says what it needs.
var D=__DATA__,d=document,form=d.querySelector('form[novalidate]');if(!form)return;
var CARD={items:'return-items',reason:'return-reason',note:'return-reason',photos:'return-photos'};
var GAP={items:'Pick what you want to return',reason:'Pick a reason',note:'Tell us what happened',photos:'Add at least 1 photo'};
var ERR={photoLimit:'You can add up to 3 photos.',photoType:'Photos must be JPG, PNG or WEBP.',photoSize:'Each photo must be under 2 MB.',photoFailed:'The photo could not be uploaded. Please try again.',generic:'Something went wrong. Please try again.'};
var TYPES=['image/jpeg','image/png','image/webp'],MAX_PHOTOS=3,MAX_BYTES=2*1024*1024,NOTE_MIN=10;
var qty={},photos=[],tried=false,pending=false,uploading=false,serverErr=null,photoErr=null;
function esc(v){return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#x27;')}
function errP(id,m){return '<p'+(id?' id="'+id+'"':'')+' class="'+D.err+'" role="alert">'+D.icons.alert+esc(m)+'</p>'}
var note=d.getElementById('return-note'),submit=form.querySelector('button[type="submit"]'),right=submit.parentNode;
var rows=[].slice.call(d.getElementById('return-items').querySelectorAll('li'));
var radios=[].slice.call(d.getElementById('return-reason').querySelectorAll('input[type="radio"]'));

// ---- Items: the tick boxes (Base UI `Checkbox`) and "How many" (`CheckoutSelect`) ----
rows.forEach(function(li,i){
  var line=D.lines[i];if(!line)return;
  var box=li.querySelector('input[type="checkbox"]'),tick=li.querySelector('[role="checkbox"]');
  if(!box||!tick||line.returnable<1)return;
  box.addEventListener('change',function(){setQty(li,line,box.checked?line.returnable:0)});
  tick.addEventListener('keydown',function(e){if(e.key===' '){e.preventDefault();if(!box.disabled)box.click()}});
});
function drawTick(li,on){
  var tick=li.querySelector('[role="checkbox"]'),box=li.querySelector('input[type="checkbox"]');
  tick.setAttribute('aria-checked',on?'true':'false');
  if(on){tick.removeAttribute('data-unchecked');tick.setAttribute('data-checked','');tick.innerHTML=D.tickMark}
  else{tick.removeAttribute('data-checked');tick.setAttribute('data-unchecked','');tick.innerHTML=''}
  box.checked=on;
}
function setQty(li,line,v){
  qty[line.id]=v;drawTick(li,v>0);
  var old=li.querySelector('[data-qty]');
  if(line.returnable>1&&v>0){if(!old)li.appendChild(qtyPicker(line,li))}
  else if(old)old.remove();
  refresh();
}
function qtyPicker(line,li){
  var id='return-qty-'+line.id,opts=[],wrap=d.createElement('div');
  for(var k=1;k<=line.returnable;k++)opts.push(String(k));
  wrap.className='w-24 shrink-0';wrap.setAttribute('data-qty','');
  var o='';opts.forEach(function(v){o+='<option value="'+v+'"'+(String(qty[line.id])===v?' selected=""':'')+'>'+v+'</option>'});
  wrap.innerHTML='<div class="relative flex min-w-0 flex-col gap-2"><span id="'+id+'-label" class="'+D.label+'">How many</span><select aria-hidden="true" tabindex="-1" name="'+id+'" class="sr-only">'+o+'</select><button id="'+id+'" type="button" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="'+id+'-label '+id+'" class="'+D.input+' flex cursor-pointer items-center gap-2 text-left"><span class="min-w-0 flex-1 truncate">'+esc(qty[line.id])+'</span>'+D.icons.chevron+'</button></div>';
  var root=wrap.firstChild,trig=root.querySelector('button'),sel=root.querySelector('select'),panel=null,act=0;
  function draw(){
    var list=panel.querySelector('[role=listbox]'),h='';
    opts.forEach(function(v,i){var on=String(qty[line.id])===v;h+='<div id="'+id+'-list-'+i+'" role="option" tabindex="-1" aria-selected="'+on+'" class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[0.5rem] px-2.5 text-[0.9375rem] text-ck-ink '+(i===act?'bg-ck-soft':'')+'"><span class="min-w-0 flex-1 truncate">'+v+'</span>'+(on?D.icons.check:'')+'</div>'});
    list.innerHTML=h;list.setAttribute('aria-activedescendant',id+'-list-'+act);
    [].forEach.call(list.children,function(el,i){
      el.addEventListener('pointerenter',function(){if(act!==i){act=i;draw()}});
      el.addEventListener('click',function(){pick(opts[i])});
    });
  }
  function close(focus){if(!panel)return;panel.remove();panel=null;trig.setAttribute('aria-expanded','false');d.removeEventListener('pointerdown',outside);if(focus)trig.focus()}
  function outside(e){if(!root.contains(e.target))close(false)}
  function pick(v){qty[line.id]=Number(v);sel.value=v;trig.querySelector('span').textContent=v;close(true);refresh()}
  trig.addEventListener('click',function(){
    if(panel){close(false);return}
    if(pending)return;
    act=Math.max(0,opts.indexOf(String(qty[line.id])));
    panel=d.createElement('div');
    panel.className='absolute inset-x-0 top-full z-20 mt-1 flex min-w-[12rem] flex-col overflow-hidden rounded-ck bg-ck-bg [box-shadow:var(--ck-section-shadow)]';
    panel.innerHTML='<div id="'+id+'-list" role="listbox" aria-label="How many" tabindex="-1" class="max-h-60 overflow-y-auto p-1 outline-none"></div>';
    root.insertBefore(panel,trig.nextSibling);trig.setAttribute('aria-expanded','true');draw();
    var list=panel.querySelector('[role=listbox]');list.focus();
    list.addEventListener('keydown',function(e){
      if(e.key==='Escape'){e.preventDefault();close(true)}
      else if(e.key==='ArrowDown'){e.preventDefault();act=Math.min(act+1,opts.length-1);draw()}
      else if(e.key==='ArrowUp'){e.preventDefault();act=Math.max(act-1,0);draw()}
      else if(e.key==='Enter'){e.preventDefault();pick(opts[act])}
    });
    d.addEventListener('pointerdown',outside);
  });
  return wrap;
}

// ---- Reason and note ----
radios.forEach(function(r){r.addEventListener('change',refresh)});
note.addEventListener('input',refresh);
function reason(){var i=radios.findIndex(function(r){return r.checked});return i<0?null:D.reasons[i]}

// ---- Photos (`ReturnPhotos`) ----
var photoCard=d.getElementById('return-photos'),tiles=photoCard.querySelector('ul'),help=tiles.nextElementSibling;
function drawPhotos(){
  var h='';
  photos.forEach(function(url,i){h+='<li class="flex flex-col items-center"><span class="'+D.tile+' border-ck-line bg-ck-soft"><img src="'+esc(url)+'" alt="" class="size-full! object-cover"></span><button type="button" data-remove="'+i+'"'+(pending?' disabled=""':'')+' aria-label="Remove photo" class="inline-flex min-h-11 items-center rounded-sm bg-transparent! px-1! text-[0.8125rem]! text-ck-ink! underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]">Remove</button></li>'});
  if(photos.length<MAX_PHOTOS){
    var off=pending||uploading;
    h+='<li><label class="'+D.tile+' cursor-pointer border-dashed border-ck-line-strong focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-disabled:cursor-not-allowed has-disabled:opacity-60">'+(uploading?D.icons.upload+'Uploading photo':D.icons.plus+'Add photo')+'<input type="file" accept="'+TYPES.join(',')+'" aria-label="Add a photo" class="sr-only"'+(off?' disabled=""':'')+'></label></li>';
  }
  tiles.innerHTML=h;
  [].forEach.call(tiles.querySelectorAll('[data-remove]'),function(b){b.addEventListener('click',function(){photos.splice(Number(b.getAttribute('data-remove')),1);drawPhotos();refresh()})});
  var file=tiles.querySelector('input[type="file"]');if(file)file.addEventListener('change',pickPhoto);
  var old=photoCard.querySelector('[data-photo-err]');if(old)old.remove();
  if(photoErr){var p=d.createElement('div');p.setAttribute('data-photo-err','');p.className='contents';p.innerHTML=errP(null,photoErr);help.after(p)}
}
(function(){var f=tiles.querySelector('input[type="file"]');if(f)f.addEventListener('change',pickPhoto)})();
function pickPhoto(e){
  var f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  photoErr=null;
  if(photos.length>=MAX_PHOTOS){photoErr=ERR.photoLimit;drawPhotos();return}
  if(TYPES.indexOf(f.type)<0){photoErr=ERR.photoType;drawPhotos();return}
  if(f.size>MAX_BYTES){photoErr=ERR.photoSize;drawPhotos();return}
  uploading=true;drawPhotos();
  var body=new FormData();body.set('photo',f);
  fetch(D.photoAction,{method:'POST',body:body,credentials:'same-origin',headers:{accept:'application/json'}})
    .then(function(r){return r.json().catch(function(){return null})}).catch(function(){return null})
    .then(function(r){
      uploading=false;
      if(r&&r.ok&&r.url)photos.push(r.url);else photoErr=r&&r.error?r.error:ERR.photoFailed;
      drawPhotos();refresh();
    });
}

// ---- What is still missing (`gapsNow`), drawn once Send was pressed ----
function gapsNow(){
  var g=[];
  if(!Object.keys(qty).some(function(k){return qty[k]>0}))g.push('items');
  if(!reason())g.push('reason');
  if(note.value.trim().length<NOTE_MIN)g.push('note');
  if(photos.length===0)g.push('photos');
  return g;
}
function mark(id,msg,invalid){
  var card=d.getElementById(id),cls=card.className.replace(' '+D.invalid,'');
  card.className=(msg||invalid)?cls+' '+D.invalid:cls;
  var old=card.querySelector(':scope > [data-gap]');if(old)old.remove();
  if(card.tagName==='FIELDSET'){if(msg)card.setAttribute('aria-describedby',id+'-error');else card.removeAttribute('aria-describedby')}
  if(msg){var w=d.createElement('div');w.className='contents';w.setAttribute('data-gap','');w.innerHTML=errP(id+'-error',msg);card.appendChild(w)}
}
function refresh(){
  var gaps=tried?gapsNow():[],has=function(k){return gaps.indexOf(k)>=0};
  mark('return-items',has('items')?GAP.items:null);
  mark('return-reason',has('reason')?GAP.reason:null,has('note'));
  mark('return-photos',has('photos')?GAP.photos:null);
  // The note's own line, right under it.
  var noteErr=d.getElementById('return-note-error'),label=note.closest('label');
  if(has('note')){
    note.setAttribute('aria-invalid','true');note.setAttribute('aria-describedby','return-note-error');
    if(!noteErr){var w=d.createElement('div');w.className='contents';w.innerHTML=errP('return-note-error',GAP.note);label.after(w)}
  }else{
    note.removeAttribute('aria-invalid');note.removeAttribute('aria-describedby');
    if(noteErr)noteErr.parentNode.remove();
  }
  var sum=right.querySelector(':scope > [data-summary]');if(sum)sum.remove();
  var m=gaps.length>0?(gaps.length===1?'Fill the part marked in red.':'Fill the '+gaps.length+' parts marked in red.'):serverErr;
  if(m){var s=d.createElement('div');s.className='contents';s.setAttribute('data-summary','');s.innerHTML=errP(null,m);right.insertBefore(s,submit)}
  return gaps;
}
function showGap(gap){
  var card=d.getElementById(CARD[gap]);if(!card)return;
  var still=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({behavior:still?'auto':'smooth',block:'start'});
  var t=gap==='note'?note:(card.querySelector('[role="checkbox"]:not([data-disabled])')||card.querySelector('input:not(:disabled), button'));
  if(t)t.focus({preventScroll:true});
}
function busy(on){
  pending=on;
  rows.forEach(function(li,i){
    var line=D.lines[i],box=li.querySelector('input[type="checkbox"]'),tick=li.querySelector('[role="checkbox"]');
    if(!line||!box||line.returnable<1)return;
    box.disabled=on;
    if(on){tick.setAttribute('data-disabled','');tick.setAttribute('aria-disabled','true');tick.tabIndex=-1}
    else{tick.removeAttribute('data-disabled');tick.removeAttribute('aria-disabled');tick.tabIndex=0}
  });
  radios.forEach(function(r){r.disabled=on});note.disabled=on;
  submit.disabled=on;
  if(on)submit.setAttribute('aria-busy','true');else submit.removeAttribute('aria-busy');
  submit.innerHTML=on?D.icons.spinner+'Sending':'Send return request';
  drawPhotos();
}
form.addEventListener('submit',function(e){
  e.preventDefault();if(pending)return;
  tried=true;serverErr=null;
  var gaps=refresh();
  if(gaps[0]){showGap(gaps[0]);return}
  var lines=Object.keys(qty).filter(function(k){return qty[k]>0}).map(function(k){return {orderLineId:k,quantity:qty[k]}});
  busy(true);
  fetch(D.requestAction,{method:'POST',credentials:'same-origin',headers:{accept:'application/json','content-type':'application/json'},
    body:JSON.stringify({orderNumber:D.number,lines:lines,reason:reason(),note:note.value,photos:photos,preference:'refund',exchange:[]})})
    .then(function(r){return r.json().catch(function(){return null})}).catch(function(){return null})
    .then(function(r){
      if(r&&r.ok&&r.to){location.href=r.to;return}
      busy(false);serverErr=r&&r.error?r.error:ERR.generic;refresh();
    });
});
})();
