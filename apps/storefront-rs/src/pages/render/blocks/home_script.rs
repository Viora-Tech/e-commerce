//! The page script for the home kit blocks (`home.rs`): what their client parts do once the page
//! is live, written for the blocks this page holds.
//!
//! - Carousel (`KitCarouselControls`, `KitFilmControls`): arrows and dots once the track holds more
//!   than one page, autoplay that pauses on hover, focus and when out of sight, one slide at a time
//!   (`inert`, `data-off`) for a film, the Scroll button, the film's pointer drift.
//! - Slide number (`KitSlideNumber`): "01 / 04".
//! - Headline (`KitRollingWord`): the marked word rolls through the others.
//! - Countdown (`KitCountdown`): ticks every second to the deadline or today's cut-off (India time).
//! - Photos (`KitPhotos`): the viewer dialog with its arrows.
use super::html::bk;
use serde_json::{json, Map, Value as Json};

fn walk(items: &[Json], f: &mut Found) {
    for item in items {
        if super::hidden(item) {
            continue;
        }
        let props = item.get("props").and_then(Json::as_object);
        let get = |k: &str| props.and_then(|p| p.get(k));
        let id = get("id").and_then(Json::as_str).unwrap_or("").to_string();
        let text = |k: &str, d: &str| get(k).and_then(Json::as_str).map(str::to_string).unwrap_or_else(|| d.into());
        let yes = |k: &str, d: bool| get(k).map(|v| v.as_bool().unwrap_or(!v.is_null())).unwrap_or(d);
        let number = |k: &str, d: f64| get(k).and_then(Json::as_f64).filter(|n| n.is_finite()).unwrap_or(d);
        match item.get("type").and_then(Json::as_str) {
            Some("KitCarousel") if !id.is_empty() => {
                let controls = match text("controls", "over").as_str() {
                    c @ ("below" | "film") => c.to_string(),
                    _ => "over".to_string(),
                };
                let interval = (number("interval", 6.0) + 0.5).floor().clamp(2.0, 30.0);
                let solo = controls == "film" || (controls == "below" && get("perView") == Some(&json!(1)) && get("perViewPhone") == Some(&json!(1)));
                f.carousels.insert(
                    id,
                    json!([controls, yes("autoplay", false), interval, yes("arrows", true), yes("dots", false), get("corner") == Some(&Json::Bool(true)), text("scrollCue", ""), get("screen") == Some(&Json::Bool(true)), solo]),
                );
            }
            Some("KitHeadline") if !id.is_empty() => {
                let t = text("text", "Find your perfect [match]");
                let mark = t.find('[').and_then(|o| t[o + 1..].find(']').map(|c| t[o + 1..o + 1 + c].trim().to_string())).unwrap_or_default();
                let mut list = vec![mark.clone()];
                list.extend(text("words", "").split('|').map(|w| w.trim().to_string()));
                let list: Vec<String> = list.into_iter().filter(|w| !w.is_empty()).collect();
                if !mark.is_empty() && list.len() > 1 {
                    f.words.insert(id, json!(list));
                }
            }
            Some("KitCountdown") if !id.is_empty() => {
                f.countdowns.insert(
                    id,
                    json!([text("mode", "daily"), text("deadline", ""), number("cutoffHour", 12.0), text("before", "Ships today if you order in the next {time}"), text("after", ""), text("look", "text")]),
                );
            }
            Some("KitSlideNumber") => f.numbers = true,
            Some("KitMarquee") if !id.is_empty() && get("followScroll").is_some_and(|v| v.as_bool().unwrap_or(!v.is_null() && v != &json!("") && v != &json!(0))) => f.follow.push(id),
            Some("KitPhotos") => f.photos = true,
            Some("KitReviewCards" | "KitReviewPhotos" | "KitReviewWrite" | "KitRating") => f.reviews = true,
            Some("KitUnbox") => f.unbox = true,
            Some("KitSection") if get("stars").is_some_and(|v| v.as_bool().unwrap_or(!v.is_null())) => f.stars = true,
            _ => {}
        }
        if let Some(p) = props {
            for v in p.values() {
                if let Some(a) = v.as_array() {
                    if a.iter().any(|c| c.get("type").is_some() && c.get("props").is_some()) {
                        walk(a, f);
                    }
                }
            }
        }
    }
}

#[derive(Default)]
struct Found {
    carousels: Map<String, Json>,
    words: Map<String, Json>,
    countdowns: Map<String, Json>,
    numbers: bool,
    photos: bool,
    follow: Vec<String>,
    stars: bool,
    /// The Reviews app's blocks with client parts (wall, photo browser, score, review pop-up).
    reviews: bool,
    unbox: bool,
}

const ROUND: &str = "flex size-10 cursor-pointer items-center justify-center rounded-full border-(length:--border-width) border-(--border)! bg-(--background)! text-(--foreground)! shadow-sm";
const FILM_CORNER_ARROW: &str = "absolute! top-18 z-[2] flex size-11 cursor-pointer items-center justify-center rounded-(--radius)! border! border-solid! border-white/16! bg-[rgb(16_16_18/0.55)]! p-0! text-white! backdrop-blur-md transition-colors hover:bg-[rgb(16_16_18/0.8)]! md:top-auto md:bottom-7";
const FILM_ARROW: &str = "absolute! top-1/2 z-[2] flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full! border-0! bg-white/90! p-0! text-[#1f1f21]! transition-colors hover:bg-[#1f1f21]! hover:text-white! md:size-11";
const FILM_BARS: &str = "absolute left-1/2 z-[2] flex -translate-x-1/2 gap-2 rounded-full bg-black/25 px-3 py-2";
const FILM_BAR: &str = "relative block h-1 w-7 cursor-pointer overflow-hidden rounded-full! border-0! p-0!";

pub fn script_body(trees: &[&[Json]]) -> String {
    let mut f = Found::default();
    for t in trees {
        walk(t, &mut f);
    }
    let data = |v: Json| v.to_string().replace('<', "\\u003c");
    let mut js = String::new();
    if !f.carousels.is_empty() {
        let classes: Map<String, Json> = super::home::CONTROL_CLASSES.iter().map(|(k, v)| ((*k).to_string(), json!(v))).collect();
        let mut c = classes;
        c.insert("focus".into(), json!(bk::FOCUS));
        c.insert("round".into(), json!(ROUND));
        c.insert("filmCornerArrow".into(), json!(FILM_CORNER_ARROW));
        c.insert("filmArrow".into(), json!(FILM_ARROW));
        c.insert("bars".into(), json!(FILM_BARS));
        c.insert("bar".into(), json!(FILM_BAR));
        c.insert("arrow".into(), json!(crate::pages::render::main_product::html::icon("arrow", 16)));
        c.insert("arrowRight".into(), json!(crate::pages::render::main_product::html::icon("arrow-right", 18)));
        js.push_str(&format!(
            r#"{{const C={cfg},K={cls},D=document,R=matchMedia('(prefers-reduced-motion: reduce)').matches;
for(const id in C){{const box=D.querySelector('[data-kit-carousel][data-block-id="'+CSS.escape(id)+'"]');if(!box||box.dataset.bkOn)continue;box.dataset.bkOn='1';const track=box.firstElementChild,ctl=track.nextElementSibling;const [look,auto,secs,arrows,dots,corner,cue,screen,solo]=C[id],film=look==='film',below=look==='below';
const pages=()=>{{const v=track.clientWidth||1;const n=film?track.children.length:Math.max(1,Math.round(track.scrollWidth/v));return{{n,at:Math.min(n-1,Math.round(track.scrollLeft/v))}}}};
const go=p=>{{const{{n}}=pages();track.scrollTo({{left:((p+n)%n)*track.clientWidth}})}};
const btn=(label,cls,html,on)=>{{const b=D.createElement('button');b.type='button';b.setAttribute('aria-label',label);b.className=cls;b.innerHTML=html;b.onclick=on;return b}};
let shown=-1,cnt=-1;const draw=()=>{{const{{n,at}}=pages();if(n===cnt&&at===shown)return;cnt=n;shown=at;
if(solo)Array.from(track.children).forEach((s,i)=>{{s.inert=i!==at;if(film)s.toggleAttribute('data-off',i!==at)}});
for(const v of track.querySelectorAll('video')){{const on=v.closest('[data-kit-carousel]>div>*')===track.children[at];if(on){{v.preload='auto';v.play?.().catch(()=>{{}})}}else v.pause?.()}}
const keep=ctl.querySelector(':scope>button:not([aria-label])');ctl.replaceChildren();const many=n>1;
const dotRow=(cls,on,off)=>Array.from({{length:n}},(_,i)=>{{const b=btn('Go to slide '+(i+1),cls+' '+(i===at?on:off)+' '+K.focus,'',()=>go(i));if(i===at)b.setAttribute('aria-current','true');return b}});
if(film){{if(arrows&&many){{ctl.append(btn('Previous slide',corner?K.filmCornerArrow+' right-16 md:right-20 '+K.focus:'left-4 '+K.filmArrow+' '+K.focus,'<span class="inline-flex rotate-180">'+K.arrow+'</span>',()=>go(at-1)),btn('Next slide',corner?K.filmCornerArrow+' right-3 md:right-7 '+K.focus:'right-4 '+K.filmArrow+' '+K.focus,K.arrow,()=>go(at+1)))}}
if(dots&&many){{const row=D.createElement('div');row.className=K.bars+' '+(corner?'bottom-43 max-md:px-2.5! max-md:py-1.5! md:bottom-6':cue?'bottom-20':'bottom-4');row.append(...dotRow(K.bar+' '+K.focus,'bg-white/45!','bg-white/30!'));ctl.append(row)}}if(keep)ctl.append(keep)}}
else if(below){{ctl.className=many?(corner?K.belowCornerRow:K.belowRow):'hidden';const a=(corner?K.belowCornerArrow:K.belowArrow)+' '+K.focus;if(arrows)ctl.append(btn('Previous slide',a,'<span class="inline-flex rotate-180">'+K.arrow+'</span>',()=>go(at-1)));if(dots){{const row=D.createElement('div');row.className='flex items-center gap-2';row.append(...dotRow('h-2 cursor-pointer rounded-full border-0! p-0 transition-all','w-[1.375rem] bg-(--primary)!','w-2 bg-[color-mix(in_srgb,var(--foreground)_22%,transparent)]!'));ctl.append(row)}}if(arrows)ctl.append(btn('Next slide',a,K.arrow,()=>go(at+1)))}}
else{{if(arrows&&many)ctl.append(btn('Previous slide','absolute top-1/2 left-2 -translate-y-1/2 '+K.round+' '+K.focus,'<span class="rotate-180">'+K.arrowRight+'</span>',()=>go(at-1)),btn('Next slide','absolute top-1/2 right-2 -translate-y-1/2 '+K.round+' '+K.focus,K.arrowRight,()=>go(at+1)));if(dots&&many){{const row=D.createElement('div');row.className='mt-4 flex justify-center gap-2';row.append(...dotRow('h-2 cursor-pointer rounded-full border-0! p-0 transition-all','w-6 bg-(--foreground)!','w-2 bg-(--border)!'));ctl.append(row)}}}}}};
draw();track.addEventListener('scroll',draw,{{passive:true}});addEventListener('resize',()=>{{cnt=-1;draw()}});
const cueBtn=ctl.querySelector(':scope>button:not([aria-label])');if(cueBtn)cueBtn.onclick=()=>scrollTo({{top:box.getBoundingClientRect().bottom+scrollY,behavior:R?'auto':'smooth'}});
if(film&&screen){{const m=()=>{{const top=box.getBoundingClientRect().top+scrollY;box.style.setProperty('--film-above',Math.ceil(Math.min(Math.max(top,0),innerHeight/2))/16+'rem')}};m();new ResizeObserver(m).observe(D.body);addEventListener('resize',m)}}
if(film&&!R&&matchMedia('(pointer: fine)').matches){{const d=(x,y)=>{{box.style.setProperty('--film-x',x.toFixed(3));box.style.setProperty('--film-y',y.toFixed(3))}};box.addEventListener('pointermove',e=>{{const r=box.getBoundingClientRect();d(((e.clientX-r.left)/r.width-.5)*2,((e.clientY-r.top)/r.height-.5)*2)}});box.addEventListener('pointerleave',()=>d(0,0))}}
if(auto&&!R){{const held={{p:false,f:false,a:false}};box.addEventListener('pointerenter',()=>held.p=true);box.addEventListener('pointerleave',()=>held.p=false);box.addEventListener('focusin',()=>held.f=true);box.addEventListener('focusout',()=>held.f=false);new IntersectionObserver(([e])=>held.a=!e?.isIntersecting).observe(box);
setInterval(()=>{{if(held.p||held.f||held.a||D.hidden)return;const{{n,at}}=pages();if(n>1)go(at+1)}},secs*1000)}}}}}}"#,
            cfg = data(Json::Object(f.carousels.clone())),
            cls = data(Json::Object(c))
        ));
    }
    if f.numbers {
        js.push_str(r#"for(const p of document.querySelectorAll('[data-slide-number]')){const t=p.closest('[data-kit-carousel]')?.firstElementChild;if(!t)continue;const s=Array.from(t.children),i=s.findIndex(x=>x.contains(p)),two=n=>String(n).padStart(2,'0');if(i>=0&&s.length>1)p.textContent=two(i+1)+' / '+two(s.length)}"#);
    }
    if !f.words.is_empty() {
        js.push_str(&format!(
            r#"if(!matchMedia('(prefers-reduced-motion: reduce)').matches)for(const[id,list]of Object.entries({})){{const box=document.querySelector('[data-block-id="'+CSS.escape(id)+'"] [aria-hidden="true"]:has(>[data-in])');if(!box||box.dataset.bkOn)continue;box.dataset.bkOn='1';let i=0;setInterval(()=>{{i=(i+1)%list.length;const s=document.createElement('span');s.setAttribute('data-in','');s.textContent=list[i];s.animate([{{transform:'translateY(100%)'}},{{transform:'none'}}],{{duration:450,easing:'ease-out'}});const old=box.querySelector('[data-in]');if(old){{old.removeAttribute('data-in');old.animate([{{transform:'none'}},{{transform:'translateY(-100%)'}}],{{duration:450,easing:'ease-out'}}).onfinish=()=>old.remove()}}box.append(s);box.previousElementSibling.textContent=list[i]}},2600)}}"#,
            data(Json::Object(f.words.clone()))
        ));
    }
    if !f.countdowns.is_empty() {
        js.push_str(&format!(
            r#"{{const C={},H=36e5,DAY=24*H,off=n=>{{const p=new Intl.DateTimeFormat('en-US',{{timeZone:'Asia/Kolkata',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}}).formatToParts(new Date(n)),g=t=>Number(p.find(x=>x.type===t).value);return Date.UTC(g('year'),g('month')-1,g('day'),g('hour'),g('minute'),g('second'))-Math.floor(n/1e3)*1e3}};
const target=(c,now)=>{{if(c[0]==='daily'){{const o=off(now),mid=Math.floor((now+o)/DAY)*DAY,cut=mid+Math.min(23,Math.max(0,Math.round(c[2])))*H-o;return cut>now?cut:null}}if(!c[1].trim())return null;const a=Date.parse(c[1]);return Number.isFinite(a)?a:null}};
const left=(now,t)=>{{if(t===null||t<=now)return null;let r=Math.floor((t-now)/1e3);const d=Math.floor(r/86400);r-=d*86400;const h=Math.floor(r/3600);r-=h*3600;const m=Math.floor(r/60);return[d,h,m,r-m*60]}},pad=n=>String(n).padStart(2,'0');
const B={{boxes:['px-2 py-1','font-(family-name:--font-heading) text-xl','text-(--muted-foreground) text-xs',['d','h','m','s']],tiles:['gap-1 p-2','font-(family-name:--font-heading) font-medium text-2xl leading-normal','text-(--muted-foreground) text-xs leading-normal tracking-[0.06em] uppercase',['Days','Hrs','Min','Sec']]}};
for(const id in C){{const el=document.querySelector('[data-block-id="'+CSS.escape(id)+'"][data-state]');if(!el||el.dataset.bkOn)continue;el.dataset.bkOn='1';const c=C[id];const tick=()=>{{const now=Date.now(),l=left(now,target(c,now));if(l===null&&!c[4]){{el.remove();return}}el.dataset.state=l===null?'after':'before';if(l===null){{el.textContent=c[4];return}}const b=B[c[5]];if(b){{el.replaceChildren(...l.map((n,i)=>{{const s=document.createElement('span');s.className='inline-flex min-w-12 flex-col items-center rounded-(--radius) border-(length:--border-width) border-(--border) '+b[0]+' tabular-nums';const a=document.createElement('span');a.className=b[1];a.textContent=pad(n);const u=document.createElement('span');u.className=b[2];u.textContent=b[3][i];s.append(a,u);return s}}));return}}
const t=l[0]>0?l[0]+'d '+l[1]+'h':l[1]>0?l[1]+'h '+l[2]+'m':l[2]+'m '+pad(l[3])+'s';const s=document.createElement('span');s.className='tabular-nums';s.textContent=c[3].replace('{{time}}',()=>t);el.replaceChildren(s)}};tick();setInterval(tick,1e3)}}}}"#,
            data(Json::Object(f.countdowns.clone()))
        ));
    }
    if !f.follow.is_empty() {
        js.push_str(&format!(
            r#"for(const id of {}){{const row=document.querySelector('[data-block-id="'+CSS.escape(id)+'"]:has(>span[hidden]:first-child)');if(!row||row.dataset.bkOn)continue;row.dataset.bkOn='1';const moving=()=>row.getAnimations({{subtree:true}}).filter(a=>a.animationName?.startsWith('marquee'));let rate=1,dir=1,lastY=scrollY,frame=0,seen=false;const apply=n=>{{for(const a of moving())a.updatePlaybackRate(n)}};const tick=()=>{{frame=0;const d=scrollY-lastY;lastY=scrollY;if(Math.abs(d)>=4)dir=d>0?1:-1;if(d===0)dir=1;const want=dir*(1+Math.sqrt(Math.min(Math.abs(d)/20,1))*13);rate+=(want-rate)*.12;const done=d===0&&Math.abs(rate-1)<.01;if(done)rate=1;apply(rate);if(!done&&seen)frame=requestAnimationFrame(tick)}};new IntersectionObserver(([e])=>{{seen=e?.isIntersecting===true;row.toggleAttribute('data-away',!seen);lastY=scrollY;if(!seen){{rate=1;apply(1)}}}},{{rootMargin:'100px'}}).observe(row);addEventListener('scroll',()=>{{if(seen&&!frame)frame=requestAnimationFrame(tick)}},{{passive:true}})}}"#,
            data(json!(f.follow))
        ));
    }
    if f.stars {
        js.push_str(r#"for(const cv of document.querySelectorAll('canvas[data-slot=stars]')){const band=cv.closest('[data-bk-root]'),ctx=cv.getContext('2d');if(!band||!ctx||cv.dataset.bkOn)continue;cv.dataset.bkOn='1';const reduce=matchMedia('(prefers-reduced-motion: reduce)'),brand=getComputedStyle(band).getPropertyValue('--primary').trim()||'currentColor',ink='#f1f1f3';const stars=Array.from({length:110},()=>({x:Math.random(),y:Math.random(),z:Math.random()*.8+.2,v:Math.random()*.00022+.00005,b:Math.random()<.22}));let mx=0,my=0,running=false,raf=0;const size=()=>{const r=cv.getBoundingClientRect(),d=devicePixelRatio||1;cv.width=Math.max(1,r.width*d);cv.height=Math.max(1,r.height*d);ctx.setTransform(d,0,0,d,0,0)};const draw=()=>{const w=cv.clientWidth,h=cv.clientHeight;ctx.clearRect(0,0,w,h);for(const s of stars){if(!reduce.matches){s.y-=s.v*s.z*6;if(s.y<0){s.y=1;s.x=Math.random()}}ctx.globalAlpha=s.b?s.z:s.z*.75;ctx.fillStyle=s.b?brand:ink;ctx.beginPath();ctx.arc((s.x-mx*.05*s.z)*w,(s.y-my*.05*s.z)*h,s.z*1.6,0,Math.PI*2);ctx.fill()}ctx.globalAlpha=1;if(running&&!reduce.matches)raf=requestAnimationFrame(draw)};const start=()=>{if(running)return;running=true;size();raf=requestAnimationFrame(draw)},stop=()=>{running=false;cancelAnimationFrame(raf)};band.addEventListener('pointermove',e=>{const b=band.getBoundingClientRect();mx=(e.clientX-b.left)/b.width-.5;my=(e.clientY-b.top)/b.height-.5});addEventListener('resize',()=>{size();if(!running)draw()});document.addEventListener('visibilitychange',()=>{if(document.hidden)stop()});new IntersectionObserver(es=>{if(es[0]?.isIntersecting)start();else stop()}).observe(band);size();draw()}"#);
    }
    if f.photos {
        js.push_str(r#"for(const ul of document.querySelectorAll('ul:has(>li>button[aria-haspopup=dialog])')){const dlg=ul.nextElementSibling;if(!(dlg instanceof HTMLDialogElement)||ul.dataset.bkOn)continue;ul.dataset.bkOn='1';const tiles=[...ul.querySelectorAll(':scope>li>button')],stage=dlg.children[1],count=dlg.querySelector('[aria-live]');let at=0;const show=i=>{at=(i+tiles.length)%tiles.length;const img=tiles[at].querySelector('img');const big=document.createElement('img');big.src=img?.currentSrc||img?.src||'';big.alt=img?.alt||'';big.className='max-h-full max-w-full object-contain';stage.replaceChildren(big);count.textContent=(at+1)+' / '+tiles.length};tiles.forEach((t,i)=>t.addEventListener('click',()=>{show(i);dlg.showModal()}));dlg.querySelector('[aria-label=Close]')?.addEventListener('click',()=>dlg.close());dlg.querySelector('[aria-label="Previous photo"]')?.addEventListener('click',()=>show(at-1));dlg.querySelector('[aria-label="Next photo"]')?.addEventListener('click',()=>show(at+1));dlg.addEventListener('keydown',e=>{if(e.key==='ArrowLeft')show(at-1);if(e.key==='ArrowRight')show(at+1)});dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close()})}"#);
    }
    // The reviews and unboxing parts run once, for the blocks in the page as sent.
    let mut once = String::new();
    if f.reviews {
        once.push_str(include_str!("reviews_script.js").trim_end());
    }
    if f.unbox {
        once.push_str(include_str!("unbox_script.js").trim_end());
        once.push(';');
    }
    if js.is_empty() && once.is_empty() {
        return String::new();
    }
    // The rest runs again for the blocks a later piece brings (`commerce:piece-ready`); each part
    // marks what it has started (`data-bk-on`).
    if js.is_empty() {
        format!("(()=>{{{once}}})()")
    } else {
        format!("(()=>{{const run=()=>{{{js}}};run();document.addEventListener('commerce:piece-ready',run);{once}}})()")
    }
}
