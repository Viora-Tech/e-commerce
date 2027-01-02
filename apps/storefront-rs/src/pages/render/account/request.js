(function(){
// The account's request page the Rust storefront draws: React's `OfferAnswer` and `ClaimReplyBox`
// (components/account/offer-answer.tsx, claim-reply-box.tsx, claim-thread-scroll.tsx) without
// React. The offer's yes or no goes to `/theme-actions/offer-answer` (`answerOfferAction`) and the
// page reloads, as React's revalidated page does; a message goes to `/theme-actions/claim-message`
// (`sendClaimMessageAction`) and the chat is drawn again from the page itself.
var D=__DATA__,d=document;
function esc(v){return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#x27;')}
function errP(id,m){return '<p'+(id?' id="'+id+'"':'')+' class="'+D.err+'" role="alert">'+D.alert+esc(m)+'</p>'}
function post(a,fields){
  var body=Object.keys(fields).map(function(k){return encodeURIComponent(k)+'='+encodeURIComponent(fields[k])}).join('&');
  return fetch(a,{method:'POST',credentials:'same-origin',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:body})
    .then(function(r){if(!r.ok)throw 0;return r.json()});
}

// ---- `OfferAnswer` ----
var offer=d.querySelector('section[aria-labelledby="request-offer"]');
if(offer){
  var said=offer.querySelector('p'),btns=offer.querySelectorAll('button'),yes=btns[0],no=btns[1],yesText=yes.textContent;
  var showErr=function(m){var e=offer.querySelector('[role=alert]');if(e)e.remove();if(m)said.insertAdjacentHTML('afterend',errP(null,m))};
  var answer=function(ok){
    yes.disabled=true;no.disabled=true;yes.setAttribute('aria-busy','true');yes.textContent='Sending';
    var done=function(){yes.disabled=false;no.disabled=false;yes.removeAttribute('aria-busy');yes.textContent=yesText};
    post(D.offerAction,{requestId:D.requestId,orderNumber:D.orderNumber,yes:ok?'true':'false'}).then(function(r){
      if(r&&r.location){location.assign(r.location);return}
      if(r&&r.error){done();showErr(r.error);return}
      location.reload();
    }).catch(function(){done();showErr('Something went wrong. Please try again.')});
  };
  yes.addEventListener('click',function(){answer(true)});
  no.addEventListener('click',function(){answer(false)});
}

// ---- `ClaimReplyBox` and `ClaimThreadScroll` ----
var box=d.getElementById('claim-reply');if(!box)return;
var card=box.closest('section'),form=box.closest('form'),send=form.querySelector('button[type="submit"]'),left=d.getElementById('claim-reply-left'),hint=d.getElementById('claim-reply-hint');
var st={pending:false,error:null,sent:false};
function bottom(){var t=card.querySelector('section[aria-label]');if(t)t.scrollTop=t.scrollHeight}
bottom();
function empty(){return !box.value.trim()}
function draw(){
  left.textContent=(D.max-box.value.length)+' characters left';
  box.disabled=st.pending;
  send.disabled=st.pending||empty();
  if(st.pending){send.setAttribute('aria-busy','true');send.setAttribute('aria-label','Sending...');send.innerHTML=D.spinner}
  else{send.removeAttribute('aria-busy');send.setAttribute('aria-label','Send message');send.innerHTML=D.send}
  if(st.error)box.setAttribute('aria-invalid','true');else box.removeAttribute('aria-invalid');
  box.setAttribute('aria-describedby',(st.error?'claim-reply-error ':'')+'claim-reply-left claim-reply-hint');
  var e=d.getElementById('claim-reply-error');if(e)e.remove();
  if(st.error)hint.insertAdjacentHTML('afterend',errP('claim-reply-error',st.error));
  var s=form.querySelector('[role=status]');if(s)s.remove();
  if(st.sent){var after=d.getElementById('claim-reply-error')||hint;after.insertAdjacentHTML('afterend','<p class="px-2 text-[0.875rem] text-ck-success" role="status">Message sent.</p>')}
}
// The chat as the page now draws it (the new message, any status since), in place of the old one.
function refresh(){
  fetch(location.href,{credentials:'same-origin',headers:{accept:'text/html'}}).then(function(r){return r.ok?r.text():null}).then(function(html){
    if(!html)return;
    var doc=new DOMParser().parseFromString(html,'text/html'),fresh=doc.querySelector('section[aria-labelledby="claim-messages"]');
    if(!fresh||!fresh.children[2]||!card.children[2])return;
    card.replaceChild(d.importNode(fresh.children[2],true),card.children[2]);bottom();
  }).catch(function(){});
}
function go(){
  if(empty()){st.error='Write a message first.';draw();return}
  st.pending=true;draw();
  post(D.messageAction,{claimId:D.requestId,orderNumber:D.orderNumber,requestNumber:D.requestNumber,body:box.value}).then(function(r){
    if(r&&r.location){location.assign(r.location);return}
    st.pending=false;
    if(!r||r.error){st.error=r&&r.error?r.error:'Your message was not sent. Please try again.';st.sent=false;draw();return}
    st.error=null;st.sent=true;box.value='';draw();refresh();
  }).catch(function(){st.pending=false;st.error='Your message was not sent. Please try again.';st.sent=false;draw()});
}
box.addEventListener('input',function(){st.sent=false;draw()});
// Enter while typing Hindi with an input method picks a word; it must not send.
box.addEventListener('keydown',function(e){if(e.key!=='Enter'||e.shiftKey||e.isComposing)return;e.preventDefault();if(!st.pending&&!empty())go()});
form.addEventListener('submit',function(e){e.preventDefault();if(!st.pending)go()});
})()
