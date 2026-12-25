(()=>{
const root=document.querySelector('[data-rv]');if(!root)return;
const C={"ratingNames":["","Poor","Fair","Okay","Good","Excellent"],"hint":"Tap a star","sending":"Sending...","send":"Send review","thanks":"Thanks!","live":"Your review is live on this page.","held":"Your review will show here once the store has had a look.","uploading":"Adding photo...","remove":"Remove photo","errors":{"rating":"Please pick a star rating.","body":"Please write a few words about the product.","name":"Please add your name.","email":"Please check your email address.","not_allowed":"Only customers who bought this product can review it.","limit":"You have sent a lot of reviews today. Please try again tomorrow.","already":"You have already reviewed this product. Thank you!","product":"This product cannot be reviewed right now.","busy":"Too many tries. Please wait a few minutes and try again.","photo":"That photo could not be added. Use a JPG, PNG or WebP picture.","generic":"Something went wrong. Please try again."}};
const PAGE=6,MAX=5,LONG=2000;
const FILTERS={all:()=>true,photos:a=>a.hasAttribute('data-rv-photos'),five:a=>a.dataset.rvRating==='5',four:a=>a.dataset.rvRating==='4',low:a=>Number(a.dataset.rvRating)<=3};
const cards=[...root.querySelectorAll('.wc-rv-card')];
const more=root.querySelector('[data-rv-more]'),none=root.querySelector('[data-rv-nomatch]');
let chip='all',shown=PAGE;
const draw=()=>{const list=cards.filter(FILTERS[chip]);cards.forEach(c=>{c.hidden=true});list.slice(0,shown).forEach(c=>{c.hidden=false});if(none)none.hidden=list.length>0;if(more)more.hidden=list.length<=shown};
root.querySelectorAll('[data-rv-chip]').forEach(b=>b.addEventListener('click',()=>{chip=b.dataset.rvChip;shown=PAGE;root.querySelectorAll('[data-rv-chip]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));draw()}));
if(more)more.addEventListener('click',()=>{shown+=PAGE;draw()});
root.querySelectorAll('[data-rv-help]').forEach(b=>b.addEventListener('click',async()=>{
if(b.disabled)return;const out=b.querySelector('[data-rv-count]'),fail=b.parentElement.querySelector('[data-rv-failed]');
const n=Number(out.textContent)||0;const set=(v,on)=>{b.disabled=on;b.setAttribute('aria-pressed',String(on));out.textContent=(on?C.thanks+' ':'')+v};
set(n+1,true);if(fail)fail.hidden=true;
try{const r=await fetch('/reviews/helpful',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:b.dataset.rvHelp})});const d=await r.json().catch(()=>null);
if(r.ok&&d&&d.ok&&typeof d.count==='number')set(d.count,true);else throw 0}catch{set(n,false);if(fail)fail.hidden=false}}));
const dialog=root.querySelector('[data-rv-dialog]');if(!dialog)return;
const form=dialog.querySelector('[data-rv-form]'),thanks=dialog.querySelector('[data-rv-thanks]');
const err=form.querySelector('[data-rv-error]'),sendBtn=form.querySelector('[data-rv-send]');
const stars=[...form.querySelectorAll('.wc-rv-star')],text=form.querySelector('[data-rv-rating-text]');
const file=form.querySelector('[data-rv-file]'),tiles=form.querySelector('[data-rv-tiles]'),add=form.querySelector('[data-rv-add]');
const CLOSE=dialog.querySelector('[data-rv-close] svg').outerHTML;
let rating=0,photos=[],uploading=0,done=null;
const showErr=m=>{err.textContent=m||'';err.hidden=!m};
const paint=()=>{stars.forEach((s,i)=>s.toggleAttribute('data-on',i<rating));text.textContent=rating>0?rating+' out of 5 · '+(C.ratingNames[rating]||''):C.hint};
stars.forEach((s,i)=>s.querySelector('input').addEventListener('change',()=>{rating=i+1;paint()}));
const drawTiles=()=>{tiles.innerHTML='';photos.forEach(p=>{const t=document.createElement('span');t.className='wc-rv-tile';const img=document.createElement('img');img.src=p.url;img.alt='';const x=document.createElement('button');x.type='button';x.setAttribute('aria-label',C.remove);x.innerHTML=CLOSE;x.addEventListener('click',()=>{photos=photos.filter(q=>q!==p);drawTiles()});t.append(img,x);tiles.append(t)});
for(let i=0;i<uploading;i++){const t=document.createElement('span');t.className='wc-rv-tile';t.textContent=C.uploading;tiles.append(t)}add.hidden=photos.length+uploading>=MAX};
const shrink=async f=>{try{const b=await createImageBitmap(f);const s=Math.min(1,LONG/Math.max(b.width,b.height));const c=document.createElement('canvas');c.width=Math.round(b.width*s);c.height=Math.round(b.height*s);c.getContext('2d').drawImage(b,0,0,c.width,c.height);b.close();const o=await new Promise(r=>c.toBlob(r,'image/jpeg',0.85));return o||f}catch{return f}};
const upload=async f=>{const body=new FormData();body.set('photo',await shrink(f),f.name.replace(/\.[^.]+$/,'')||'photo');const r=await fetch('/reviews/photo',{method:'POST',body});const d=await r.json().catch(()=>null);return r.ok&&d&&d.ok?{token:d.token,url:d.url}:null};
add.addEventListener('click',()=>file.click());
file.addEventListener('change',async()=>{const files=[...(file.files||[])].slice(0,MAX-photos.length);file.value='';if(!files.length)return;uploading=files.length;drawTiles();const added=[];
for(const f of files){const p=await upload(f).catch(()=>null);if(p)added.push(p);else showErr(C.errors.photo);uploading--;drawTiles()}photos=[...photos,...added].slice(0,MAX);drawTiles()});
const reset=()=>{form.reset();rating=0;photos=[];uploading=0;done=null;paint();drawTiles();showErr('');form.hidden=false;thanks.hidden=true};
const open=()=>{reset();dialog.showModal()};
root.querySelector('[data-rv-write]')?.addEventListener('click',open);
dialog.querySelector('[data-rv-close]').addEventListener('click',()=>dialog.close());
dialog.querySelector('[data-rv-done]').addEventListener('click',()=>done==='published'?location.reload():dialog.close());
form.addEventListener('submit',async e=>{e.preventDefault();if(rating===0){showErr(C.errors.rating);return}
const body=new FormData(form);body.set('product_id',root.dataset.rvProduct);body.set('rating',String(rating));photos.forEach(p=>body.append('photos',p.token));
sendBtn.disabled=true;sendBtn.textContent=C.sending;showErr('');
try{const r=await fetch('/reviews/submit',{method:'POST',body});const d=await r.json().catch(()=>null);
if(r.ok&&d&&d.ok){done=d.status;form.hidden=true;thanks.hidden=false;thanks.querySelector('[data-rv-thanks-text]').textContent=done==='published'?C.live:C.held}
else showErr((d&&d.ok===false&&d.error&&C.errors[d.error])||C.errors.generic)}catch{showErr(C.errors.generic)}
finally{sendBtn.disabled=false;sendBtn.textContent=C.send}});
const q=new URLSearchParams(location.search);
if(root.dataset.rvWrite==='open'&&(q.has('write_review')||q.get('write')==='1'))open();
})()