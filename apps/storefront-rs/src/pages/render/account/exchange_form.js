(function(){
// The account's exchange form the Rust storefront draws: React's `ExchangeForm`
// (components/account/exchange-form.tsx, with `SwapPicker`, `SendBackFields` and `CheckoutSelect`)
// without React. The request goes to `/theme-actions/exchange-request` (`submitExchangeAction`,
// which checks the window, the units, the stock and the address again); a size that sold out
// meanwhile comes back as `soldOut` and is struck through here.
var D=__DATA__,d=document,title=d.getElementById('swap-title');if(!title)return;
var form=title.closest('form');
var GENERIC='Something went wrong. Please try again.';
function esc(v){return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#x27;')}
function cur(l){var v=l.variants.find(function(v){return v.current});return v?v.values.slice():[]}
var st={line:0,qty:1,picked:cur(D.lines[0]),gone:[],pickup:'courier',addr:null,choosing:false,pending:false,error:null,soldOut:null};
function line(){return D.lines[st.line]}

// ---- `swap-choice.ts` ----
function same(a,b){return a.every(function(v,i){return v===b[i]})}
function pickedVariant(vs,p){return vs.find(function(v){return same(v.values,p)})||null}
function canSwap(v){return !!v&&!v.current&&!v.soldOut&&st.gone.indexOf(v.variantId)<0}
function swapButtons(vs,p,idx){
  var values=[];vs.forEach(function(v){var x=v.values[idx]||'';if(x&&values.indexOf(x)<0)values.push(x)});
  return values.map(function(value){
    var v=pickedVariant(vs,p.map(function(q,i){return i===idx?value:q})),current=!!v&&v.current===true;
    return {value:value,picked:p[idx]===value&&!current,current:current,gone:!current&&!canSwap(v)};
  });
}
function wanted(){return pickedVariant(line().variants,st.picked)}
function ready(){return canSwap(wanted())}
function and(a){return a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a[a.length-1]}

// ---- `SwapPicker` ----
function swapHtml(){
  var l=line(),groups=(l.options.length?l.options:['']),size=l.options.some(function(o){return /size/i.test(o)});
  var h='<section class="'+D.card+'" aria-labelledby="swap-title"><h2 id="swap-title" class="'+D.title+'">'+(size?'Choose your new size':'Choose what you want instead')+'</h2>';
  groups.forEach(function(name,idx){
    var bs=swapButtons(l.variants,st.picked,idx),row='';
    bs.forEach(function(b){
      var off=b.current||b.gone,dead=off&&!l.variants.some(function(v){return v.values[idx]===b.value&&!v.soldOut&&!v.current});
      row+='<button type="button" aria-pressed="'+b.picked+'"'+(dead?' disabled=""':'')+' data-idx="'+idx+'" data-value="'+esc(b.value)+'" class="'+D.button+' '+(b.value.length>5?'col-span-2':'')+' '+(b.picked?D.picked:D.idle)+' '+(off?'text-ck-muted! line-through':'')+'">'+esc(b.value)+(b.gone?'<span class="sr-only"> (sold out)</span>':'')+'</button>';
    });
    var have=bs.find(function(b){return b.current}),out=bs.filter(function(b){return b.gone}).map(function(b){return b.value});
    var words=[have?'You have '+have.value+'.':'',out.length?and(out)+' '+(out.length===1?'is':'are')+' sold out.':''].filter(Boolean).join(' ');
    h+='<fieldset class="flex flex-col gap-2"'+(st.pending?' disabled=""':'')+'><legend class="'+D.label+' mb-2! '+(groups.length===1?'sr-only':'')+'">'+esc(name||'Choose what you want instead')+'</legend><div class="grid grid-cols-[repeat(auto-fill,minmax(3.75rem,1fr))] gap-2">'+row+'</div>'+(words?'<p class="text-[0.8125rem] text-ck-muted">'+esc(words)+'</p>':'')+'</fieldset>';
  });
  if(l.productHref)h+='<a class="'+D.link+' self-start underline!" href="'+esc(l.productHref)+'">See sizes on the product page</a>';
  return h+'</section>';
}
function drawSwap(){
  var old=d.getElementById('swap-title').closest('section'),w=d.createElement('div');
  w.innerHTML=swapHtml();var sec=w.firstChild;old.replaceWith(sec);
  [].forEach.call(sec.querySelectorAll('button[data-idx]'),function(b){b.addEventListener('click',function(){
    var idx=Number(b.getAttribute('data-idx')),v=b.getAttribute('data-value');
    st.picked=st.picked.map(function(p,i){return i===idx?v:p});drawSwap();drawBits();
  })});
}

// ---- What you send back: the item and "How many?" (`CheckoutSelect`) ----
var itemCard=form.querySelector('fieldset');
[].forEach.call(form.querySelectorAll('input[name="item"]'),function(r,i){r.addEventListener('change',function(){
  st.line=i;st.picked=cur(D.lines[i]);st.qty=1;drawQty();drawSwap();drawBits();
})});
function qtyHtml(n){
  var o='';for(var k=1;k<=n;k++)o+='<option value="'+k+'"'+(k===st.qty?' selected=""':'')+'>'+k+'</option>';
  return '<div class="relative flex min-w-0 flex-col gap-2"><span id="exchange-quantity-label" class="'+D.label+'">How many?</span><select aria-hidden="true" tabindex="-1" name="exchange-quantity" class="sr-only">'+o+'</select><button id="exchange-quantity" type="button" aria-haspopup="listbox" aria-expanded="false" aria-labelledby="exchange-quantity-label exchange-quantity" class="'+D.input+' flex cursor-pointer items-center gap-2 text-left"><span class="min-w-0 flex-1 truncate">'+st.qty+'</span>'+D.icons.chevron+'</button></div>';
}
function drawQty(){
  var t=d.getElementById('exchange-quantity'),old=t&&t.closest('.relative');if(old)old.remove();
  var n=line().returnable;if(n<=1)return;
  var w=d.createElement('div');w.innerHTML=qtyHtml(n);var root=w.firstChild;itemCard.appendChild(root);wireQty(root,n);
}
function wireQty(root,n){
  var trig=root.querySelector('button'),sel=root.querySelector('select'),panel=null,act=0,opts=[];
  for(var k=1;k<=n;k++)opts.push(String(k));
  function draw(){
    var list=panel.querySelector('[role=listbox]'),h='';
    opts.forEach(function(v,i){var on=String(st.qty)===v;h+='<div id="exchange-quantity-list-'+i+'" role="option" tabindex="-1" aria-selected="'+on+'" class="flex min-h-11 cursor-pointer items-center gap-2.5 rounded-[0.5rem] px-2.5 text-[0.9375rem] text-ck-ink '+(i===act?'bg-ck-soft':'')+'"><span class="min-w-0 flex-1 truncate">'+v+'</span>'+(on?D.icons.check:'')+'</div>'});
    list.innerHTML=h;list.setAttribute('aria-activedescendant','exchange-quantity-list-'+act);
    [].forEach.call(list.children,function(el,i){
      el.addEventListener('pointerenter',function(){if(act!==i){act=i;draw()}});
      el.addEventListener('click',function(){pick(opts[i])});
    });
  }
  function close(focus){if(!panel)return;panel.remove();panel=null;trig.setAttribute('aria-expanded','false');d.removeEventListener('pointerdown',outside);if(focus)trig.focus()}
  function outside(e){if(!root.contains(e.target))close(false)}
  function pick(v){st.qty=Number(v);sel.value=v;trig.querySelector('span').textContent=v;close(true)}
  trig.addEventListener('click',function(){
    if(panel){close(false);return}
    if(st.pending)return;
    act=Math.max(0,opts.indexOf(String(st.qty)));
    panel=d.createElement('div');
    panel.className='absolute inset-x-0 top-full z-20 mt-1 flex min-w-[12rem] flex-col overflow-hidden rounded-ck bg-ck-bg [box-shadow:var(--ck-section-shadow)]';
    panel.innerHTML='<div id="exchange-quantity-list" role="listbox" aria-label="How many?" tabindex="-1" class="max-h-60 overflow-y-auto p-1 outline-none"></div>';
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
}
(function(){var t=d.getElementById('exchange-quantity');if(t)wireQty(t.closest('.relative'),line().returnable)})();

// ---- What would you like? "My money back" goes to the return form ----
var outcome=[].slice.call(form.querySelectorAll('input[name="outcome"]'));
if(outcome[1])outcome[1].addEventListener('change',function(){outcome[0].checked=true;if(D.returnHref)location.href=D.returnHref});

// ---- `SendBackFields`: where, and how it goes back ----
var addrSec=d.getElementById('send-back-address').closest('section');
function row(id,name,label,hint,checked){
  return '<label for="'+id+'" class="'+D.choice+' items-start py-1.5"><input id="'+id+'" type="radio" class="'+D.radio+'" name="'+name+'"'+(checked?' checked=""':'')+(st.pending?' disabled=""':'')+'><span class="flex min-w-0 flex-col gap-0.5"><span class="text-[0.9375rem] leading-5">'+esc(label)+'</span>'+(hint?'<span class="text-[0.8125rem] text-ck-muted">'+esc(hint)+'</span>':'')+'</span></label>';
}
function drawAddr(){
  var shown=st.addr?D.saved.find(function(a){return a.id===st.addr}):null;
  if(!shown&&D.original)shown=D.original;
  var h='<h2 id="send-back-address" class="'+D.title+'">Pick up and deliver here</h2>';
  if(st.choosing||!shown){
    h+='<div class="flex flex-col gap-2">';
    if(D.original)h+=row('exchange-address-order','address','The address on your order',D.original.hint,st.addr===null);
    D.saved.forEach(function(a,i){h+=row('exchange-address-'+i,'address',a.name,a.hint,st.addr===a.id)});
    h+='<a class="'+D.link+' self-start underline!" href="/account/addresses">Add an address to your account</a></div>';
  }else{
    var p=shown.lines;
    h+='<address class="text-[0.9375rem] leading-relaxed text-ck-muted not-italic">'+esc(p[0])+'<br>'+esc(p[1])+'<br>'+esc(p[2])+', '+esc(p[3])+' '+esc(p[4])+'<br>'+esc(p[5])+'</address><button type="button" data-change=""'+(st.pending?' disabled=""':'')+' class="'+D.link+' -my-2 self-start underline!">Change address</button>';
  }
  addrSec.innerHTML=h;wireAddr();
}
function wireAddr(){
  var c=addrSec.querySelector('button');
  if(c)c.addEventListener('click',function(){st.choosing=true;drawAddr()});
  if(D.original){var o=d.getElementById('exchange-address-order');if(o)o.addEventListener('change',function(){st.addr=null;drawAddr()})}
  // The server draws the saved rows (no order address) with React's ids; the script's own with its own.
  [].forEach.call(addrSec.querySelectorAll('input[name="address"]'),function(r){
    if(r.id==='exchange-address-order')return;
    var i=[].indexOf.call(addrSec.querySelectorAll('input[name="address"]:not(#exchange-address-order)'),r);
    r.addEventListener('change',function(){st.addr=D.saved[i].id;drawAddr()});
  });
}
wireAddr();
var pickups=[].slice.call(form.querySelectorAll('input[name="pickup"]'));
pickups.forEach(function(r,i){r.addEventListener('change',function(){st.pickup=i===0?'courier':'customer'})});

// ---- The line under "What you pay", the button and what it waits for ----
var later=d.getElementById('exchange-pay').closest('section').nextElementSibling,laterWords=later.textContent;
var submit=form.querySelector('button[type="submit"]');
function drawBits(){
  var v=wanted(),ok=ready();
  later.textContent=laterWords+(ok?' Once the shop approves, '+v.title+' is kept for you for '+D.holdDays+' '+(D.holdDays===1?'day':'days')+'.':'');
  var err=form.querySelector('[data-error]');if(err)err.remove();
  if(st.error){var e=d.createElement('p');e.setAttribute('data-error','');e.className=D.err;e.setAttribute('role','alert');e.innerHTML=D.icons.alert+esc(st.error);later.after(e)}
  submit.disabled=st.pending||!ok;
  if(st.pending)submit.setAttribute('aria-busy','true');else submit.removeAttribute('aria-busy');
  if(ok)submit.removeAttribute('aria-describedby');else submit.setAttribute('aria-describedby','exchange-pick-first');
  submit.innerHTML=st.pending?D.icons.spinner+'Sending':'Ask for exchange';
  var first=d.getElementById('exchange-pick-first');
  if(ok&&first)first.remove();
  if(!ok&&!first){var p=d.createElement('p');p.id='exchange-pick-first';p.className='text-[0.8125rem] text-ck-muted';p.textContent='Choose a size first.';submit.after(p)}
  var sold=form.querySelector('[data-sold-out]');if(sold)sold.remove();
  if(st.soldOut){
    var s=d.createElement('div');s.setAttribute('data-sold-out','');s.setAttribute('role','alert');
    s.className='flex flex-col gap-0.5 rounded-ck border border-ck-danger bg-ck-danger-soft px-4 py-3';
    s.innerHTML='<p class="text-[0.9375rem] font-medium text-ck-danger">'+esc(st.soldOut)+' just sold out</p><p class="text-[0.875rem] text-ck-muted">Your request was not sent. Choose another size.</p>'+(D.returnHref?'<a class="'+D.link+' self-start underline!" href="'+esc(D.returnHref)+'">Get my money back instead</a>':'');
    form.querySelector('header').after(s);
  }
}
function busy(on){
  st.pending=on;
  [].forEach.call(form.querySelectorAll('input[name="item"],input[name="outcome"],input[name="pickup"],input[name="address"]'),function(r){r.disabled=on});
  var c=addrSec.querySelector('button');if(c)c.disabled=on;
  drawSwap();drawBits();
}
// The server drew the buttons; the script's own carry the clicks.
drawSwap();
form.addEventListener('submit',function(e){
  e.preventDefault();
  var l=line(),v=wanted();if(st.pending||!l||!canSwap(v))return;
  st.error=null;st.soldOut=null;busy(true);
  fetch(D.requestAction,{method:'POST',credentials:'same-origin',headers:{accept:'application/json','content-type':'application/json'},
    body:JSON.stringify({orderNumber:D.number,orderLineId:l.id,quantity:st.qty,variantId:v.variantId,wantedPickup:st.pickup,addressId:st.addr})})
    .then(function(r){return r.json().catch(function(){return null})}).catch(function(){return null})
    .then(function(r){
      if(r&&r.ok&&r.to){location.href=r.to;return}
      if(r&&r.soldOut){st.soldOut=r.soldOut;st.gone.push(v.variantId);st.picked=cur(l);window.scrollTo({top:0})}
      else st.error=r&&r.error?r.error:GENERIC;
      busy(false);
    });
});
})();
