(function(){
// The account's warranty claim form the Rust storefront draws: React's `WarrantyForm`
// (components/account/warranty-form.tsx, with `ClaimFiles`, `ClaimLinks` and `SendBackFields`)
// without React. Files go up as soon as they are picked, as `uploadClaimFile` sends them: small
// ones to `/account/claim-files`, a video over the relay size straight to storage with a ticket
// from `/theme-actions/claim-video`. The claim goes to `/theme-actions/warranty-request`
// (`submitWarrantyAction`, which checks every rule again). Send with parts left empty marks each
// card in red and says what it needs.
var D=__DATA__,d=document,item=d.getElementById('claim-item');if(!item)return;
var form=item.closest('form');
var PROBLEMS=['not_on','clicks','wireless','other'];
var GAP={item:'Pick the item.',problem:'Pick what is wrong.',note:'Tell us what happened, in a few words.',serial:'Add the serial number.'};
var CARD={item:'claim-item',problem:'claim-problem',note:'claim-problem',media:'claim-media',serial:'claim-serial'};
var ERR={tooMany:'You can add up to 3 photos and 1 video.',photoType:'Photos must be JPG, PNG or WEBP. Videos must be MP4 or MOV.',photoSize:'Each photo must be 2 MB or smaller.',videoSize:'The video must be 10 MB or smaller.',videoLength:'The video must be 30 seconds or shorter.',uploadFailed:'The file did not upload. Please try again.',videoFailed:'The video did not upload. Try a shorter one.',generic:'Something went wrong. Please try again.'};
var PHOTO_TYPES={'image/jpeg':1,'image/png':1,'image/webp':1},VIDEO_TYPES={'video/mp4':1,'video/quicktime':1};
var PHOTOS=3,PHOTO_MAX=2*1024*1024,VIDEO_MAX=10*1024*1024,RELAY_MAX=9*1024*1024,VIDEO_SECONDS=30,LINKS=3,LINK_MAX=500,NOTE_MIN=10;
var st={line:D.lines.length===1?D.lines[0].id:null,problem:null,files:[],links:[],uploading:false,fileErr:null,offer:false,linking:false,linkText:'',linkErr:null,serial:'',pickup:'courier',addr:null,choosing:false,tried:false,pending:false,error:null};
function esc(v){return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#x27;')}
function errP(id,m){return '<p'+(id?' id="'+id+'"':'')+' class="'+D.err+'" role="alert">'+D.icons.alert+esc(m)+'</p>'}
var note=d.getElementById('claim-note'),submit=form.querySelector('button[type="submit"]'),right=submit.parentNode;

// ---- `claim-file-rules.ts` ----
function checkFile(f){
  var t=(f.type||'').toLowerCase();
  if(PHOTO_TYPES[t])return f.size>0&&f.size<=PHOTO_MAX?{ok:true,video:false}:{ok:false,error:'photoSize'};
  if(VIDEO_TYPES[t])return f.size>0&&f.size<=VIDEO_MAX?{ok:true,video:true}:{ok:false,error:'videoSize'};
  return {ok:false,error:'photoType'};
}
function sizeLabel(b){var mb=b/(1024*1024);if(mb<0.1)return Math.max(1,Math.round(b/1024))+' KB';return (mb<10?mb.toFixed(1):Math.round(mb))+' MB'}
function claimLink(raw){
  var t=raw.trim();if(!t||t.length>LINK_MAX)return null;
  try{var u=new URL(t);if(u.protocol!=='https:'&&u.protocol!=='http:')return null;return u.hostname.indexOf('.')>=0?u.toString():null}catch(e){return null}
}
function line(){return D.lines.find(function(l){return l.id===st.line})}
function askSerial(){var l=line();return !!(l&&l.askSerial)}
function gapsNow(){
  var g=[],photos=st.files.filter(function(f){return !f.video}).length,video=st.files.some(function(f){return f.video}),linked=st.links.length>0;
  if(!st.line)g.push('item');
  if(!st.problem)g.push('problem');
  if(note.value.trim().length<NOTE_MIN)g.push('note');
  if((D.proof.photos&&photos===0&&!linked)||(D.proof.video&&!video&&!linked))g.push('media');
  if(askSerial()&&!st.serial.trim())g.push('serial');
  return g;
}
function mediaGap(){
  var p=D.proof.photos,v=D.proof.video;
  return p&&v?'Add a photo and a video of the problem, or paste a link.':v?'Add a video of the problem, or paste a link.':'Add a photo of the problem, or paste a link.';
}

// ---- The item, the problem and the note ----
[].forEach.call(item.querySelectorAll('input[name="item"]'),function(r,i){r.addEventListener('change',function(){st.line=D.lines[i].id;drawSerial();refresh()})});
[].forEach.call(d.getElementById('claim-problem').querySelectorAll('input[name="problem"]'),function(r,i){r.addEventListener('change',function(){st.problem=PROBLEMS[i];refresh()})});
note.addEventListener('input',refresh);

// ---- The serial number (only for an item that asks for it) ----
function drawSerial(){
  var card=d.getElementById('claim-serial');
  if(!askSerial()){if(card)card.remove();return}
  if(card)return;
  var w=d.createElement('div');w.innerHTML=D.serial;card=w.firstChild;
  d.getElementById('claim-media').after(card);wireSerial();
}
function wireSerial(){
  var i=d.getElementById('claim-serial-number');if(!i)return;
  i.value=st.serial;i.disabled=st.pending;
  i.addEventListener('input',function(){st.serial=i.value;refresh()});
}
wireSerial();

// ---- Photos, video and links (`ClaimFiles`, `ClaimLinks`) ----
var media=d.getElementById('claim-media');
function linksHtml(){
  var full=st.links.length>=LINKS,h='<div class="flex flex-col gap-3">';
  if(st.links.length){
    h+='<ul class="flex flex-col gap-1" aria-label="Your links">';
    st.links.forEach(function(u,i){h+='<li class="flex min-w-0 items-center justify-between gap-3"><a href="'+esc(u)+'" target="_blank" rel="noopener noreferrer nofollow" class="min-w-0 truncate text-[0.875rem] text-ck-ink! underline underline-offset-4">'+esc(u)+'</a><button type="button" data-unlink="'+i+'"'+(st.pending?' disabled=""':'')+' class="'+D.linkDanger+'">Remove</button></li>'});
    h+='</ul>';
  }
  if(!full){
    var note2=st.linkErr?'claim-link-error':'claim-link-hint';
    h+='<div class="flex flex-col gap-2 sm:flex-row sm:items-start"><div class="min-w-0 flex-1"><div class="flex min-w-0 flex-col gap-2"><label for="claim-link" class="'+D.label+'">Link to your photo or video</label><div class="relative"><input id="claim-link" name="claim-link" class="'+D.input+'  " type="url" inputmode="url" autocomplete="off" placeholder="https://" maxlength="'+LINK_MAX+'" value="'+esc(st.linkText)+'"'+(st.linkErr?' aria-invalid="true"':'')+' aria-describedby="'+note2+'"></div>'+
      (st.linkErr?'<p id="claim-link-error" class="flex items-start gap-1.5 text-[0.8125rem] leading-snug text-ck-danger">'+D.icons.fieldAlert+esc(st.linkErr)+'</p>':'<p id="claim-link-hint" class="text-[0.8125rem] leading-snug text-ck-muted">Google Drive, YouTube or any link anyone can open. Up to 3 links.</p>')+
      '</div></div><button type="button" data-add-link=""'+(st.pending||!st.linkText.trim()?' disabled=""':'')+' class="'+D.secondary+' shrink-0 sm:mt-[1.71875rem] sm:h-13!">Add link</button></div>';
  }
  return h+'</div>';
}
function drawMedia(){
  var focused=d.activeElement&&d.activeElement.id==='claim-link';
  var off=st.pending||st.uploading,h='<h2 id="claim-media-title" class="'+D.title+'">Photos and video</h2><ul class="flex flex-wrap gap-2">';
  st.files.forEach(function(f,i){h+='<li class="flex flex-col items-center"><span class="'+D.tile+' border-ck-line bg-ck-soft">'+(f.video?'Video':'<img src="'+esc(f.url)+'" alt="" class="size-full! object-cover">')+'</span><button type="button" data-remove="'+i+'"'+(off?' disabled=""':'')+' class="inline-flex min-h-11 items-center rounded-sm bg-transparent! px-1! text-[0.8125rem]! text-ck-ink! underline outline-none focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)]">Remove</button></li>'});
  if(st.files.length<=PHOTOS)h+='<li><label class="'+D.tile+' cursor-pointer border-dashed border-ck-line-strong focus-within:[box-shadow:0_0_0_3px_var(--ck-ring)] has-disabled:cursor-not-allowed">'+(st.uploading?D.icons.upload+'Uploading':D.icons.plus+'Add')+'<input type="file" multiple="" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" class="sr-only"'+(off?' disabled=""':'')+'></label></li>';
  h+='</ul><p class="text-[0.8125rem] text-ck-muted">Photos up to 2 MB each, 1 video up to 10 MB.</p>';
  if(st.fileErr)h+=errP(null,st.fileErr);
  var missing=st.tried&&gapsNow().indexOf('media')>=0;
  if(st.linking||st.links.length)h+=linksHtml();
  else if(st.offer||missing)h+='<button type="button" data-paste="" class="'+D.link+' -my-2 self-start underline!">Paste a link instead</button>';
  if(missing)h+=errP('claim-media-error',mediaGap());
  media.innerHTML=h;
  media.className=media.className.replace(' '+D.invalid,'')+(missing?' '+D.invalid:'');
  var file=media.querySelector('input[type="file"]');if(file)file.addEventListener('change',pick);
  [].forEach.call(media.querySelectorAll('[data-remove]'),function(b){b.addEventListener('click',function(){st.files.splice(Number(b.getAttribute('data-remove')),1);refresh()})});
  [].forEach.call(media.querySelectorAll('[data-unlink]'),function(b){b.addEventListener('click',function(){st.links.splice(Number(b.getAttribute('data-unlink')),1);refresh()})});
  var paste=media.querySelector('[data-paste]');if(paste)paste.addEventListener('click',function(){st.linking=true;drawMedia();var i=d.getElementById('claim-link');if(i)i.focus()});
  var li=d.getElementById('claim-link'),add=media.querySelector('[data-add-link]');
  if(li){
    li.addEventListener('input',function(){st.linkText=li.value;add.disabled=st.pending||!li.value.trim()});
    li.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();addLink()}});
    if(focused)li.focus();
  }
  if(add)add.addEventListener('click',addLink);
}
function addLink(){
  if(st.links.length>=LINKS){st.linkErr='You can add up to 3 links.';drawMedia();return}
  var u=claimLink(st.linkText);
  if(!u){st.linkErr='Paste a full link that starts with https://';drawMedia();return}
  st.linkErr=null;st.linkText='';
  if(st.links.indexOf(u)<0)st.links.push(u);
  refresh();
}
(function(){var f=media.querySelector('input[type="file"]');if(f)f.addEventListener('change',pick)})();
function videoSeconds(f){
  return new Promise(function(done){
    var url=URL.createObjectURL(f),el=d.createElement('video');
    var finish=function(s){URL.revokeObjectURL(url);done(s)};
    el.preload='metadata';el.onloadedmetadata=function(){finish(isFinite(el.duration)?el.duration:null)};el.onerror=function(){finish(null)};el.src=url;
  });
}
function json(r){return r?r.json().catch(function(){return null}):null}
// `uploadClaimFile`: one file, resolving where it is kept, or a line the shopper can read.
function upload(f){
  var c=checkFile(f);if(!c.ok)return Promise.reject(new Error(ERR[c.error]));
  return (c.video?videoSeconds(f):Promise.resolve(null)).then(function(s){
    if(s!==null&&s>VIDEO_SECONDS+2)throw new Error(ERR.videoLength);
    if(f.size>RELAY_MAX){
      return fetch(D.videoAction,{method:'POST',credentials:'same-origin',headers:{accept:'application/json','content-type':'application/json'},body:JSON.stringify({type:f.type,size:f.size})})
        .catch(function(){return null}).then(json).then(function(t){
          if(!t||!t.ok)throw new Error(t&&t.error?t.error:ERR.videoFailed);
          return fetch(t.upload.url,{method:'PUT',headers:t.upload.headers,body:f}).catch(function(){return null}).then(function(r){
            if(!r||!r.ok)throw new Error(ERR.videoFailed);
            return {url:t.url,video:true};
          });
        });
    }
    var body=new FormData();body.set('file',f);
    return fetch(D.fileRoute,{method:'POST',body:body,credentials:'same-origin'}).catch(function(){return null}).then(json).then(function(r){
      if(!r||!r.ok)throw new Error(r&&r.error?r.error:ERR.uploadFailed);
      return {url:r.url,video:c.video};
    });
  });
}
function pick(e){
  var picked=[].slice.call(e.target.files||[]);e.target.value='';if(!picked.length)return;
  st.fileErr=null;st.offer=false;st.uploading=true;drawMedia();drawButton();
  var chain=Promise.resolve();
  picked.forEach(function(f){chain=chain.then(function(){
    var video=(f.type||'').indexOf('video/')===0;
    if(st.files.filter(function(x){return x.video===video}).length>=(video?1:PHOTOS))throw new Error(ERR.tooMany);
    var c=checkFile(f);
    if(!c.ok&&c.error!=='photoType'){var big=new Error('"'+f.name+'" is '+sizeLabel(f.size)+'. '+(video?'A video can be up to 10 MB':'A photo can be up to 2 MB')+'.');big.tooBig=true;throw big}
    return upload(f).then(function(saved){st.files.push(saved);drawMedia()});
  })});
  chain.catch(function(err){st.offer=!!(err&&err.tooBig);st.fileErr=err&&err.message?err.message:ERR.uploadFailed})
    .then(function(){st.uploading=false;refresh()});
}

// ---- `SendBackFields` ----
var addrSec=d.getElementById('send-back-address').closest('section');
function row(id,name,label,hint,checked){
  return '<label for="'+id+'" class="'+D.choice+' items-start py-1.5"><input id="'+id+'" type="radio" class="'+D.radio+'" name="'+name+'"'+(checked?' checked=""':'')+(st.pending?' disabled=""':'')+'><span class="flex min-w-0 flex-col gap-0.5"><span class="text-[0.9375rem] leading-5">'+esc(label)+'</span>'+(hint?'<span class="text-[0.8125rem] text-ck-muted">'+esc(hint)+'</span>':'')+'</span></label>';
}
function drawAddr(){
  var shown=st.addr?D.saved.find(function(a){return a.id===st.addr}):null;
  if(!shown&&D.original)shown=D.original;
  var h='<h2 id="send-back-address" class="'+D.title+'">Pick up from here</h2>';
  if(st.choosing||!shown){
    h+='<div class="flex flex-col gap-2">';
    if(D.original)h+=row('claim-address-order','address','The address on your order',D.original.hint,st.addr===null);
    D.saved.forEach(function(a,i){h+=row('claim-address-'+i,'address',a.name,a.hint,st.addr===a.id)});
    h+='<a class="'+D.link+' self-start underline!" href="/account/addresses">Add an address to your account</a></div>';
  }else{
    var p=shown.lines;
    h+='<address class="text-[0.9375rem] leading-relaxed text-ck-muted not-italic">'+esc(p[0])+'<br>'+esc(p[1])+'<br>'+esc(p[2])+', '+esc(p[3])+' '+esc(p[4])+'<br>'+esc(p[5])+'</address><button type="button"'+(st.pending?' disabled=""':'')+' class="'+D.link+' -my-2 self-start underline!">Change address</button>';
  }
  addrSec.innerHTML=h;wireAddr();
}
function wireAddr(){
  var c=addrSec.querySelector('button');
  if(c)c.addEventListener('click',function(){st.choosing=true;drawAddr()});
  var o=d.getElementById('claim-address-order');if(o)o.addEventListener('change',function(){st.addr=null;drawAddr()});
  var rows=[].slice.call(addrSec.querySelectorAll('input[name="address"]')).filter(function(r){return r.id!=='claim-address-order'});
  rows.forEach(function(r,i){r.addEventListener('change',function(){st.addr=D.saved[i].id;drawAddr()})});
}
wireAddr();
var pickups=[].slice.call(form.querySelectorAll('input[name="pickup"]'));
pickups.forEach(function(r,i){r.addEventListener('change',function(){st.pickup=i===0?'courier':'customer'})});

// ---- The red marks after "Send claim", the line above the button, the button ----
function mark(id,msg,invalid){
  var card=d.getElementById(id);if(!card)return;
  card.className=card.className.replace(' '+D.invalid,'')+((msg||invalid)?' '+D.invalid:'');
  var old=card.querySelector(':scope > [data-gap]');if(old)old.remove();
  if(card.tagName==='FIELDSET'){if(msg)card.setAttribute('aria-describedby',id+'-error');else card.removeAttribute('aria-describedby')}
  if(msg){var w=d.createElement('div');w.className='contents';w.setAttribute('data-gap','');w.innerHTML=errP(id+'-error',msg);card.appendChild(w)}
}
function drawButton(){
  submit.disabled=st.pending||st.uploading;
  if(st.pending)submit.setAttribute('aria-busy','true');else submit.removeAttribute('aria-busy');
  submit.innerHTML=st.pending?D.icons.spinner+'Sending':'Send claim';
}
function refresh(){
  var gaps=st.tried?gapsNow():[],has=function(k){return gaps.indexOf(k)>=0};
  mark('claim-item',has('item')?GAP.item:null);
  mark('claim-problem',has('problem')?GAP.problem:null,has('note'));
  var noteErr=d.getElementById('claim-note-error'),label=note.closest('label');
  if(has('note')){
    note.setAttribute('aria-invalid','true');note.setAttribute('aria-describedby','claim-note-error');
    if(!noteErr){var w=d.createElement('div');w.className='contents';w.innerHTML=errP('claim-note-error',GAP.note);label.after(w)}
  }else{
    note.removeAttribute('aria-invalid');note.removeAttribute('aria-describedby');
    if(noteErr)noteErr.parentNode.remove();
  }
  drawMedia();
  // The serial card: red with the field's own line in place of its hint.
  var sc=d.getElementById('claim-serial'),si=d.getElementById('claim-serial-number');
  if(sc&&si){
    var bad=has('serial');
    sc.className=sc.className.replace(' '+D.invalid,'')+(bad?' '+D.invalid:'');
    var hint=d.getElementById('claim-serial-number-hint'),e=d.getElementById('claim-serial-number-error');
    if(bad&&!e){
      var p=d.createElement('p');p.id='claim-serial-number-error';p.className='flex items-start gap-1.5 text-[0.8125rem] leading-snug text-ck-danger';p.innerHTML=D.icons.fieldAlert+esc(GAP.serial);
      (hint||si.parentNode).after(p);if(hint)hint.remove();
      si.setAttribute('aria-invalid','true');si.setAttribute('aria-describedby','claim-serial-number-error');
    }else if(!bad&&e){
      var q=d.createElement('p');q.id='claim-serial-number-hint';q.className='text-[0.8125rem] leading-snug text-ck-muted';q.textContent='It is on the sticker under the item, after "S/N".';
      e.after(q);e.remove();si.removeAttribute('aria-invalid');si.setAttribute('aria-describedby','claim-serial-number-hint');
    }
  }
  var sum=right.querySelector(':scope > [data-summary]');if(sum)sum.remove();
  var m=gaps.length>0?(gaps.length===1?'Fill the part marked in red.':'Fill the '+gaps.length+' parts marked in red.'):st.error;
  if(m){var s=d.createElement('div');s.className='contents';s.setAttribute('data-summary','');s.innerHTML=errP(null,m);right.insertBefore(s,submit)}
  drawButton();
  return gaps;
}
function showGap(gap){
  var card=d.getElementById(CARD[gap]);if(!card)return;
  var still=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  card.scrollIntoView({behavior:still?'auto':'smooth',block:'start'});
  var t=gap==='note'?note:card.querySelector('input:not(:disabled), textarea, button');
  if(t)t.focus({preventScroll:true});
}
function busy(on){
  st.pending=on;
  [].forEach.call(form.querySelectorAll('input[name="item"],input[name="problem"],input[name="pickup"],input[name="address"]'),function(r){r.disabled=on});
  note.disabled=on;var c=addrSec.querySelector('button');if(c)c.disabled=on;
  refresh();
}
form.addEventListener('submit',function(e){
  e.preventDefault();if(st.pending)return;
  st.tried=true;
  var gaps=refresh();
  if(gaps[0]){showGap(gaps[0]);return}
  if(!st.line||!st.problem)return;
  st.error=null;busy(true);
  var video=st.files.find(function(f){return f.video});
  fetch(D.requestAction,{method:'POST',credentials:'same-origin',headers:{accept:'application/json','content-type':'application/json'},
    body:JSON.stringify({orderNumber:D.number,orderLineId:st.line,problem:st.problem,note:note.value,photos:st.files.filter(function(f){return !f.video}).map(function(f){return f.url}),videoUrl:video?video.url:null,links:st.links,serialNumber:askSerial()?st.serial:'',wantedPickup:st.pickup,addressId:st.addr})})
    .then(json).catch(function(){return null})
    .then(function(r){
      if(r&&r.ok&&r.to){location.href=r.to;return}
      st.error=r&&r.error?r.error:ERR.generic;busy(false);
    });
});
})();
