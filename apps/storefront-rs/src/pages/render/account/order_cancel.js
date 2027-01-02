(function(){
// "Cancel order" on the account order page the Rust storefront draws: React's `SelfServiceAction`
// (components/account/self-service-action.tsx, kind "cancel") without React. The block's button
// opens the reason form in place; the answer comes from `/theme-actions/order-cancel`
// (`shopperCancelAction`), which checks every rule again.
var D=__DATA__,d=document,help=d.querySelector('[aria-labelledby="order-help"]');if(!help)return;
var li=[].find.call(help.querySelectorAll('li'),function(x){var h=x.querySelector('h3');return h&&h.textContent==='Cancel order'});if(!li)return;
var btn=li.querySelector(':scope > button');if(!btn||btn.disabled)return;
function esc(v){return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
btn.addEventListener('click',open);

function open(){
  var wrap=d.createElement('div');wrap.className='contents';wrap.innerHTML=D.form;
  btn.replaceWith(wrap);
  var form=wrap.querySelector('form'),sel=form.querySelector('select'),trig=form.querySelector('button[aria-haspopup]'),root=trig.parentNode,
    keep=form.querySelector('button[data-keep]'),sub=form.querySelector('button[type="submit"]'),errBox=form.querySelector('[data-err]'),note=form.querySelector('input'),
    panel=null,act=0,pending=false;
  function label(){var o=D.options.find(function(o){return o[0]===sel.value});trig.querySelector('span').textContent=o?o[1]:''}
  function draw(){
    var list=panel.querySelector('[role=listbox]'),h='';
    D.options.forEach(function(o,i){h+='<div id="'+D.id+'-list-'+i+'" role="option" tabindex="-1" aria-selected="'+(o[0]===sel.value)+'" class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[0.5rem] px-2.5 text-[0.9375rem] text-ck-ink '+(i===act?'bg-ck-soft':'')+'"><span class="min-w-0 flex-1 truncate">'+esc(o[1])+'</span>'+(o[0]===sel.value?D.check:'')+'</div>'});
    list.innerHTML=h;list.setAttribute('aria-activedescendant',D.id+'-list-'+act);
    [].forEach.call(list.children,function(el,i){
      el.addEventListener('pointerenter',function(){if(act!==i){act=i;draw()}});
      el.addEventListener('click',function(){pick(D.options[i][0])});
    });
  }
  function close(focus){if(!panel)return;panel.remove();panel=null;trig.setAttribute('aria-expanded','false');d.removeEventListener('pointerdown',outside);if(focus)trig.focus()}
  function outside(e){if(!root.contains(e.target))close(false)}
  function pick(v){sel.value=v;label();close(true)}
  trig.addEventListener('click',function(){
    if(panel){close(false);return}
    act=Math.max(0,D.options.findIndex(function(o){return o[0]===sel.value}));
    panel=d.createElement('div');
    panel.className='absolute inset-x-0 top-full z-20 mt-1 flex min-w-[12rem] flex-col overflow-hidden rounded-ck bg-ck-bg [box-shadow:var(--ck-section-shadow)]';
    panel.innerHTML='<div id="'+D.id+'-list" role="listbox" aria-label="'+esc(D.label)+'" tabindex="-1" class="max-h-60 overflow-y-auto p-1 outline-none"></div>';
    root.insertBefore(panel,trig.nextSibling);trig.setAttribute('aria-expanded','true');draw();
    var list=panel.querySelector('[role=listbox]');list.focus();
    list.addEventListener('keydown',function(e){
      if(e.key==='Escape'){e.preventDefault();close(true)}
      else if(e.key==='ArrowDown'){e.preventDefault();act=Math.min(act+1,D.options.length-1);draw()}
      else if(e.key==='ArrowUp'){e.preventDefault();act=Math.max(act-1,0);draw()}
      else if(e.key==='Enter'){e.preventDefault();pick(D.options[act][0])}
    });
    d.addEventListener('pointerdown',outside);
  });
  function error(m){errBox.innerHTML=m?'<p class="'+D.err+'" role="alert">'+esc(m)+'</p>':''}
  function busy(on){
    pending=on;keep.disabled=on;sub.disabled=on;
    if(on)sub.setAttribute('aria-busy','true');else sub.removeAttribute('aria-busy');
    sub.innerHTML=on?D.spinner+'Cancelling':'Yes, cancel my order'+D.arrow;
  }
  keep.addEventListener('click',function(){close(false);wrap.replaceWith(btn);btn.focus()});
  form.addEventListener('submit',function(e){
    e.preventDefault();if(pending)return;
    if(!sel.value){error('Choose a reason.');return}
    error(null);busy(true);
    var body='number='+D.number+'&reason='+encodeURIComponent(sel.value)+'&note='+encodeURIComponent(note.value);
    fetch('/theme-actions/order-cancel',{method:'POST',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded'},body:body,credentials:'same-origin'})
      .then(function(r){return r.ok?r.json():null}).catch(function(){return null})
      .then(function(r){
        busy(false);
        if(!r||!r.ok){error(r&&r.error?r.error:D.generic);return}
        wrap.innerHTML='<p class="text-[0.875rem] font-medium leading-snug text-ck-success" role="status">'+(r.kind==='cancelled'?'Your order is cancelled.':'Got it. We will cancel and refund within 1 to 2 days.')+'</p>';
        // React refreshes the page's data; here the page loads again to show the new state.
        setTimeout(function(){location.reload()},1500);
      });
  });
}
})();
