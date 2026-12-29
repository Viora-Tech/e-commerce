//! The body of the header blocks' page script (header.rs `script` wraps it in
//! `(function(){var D=<client data>; ... })();`). Plain JS bound to React's server markup: what
//! the client components (BlocksHeaderState, BlocksSearchPanel, BlocksMenuDrawer,
//! BlocksMobileMenu, BlocksMenuBar, KitDropdown, KitMarketPicker, KitThemeRow, BlocksMenuFold) do.

pub const SCRIPT_BODY: &str = r##"
var doc=document,root=doc.documentElement;
function all(sel,el){return Array.prototype.slice.call((el||doc).querySelectorAll(sel));}
function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#x27;'}[c];});}
function safe(h){h=String(h||'').trim();if(/[\u0000-\u001f\u007f]/.test(h))return null;if(/^\/(?![\/\\])/.test(h)||/^#[\w-]*$/.test(h)||/^(https?:\/\/|mailto:|tel:)/i.test(h))return h;return null;}
function market(p){var M=D.market,dg=M.digits,sc=Math.pow(10,dg),minor;if(M.currency==='INR'&&M.rate===1&&M.adjustmentBp===0)minor=p;else if(p===0)minor=0;else{var mj=(Math.abs(p)/100)*M.rate*(1+M.adjustmentBp/10000),u=M.rounding==='whole'?Math.round(mj)*sc:M.rounding==='x99'?(dg===0?Math.ceil(mj):(Math.floor(mj+1e-9)+1)*sc-sc/100):Math.round(mj*sc);minor=(p<0?-1:1)*Math.max(0,u);}var v=minor/sc,d=Number.isInteger(v)?0:dg;return new Intl.NumberFormat(M.locale,{style:'currency',currency:M.currency,minimumFractionDigits:d,maximumFractionDigits:d}).format(v);}
function money(p){if(D.market)return market(p);var f=D.moneyFormat,m=p/100;if(f&&f.length<=60&&/{{\s*amount\w*\s*}}/.test(f)){var parts=function(d,t,pt){var x=Math.abs(m).toFixed(d).split('.');return(m<0?'-':'')+x[0].replace(/\B(?=(\d{3})+(?!\d))/g,t)+(x[1]?pt+x[1]:'');};return f.replace(/{{\s*(\w+)\s*}}/g,function(_,n){return n==='amount_no_decimals'?parts(0,',','.'):n==='amount_with_comma_separator'?parts(2,'.',','):n==='amount_no_decimals_with_comma_separator'?parts(0,'.',','):n==='amount_with_apostrophe_separator'?parts(2,"'",'.'):n==='amount_no_decimals_with_space_separator'?parts(0,' ','.'):n==='amount_with_space_separator'?parts(2,' ',','):parts(2,',','.');});}var d=Number.isInteger(m)?0:2;return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:d,maximumFractionDigits:d}).format(m);}
function outside(dialog,e){if(e.target!==dialog)return false;var b=dialog.getBoundingClientRect();return e.clientX<b.left||e.clientX>b.right||e.clientY<b.top||e.clientY>b.bottom;}
var PRICE='flex min-h-6 flex-wrap items-center gap-2 text-[0.8125rem] font-bold',WAS='text-xs font-normal text-(--muted-foreground) line-through',OFF='rounded-full bg-[color-mix(in_srgb,var(--primary)_14%,transparent)] px-2 py-0.5 text-[0.6875rem] font-bold text-(--primary)';
function price(p,w){if(p==null)return '';var off=w!=null&&w>p?Math.round((w-p)/w*100):0;return '<span class="'+PRICE+'">'+esc(money(p))+(w!=null&&off>0?'<s class="'+WAS+'">'+esc(money(w))+'</s><span class="'+OFF+'">-'+off+'%</span>':'')+'</span>';}
var SP={heading:'m-0! mb-4! font-(family-name:--font-heading) text-sm leading-normal font-medium text-(--foreground) uppercase in-data-float:font-semibold in-data-float:normal-case',pills:'m-0 flex list-none flex-wrap gap-2 p-0',pill:'inline-block rounded-full bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] px-4 py-2 text-sm text-(--foreground)! no-underline transition-colors hover:bg-(--foreground) hover:text-(--background)!',rows:'m-0 flex list-none flex-col gap-4 p-0',row:'flex items-center gap-3 text-(--foreground)! no-underline hover:[&_[data-title]]:underline',thumb:'size-12 shrink-0 overflow-hidden rounded-[0.25rem] bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] [&>img]:size-full [&>img]:object-cover',vendor:'text-[0.6875rem] font-semibold tracking-[0.04em] text-(--muted-foreground) uppercase',columns:'grid gap-8 md:grid-cols-2 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.2fr)_minmax(0,1fr)] lg:items-start',words:'flex flex-col gap-16 max-md:gap-8'};
function miniRow(p){return '<li><a href="/products/'+encodeURIComponent(p.handle)+'" class="'+SP.row+'"><span class="'+SP.thumb+'">'+(p.image?'<img src="'+esc(p.image.url)+'" alt="'+esc(p.image.alt||'')+'" loading="lazy"/>':'')+'</span><span class="flex min-w-0 flex-col">'+(p.vendor?'<span class="'+SP.vendor+'">'+esc(p.vendor)+'</span>':'')+'<span data-title="" class="truncate text-sm font-medium">'+esc(p.title)+'</span>'+price(p.pricePaise,p.mrpPaise)+'</span></a></li>';}
var asked={};
function preview(handle,limit,cols){var key=limit+'|'+(cols||0)+'|'+handle;if(asked[key])return asked[key];var q=new URLSearchParams({handle:handle,limit:String(limit)});if(cols)q.set('collections',String(cols));var r=fetch('/api/collection-preview?'+q).then(function(res){return res.ok?res.json():null;}).catch(function(){delete asked[key];return null;});asked[key]=r;return r;}

// BlocksHeaderState: data-scrolled once the page moves, --header-sticky-height for other sticky pieces.
all('header[data-slot="blocks-header"]').forEach(function(h){
  var last=h.lastElementChild;if(!last||last.tagName!=='SPAN'||last.getAttribute('aria-hidden')!=='true')return;
  function mark(){h.toggleAttribute('data-scrolled',window.scrollY>4);}
  function measure(){var cs=getComputedStyle(h);var inset=cs.position==='sticky'?(parseFloat(cs.top)||0):0;root.style.setProperty('--header-sticky-height',Math.round(h.offsetHeight+inset)+'px');}
  if(window.ResizeObserver)new ResizeObserver(measure).observe(h);else measure();
  mark();window.addEventListener('scroll',mark,{passive:true});
});

// BlocksSearchPanel.
all('dialog[aria-label="Search"]').forEach(function(dialog){
  var box=dialog.parentElement,open=box.querySelector(':scope>button[aria-haspopup="dialog"]');if(!open)return;
  var input=dialog.querySelector('input[name="q"]'),body=dialog.querySelector('form+div'),close=dialog.querySelector('button[aria-label="Close search"]');
  var data=D[box.getAttribute('data-block-id')]||{popular:[],brands:[],collection:''},opened=false,timer=0,ctrl=null,ideas='';
  function showIdeas(){
    if(!ideas){
      var groups=[{t:'Popular searches',l:(data.popular||[]).map(function(q){return{label:q,href:'/search?q='+encodeURIComponent(q)};})},{t:'Shop by brand',l:(data.brands||[]).slice(0,10)}].filter(function(g){return g.l.length;});
      ideas='<div class="'+SP.columns+'"><div class="'+SP.words+'">'+groups.map(function(g){return '<div><p class="'+SP.heading+'">'+esc(g.t)+'</p><ul class="'+SP.pills+'">'+g.l.map(function(l){return '<li><a href="'+esc(safe(l.href)||'#')+'" class="'+SP.pill+'">'+esc(l.label)+'</a></li>';}).join('')+'</ul></div>';}).join('')+'</div></div>';
      preview(data.collection||'all',6,4).then(function(found){if(!found)return;var extra='';
        if(found.products&&found.products.length)extra+='<div><p class="'+SP.heading+'">Most searched products</p><ul class="'+SP.rows+'">'+found.products.map(miniRow).join('')+'</ul></div>';
        if(found.collections&&found.collections.length)extra+='<div><p class="'+SP.heading+'">Explore our collections</p><ul class="'+SP.rows+'">'+found.collections.map(function(c){return '<li><a href="/collections/'+encodeURIComponent(c.handle)+'" class="'+SP.row+'"><span class="'+SP.thumb+'">'+(c.imageUrl?'<img src="'+esc(c.imageUrl)+'" alt="" loading="lazy"/>':'')+'</span><span data-title="" class="text-sm font-medium">'+esc(c.title)+'</span></a></li>';}).join('')+'</ul></div>';
        ideas=ideas.replace(/<\/div>$/,extra+'</div>');if(input.value.trim().length<2)body.innerHTML=ideas;});
    }
    body.innerHTML=ideas;
  }
  open.addEventListener('click',function(){opened=true;dialog.showModal();if(input.value.trim().length<2)showIdeas();});
  close.addEventListener('click',function(){dialog.close();});
  dialog.addEventListener('click',function(e){if(outside(dialog,e))dialog.close();});
  input.addEventListener('input',function(){
    var term=input.value.trim();clearTimeout(timer);if(ctrl)ctrl.abort();
    if(term.length<2){if(opened)showIdeas();return;}
    ctrl=new AbortController();var c=ctrl;
    timer=setTimeout(function(){fetch('/api/search/suggest?q='+encodeURIComponent(term),{signal:c.signal}).then(function(r){return r.ok?r.json():[];}).then(function(ps){
      body.innerHTML='<div aria-live="polite"><p class="'+SP.heading+'">'+esc(ps.length?'Products':'No products found for "'+term+'"')+'</p><ul class="'+SP.rows+'">'+ps.map(miniRow).join('')+'</ul>'+(ps.length?'<a href="/search?q='+encodeURIComponent(term)+'" class="mt-6! inline-block text-sm font-medium text-(--foreground)! underline">'+esc('See every result for "'+term+'"')+'</a>':'')+'</div>';
    }).catch(function(){});},200);
  });
});

// BlocksMenuDrawer (rows).
all('dialog[data-bk-drawer]').forEach(function(dialog){
  var open=dialog.previousElementSibling;if(!open)return;
  var close=dialog.querySelector('button[aria-label="Close menu"]');
  open.addEventListener('click',function(){dialog.showModal();open.setAttribute('aria-expanded','true');});
  if(close)close.addEventListener('click',function(){dialog.close();});
  dialog.addEventListener('close',function(){open.setAttribute('aria-expanded','false');});
  dialog.addEventListener('click',function(e){if(outside(dialog,e))dialog.close();});
});

// BlocksMobileMenu (simple): the overlay is drawn on open from the menu's links.
var ICON_BUTTON='inline-flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full border-0! bg-transparent! text-(--foreground)! hover:bg-(--muted)! outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)';
var CLOSE_SVG='<svg class="icon icon--close" width="18" height="18" viewBox="0 0 13 13" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false"><path d="M12.5 0.5L0.5 12.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/><path d="M0.5 0.5L12.5 12.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
var seq=0;
all('div.md\\:hidden[data-block-id]>button[aria-label="Open menu"]').forEach(function(btn){
  var box=btn.parentElement,menu=D[box.getAttribute('data-block-id')];if(!menu||box.querySelector('dialog'))return;
  var overlay=null,tid='bk-menu-title-'+(++seq);
  function onKey(e){if(e.key==='Escape')shut();}
  function shut(){if(overlay){overlay.remove();overlay=null;}btn.setAttribute('aria-expanded','false');doc.removeEventListener('keydown',onKey);}
  btn.addEventListener('click',function(){
    if(overlay)return;btn.setAttribute('aria-expanded','true');
    var link='block rounded-(--radius) px-2 py-2.5 text-base text-(--foreground)! no-underline hover:bg-(--muted) outline-none focus-visible:ring-2 focus-visible:ring-(--ring) focus-visible:ring-offset-2 focus-visible:ring-offset-(--background)';
    box.insertAdjacentHTML('beforeend','<div class="fixed inset-0 z-50 flex" role="dialog" aria-modal="true" aria-labelledby="'+tid+'"><button type="button" aria-label="Close menu" class="absolute inset-0 cursor-default border-0! bg-black/40!"></button><nav class="relative flex h-full w-[85%] max-w-[20rem] flex-col gap-6 overflow-y-auto bg-(--background) p-5 text-(--foreground) shadow-xl"><div class="flex items-center justify-between"><p id="'+tid+'" class="m-0 font-(family-name:--font-heading) font-semibold text-(--foreground) text-base">'+esc(menu.title||'Menu')+'</p><button type="button" aria-label="Close menu" class="'+ICON_BUTTON+'">'+CLOSE_SVG+'</button></div><ul class="m-0 flex list-none flex-col gap-1 p-0">'+menu.links.map(function(l){return '<li><a href="'+esc(safe(l.href)||'#')+'" class="'+link+'">'+esc(l.label)+'</a></li>';}).join('')+'</ul></nav></div>');
    overlay=box.lastElementChild;
    all('button[aria-label="Close menu"],a',overlay).forEach(function(el){el.addEventListener('click',shut);});
    doc.addEventListener('keydown',onKey);
  });
});

// BlocksMenuBar: panels on hover (with intent delays), click and keys; the moving line; product preview.
all('nav').forEach(function(nav){
  if(!nav.querySelector(':scope>ul>li[aria-hidden="true"]>span')||!nav.querySelector('[data-menu-link]'))return;
  var line=nav.querySelector(':scope>ul>li[aria-hidden="true"]>span'),list=line.parentElement;
  var openIndex=null,timer=0,pv=D[nav.getAttribute('data-block-id')]||{};
  function moveTo(item){var link=item&&item.querySelector('[data-menu-link]');if(!link)return;var lb=list.getBoundingClientRect(),ib=link.getBoundingClientRect();line.style.width=ib.width+'px';line.style.transform='translateX('+(ib.left-lb.left)+'px)';if(!line.classList.contains('is-on')){line.classList.add('is-snap');void line.offsetWidth;line.classList.remove('is-snap');}line.classList.add('is-on');}
  function hide(){line.classList.remove('is-on');}
  function warm(i){var zone=nav.querySelector('[data-panel="'+i+'"] [aria-hidden="true"].basis-3\\/5');if(!zone||zone.dataset.warm)return;zone.dataset.warm='1';var panel=zone.parentElement;showPreview(panel,zone,pv.preview);
    all('li',panel.querySelector('ul')).forEach(function(li){var h=(li.querySelector('a')||{}).getAttribute&&li.querySelector('a').getAttribute('href')||'';var m=/\/collections\/([^/?#]+)/.exec(h);if(!m)return;var on=function(){showPreview(panel,panel.lastElementChild,decodeURIComponent(m[1]));};li.addEventListener('pointerenter',on);li.addEventListener('focusin',on);});}
  function showPreview(panel,zone,handle){if(!handle)return;preview(handle,3).then(function(own){return own&&own.products&&own.products.length?own:preview(pv.preview,3);}).then(function(found){if(!found||!found.products||!found.products.length)return;
    var media='grid aspect-square place-items-center overflow-hidden rounded-(--radius) bg-(--color-card-media,var(--muted)) p-[8%] [&>img]:size-full [&>img]:object-contain [&>img]:mix-blend-multiply motion-safe:[&>img]:transition-transform motion-safe:[&>img]:duration-500 group-hover/tile:[&>img]:scale-[1.04] in-data-float:in-data-[theme=dark]:[&>img]:mix-blend-normal';
    var html='<div class="flex min-w-0 shrink basis-3/5 flex-col gap-4" data-warm="1"><a href="/collections/'+encodeURIComponent(found.handle)+'" class="group/link inline-flex items-center gap-2 self-end text-[0.8125rem] font-medium text-(--muted-foreground)! no-underline hover:text-(--foreground)! motion-safe:[&>svg]:transition-transform motion-safe:hover:[&>svg]:rotate-90">'+esc('View all '+found.title)+'</a><ul class="m-0 grid list-none grid-cols-3 gap-6 p-0 in-data-float:gap-3">'+found.products.map(function(p){return '<li class="min-w-0"><a href="/products/'+encodeURIComponent(p.handle)+'" class="group/tile flex min-w-0 flex-col gap-2 text-(--foreground)! no-underline"><span class="'+media+'">'+(p.image?'<img src="'+esc(p.image.url)+'" alt="'+esc(p.image.alt||'')+'" loading="lazy"/>':'')+'</span><span class="truncate text-sm font-medium">'+esc(p.title)+'</span>'+price(p.pricePaise,p.mrpPaise)+'</a></li>';}).join('')+'</ul></div>';
    var cur=panel.lastElementChild;if(cur&&cur.classList.contains('basis-3/5'))cur.outerHTML=html;});}
  function setOpen(i){openIndex=i;all('[data-trigger]',nav).forEach(function(b){var on=String(i)===b.getAttribute('data-trigger');b.setAttribute('aria-expanded',on?'true':'false');var sp=b.querySelector('span');if(sp)sp.classList.toggle('rotate-180',on);});all('[data-panel]',nav).forEach(function(p){p.toggleAttribute('data-open',String(i)===p.getAttribute('data-panel'));});
    if(i!==null)moveTo(nav.querySelector('[data-item="'+i+'"]'));else if(!nav.matches(':hover'))hide();}
  function schedule(next,delay){clearTimeout(timer);timer=setTimeout(function(){setOpen(next);},delay);}
  function links(i){return all('[data-panel="'+i+'"] a',nav);}
  all(':scope>ul>li[data-item]',nav).forEach(function(li){
    var i=li.querySelector('[data-trigger]')?Number(li.getAttribute('data-item')):null;
    li.addEventListener('pointerenter',function(e){if(e.pointerType!=='mouse')return;moveTo(li);if(i!==null)warm(i);schedule(i,i!==null&&openIndex===null?120:0);});
    li.addEventListener('focusin',function(){moveTo(li);if(i!==null)warm(i);});
    var b=li.querySelector('[data-trigger]');if(!b)return;
    b.addEventListener('click',function(){clearTimeout(timer);warm(i);setOpen(openIndex===i?null:i);});
    b.addEventListener('keydown',function(e){if(e.key==='Escape'){setOpen(null);return;}if(e.key!=='ArrowDown')return;e.preventDefault();setOpen(i);var l=links(i)[0];if(l)l.focus();});
  });
  nav.addEventListener('pointerleave',function(e){if(e.pointerType!=='mouse')return;if(openIndex===null)hide();schedule(null,220);});
  nav.addEventListener('focusout',function(e){if(!nav.contains(e.relatedTarget))setOpen(null);});
  nav.addEventListener('keydown',function(e){var panel=e.target.closest&&e.target.closest('[data-panel]');if(!panel)return;var i=Number(panel.getAttribute('data-panel')),items=links(i),at=items.indexOf(doc.activeElement);var trig=function(){var t=nav.querySelector('[data-trigger="'+i+'"]');if(t)t.focus();};
    if(e.key==='Escape'){e.preventDefault();setOpen(null);trig();}else if(e.key==='ArrowDown'){e.preventDefault();var n=items[(at+1)%items.length];if(n)n.focus();}else if(e.key==='ArrowUp'){e.preventDefault();if(at<=0)trig();else items[at-1].focus();}});
});

// KitDropdown and KitMarketPicker: close on a click outside, Escape, focus leaving; the menu also after a choice.
function closes(box){
  box.addEventListener('keydown',function(e){if(e.key!=='Escape'||!box.open)return;box.open=false;var s=box.querySelector('summary');if(s)s.focus();});
  box.addEventListener('focusout',function(e){if(e.relatedTarget&&!box.contains(e.relatedTarget))box.open=false;});
}
var drops=all('details.group\\/drop');
drops.forEach(function(box){closes(box);var panel=box.querySelector(':scope>div');if(panel)panel.addEventListener('click',function(e){if(!e.target.closest('a, button'))return;setTimeout(function(){box.open=false;},350);});});
if(drops.length)doc.addEventListener('pointerdown',function(e){drops.forEach(function(box){if(box.open&&e.target instanceof Node&&!box.contains(e.target))box.open=false;});});
all('details.group\\/picker').forEach(closes);

// KitThemeRow: say the mode the click gives (an imported theme's own script may answer first).
function shown(){var own=root.getAttribute('data-theme');if(own==='dark'||own==='light')return own;return window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light';}
function apply(mode){if(mode==='system')root.removeAttribute('data-theme');else root.setAttribute('data-theme',mode);doc.cookie='theme='+mode+'; path=/; max-age=31536000; samesite=lax';}
all('button[data-theme-toggle]').forEach(function(b){var before='light';b.addEventListener('click',function(){before=shown();},true);b.addEventListener('click',function(){var now=shown();apply(now!==before?now:before==='dark'?'light':'dark');});});

// BlocksMenuFold: the footer column's heading opens its links on a phone.
all('nav>button[aria-controls].md\\:hidden').forEach(function(b){
  var listEl=doc.getElementById(b.getAttribute('aria-controls'));if(!listEl)return;var bright=b.classList.contains('min-h-11'),chev=b.querySelector('span');
  b.addEventListener('click',function(){var open=b.getAttribute('aria-expanded')!=='true';b.setAttribute('aria-expanded',open?'true':'false');listEl.className=open?(bright?'max-md:pt-3':''):'max-md:hidden';if(chev)chev.classList.toggle('rotate-180',open);});
});
"##;
