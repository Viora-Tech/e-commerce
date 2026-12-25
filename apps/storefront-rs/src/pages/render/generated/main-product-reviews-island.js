(()=>{
const C={"ratingNames":["","Poor","Fair","Okay","Good","Excellent"],"hint":"Tap a star","sending":"Sending...","send":"Send review","thanks":"Thanks!","live":"Your review is live on this page.","held":"Your review will show here once the store has had a look.","uploading":"Adding photo...","remove":"Remove photo","errors":{"rating":"Please pick a star rating.","body":"Please write a few words about the product.","name":"Please add your name.","email":"Please check your email address.","not_allowed":"Only customers who bought this product can review it.","limit":"You have sent a lot of reviews today. Please try again tomorrow.","already":"You have already reviewed this product. Thank you!","product":"This product cannot be reviewed right now.","busy":"Too many tries. Please wait a few minutes and try again.","photo":"That photo could not be added. Use a JPG, PNG or WebP picture.","generic":"Something went wrong. Please try again."}};
const PAGE=6,MAX=5,LONG=2000;
const FILTERS={all:()=>true,photos:a=>a.hasAttribute('data-rv-photos'),five:a=>a.dataset.rvRating==='5',four:a=>a.dataset.rvRating==='4',low:a=>Number(a.dataset.rvRating)<=3};
const states=new WeakMap();
const st=root=>{let s=states.get(root);if(!s){s={chip:'all',shown:PAGE,rating:0,photos:[],uploading:0,done:null};states.set(root,s)}return s};
const $=(root,q)=>root.querySelector(q);
const home=new WeakMap();
const D=root=>st(root).d||$(root,'[data-rv-dialog]');
const rootOf=t=>{const r=t.closest('[data-rv]');if(r)return r;const d=t.closest('[data-rv-dialog]');return d?home.get(d)||null:null};
const draw=root=>{const s=st(root),cards=[...root.querySelectorAll('.wc-rv-card')],list=cards.filter(FILTERS[s.chip]||FILTERS.all);cards.forEach(c=>{c.hidden=true});list.slice(0,s.shown).forEach(c=>{c.hidden=false});const none=$(root,'[data-rv-nomatch]'),more=$(root,'[data-rv-more]');if(none)none.hidden=list.length>0;if(more)more.hidden=list.length<=s.shown};
const showErr=(root,m)=>{const e=$(D(root),'[data-rv-error]');e.textContent=m||'';e.hidden=!m};
const paint=root=>{const s=st(root),d=D(root);d.querySelectorAll('.wc-rv-star').forEach((x,i)=>x.toggleAttribute('data-on',i<s.rating));$(d,'[data-rv-rating-text]').textContent=s.rating>0?s.rating+' out of 5 · '+(C.ratingNames[s.rating]||''):C.hint};
const tiles=root=>{const s=st(root),d=D(root),box=$(d,'[data-rv-tiles]'),close=$(d,'[data-rv-close] svg').outerHTML;box.innerHTML='';
s.photos.forEach(p=>{const t=document.createElement('span');t.className='wc-rv-tile';const img=document.createElement('img');img.src=p.url;img.alt='';const x=document.createElement('button');x.type='button';x.setAttribute('aria-label',C.remove);x.dataset.rvRemove=p.token;x.innerHTML=close;t.append(img,x);box.append(t)});
for(let i=0;i<s.uploading;i++){const t=document.createElement('span');t.className='wc-rv-tile';t.textContent=C.uploading;box.append(t)}$(d,'[data-rv-add]').hidden=s.photos.length+s.uploading>=MAX};
const open=root=>{const s=st(root),d=D(root);if(!d)return;const f=$(d,'[data-rv-form]');
// Out of the theme's tab panel (hidden while its tab is shut) into the page, where it shows.
if(!s.d){const w=document.createElement('div');w.className='wc-rv wc-rv-portal';document.body.append(w);w.append(d);s.d=d;home.set(d,root)}f.reset();Object.assign(s,{rating:0,photos:[],uploading:0,done:null});paint(root);tiles(root);showErr(root,'');f.hidden=false;$(d,'[data-rv-thanks]').hidden=true;d.showModal()};
const shrink=async f=>{try{const b=await createImageBitmap(f);const k=Math.min(1,LONG/Math.max(b.width,b.height));const c=document.createElement('canvas');c.width=Math.round(b.width*k);c.height=Math.round(b.height*k);c.getContext('2d').drawImage(b,0,0,c.width,c.height);b.close();const o=await new Promise(r=>c.toBlob(r,'image/jpeg',0.85));return o||f}catch{return f}};
const upload=async f=>{const body=new FormData();body.set('photo',await shrink(f),f.name.replace(/\.[^.]+$/,'')||'photo');const r=await fetch('/reviews/photo',{method:'POST',body});const d=await r.json().catch(()=>null);return r.ok&&d&&d.ok?{token:d.token,url:d.url}:null};
const vote=async(root,b)=>{if(b.disabled)return;const out=$(b,'[data-rv-count]'),fail=b.parentElement.querySelector('[data-rv-failed]');const n=Number(out.textContent.replace(C.thanks,''))||0;
const set=(v,on)=>{b.disabled=on;b.setAttribute('aria-pressed',String(on));out.textContent=(on?C.thanks+' ':'')+v};set(n+1,true);if(fail)fail.hidden=true;
try{const r=await fetch('/reviews/helpful',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:b.dataset.rvHelp})});const d=await r.json().catch(()=>null);if(r.ok&&d&&d.ok&&typeof d.count==='number')set(d.count,true);else throw 0}catch{set(n,false);if(fail)fail.hidden=false}};
document.addEventListener('click',e=>{const t=e.target instanceof Element?e.target:null,root=t&&rootOf(t);if(!root)return;const s=st(root);
const chip=t.closest('[data-rv-chip]');if(chip){s.chip=chip.dataset.rvChip;s.shown=PAGE;root.querySelectorAll('[data-rv-chip]').forEach(x=>x.setAttribute('aria-pressed',String(x===chip)));draw(root);return}
if(t.closest('[data-rv-more]')){s.shown+=PAGE;draw(root);return}
const help=t.closest('[data-rv-help]');if(help){vote(root,help);return}
if(t.closest('[data-rv-compose]')){open(root);return}
if(t.closest('[data-rv-close]')){D(root).close();return}
if(t.closest('[data-rv-done]')){if(s.done==='published')location.reload();else D(root).close();return}
if(t.closest('[data-rv-add]')){$(D(root),'[data-rv-file]').click();return}
const rm=t.closest('[data-rv-remove]');if(rm){s.photos=s.photos.filter(p=>p.token!==rm.dataset.rvRemove);tiles(root)}});
document.addEventListener('change',async e=>{const t=e.target instanceof Element?e.target:null,root=t&&rootOf(t);if(!root)return;const s=st(root);
if(t.matches('.wc-rv-star input')){s.rating=Number(t.value);paint(root);return}
if(!t.matches('[data-rv-file]'))return;const files=[...(t.files||[])].slice(0,MAX-s.photos.length);t.value='';if(!files.length)return;s.uploading=files.length;tiles(root);const added=[];
for(const f of files){const p=await upload(f).catch(()=>null);if(p)added.push(p);else showErr(root,C.errors.photo);s.uploading--;tiles(root)}s.photos=[...s.photos,...added].slice(0,MAX);tiles(root)});
document.addEventListener('submit',async e=>{const f=e.target instanceof Element?e.target.closest('[data-rv-form]'):null,root=f&&rootOf(f);if(!root)return;e.preventDefault();const s=st(root);
if(s.rating===0){showErr(root,C.errors.rating);return}
const body=new FormData(f);body.set('product_id',root.dataset.rvProduct);body.set('rating',String(s.rating));s.photos.forEach(p=>body.append('photos',p.token));
const btn=$(f,'[data-rv-send]');btn.disabled=true;btn.textContent=C.sending;showErr(root,'');
try{const r=await fetch('/reviews/submit',{method:'POST',body});const d=await r.json().catch(()=>null);
if(r.ok&&d&&d.ok){s.done=d.status;f.hidden=true;const th=$(D(root),'[data-rv-thanks]');th.hidden=false;$(th,'[data-rv-thanks-text]').textContent=s.done==='published'?C.live:C.held}
else showErr(root,(d&&d.ok===false&&d.error&&C.errors[d.error])||C.errors.generic)}catch{showErr(root,C.errors.generic)}
finally{btn.disabled=false;btn.textContent=C.send}});
const q=new URLSearchParams(location.search),first=document.querySelector('[data-rv]');
if(first&&first.dataset.rvWrite==='open'&&(q.has('write_review')||q.get('write')==='1'))open(first);
})()