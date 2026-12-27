/**
 * Our `MainCollection` section on a plain page: what `components/collections/main-collection.tsx`
 * draws (breadcrumbs, title, count, `BrowseResults`: filters, the phone drawer, chips, the sort
 * menu, the theme's own product cards, pagination), with the small script below for the parts
 * React makes interactive. The JSON-LD goes in the page's graph slot instead of inside the section.
 *
 * Rust's copy is `apps/storefront-rs/src/pages/render/own/collection.rs`; both write the same bytes.
 */
import { iconSvg } from '@commerce/blocks/plain-product'
import { esc } from '../main-product/html'
import { breadcrumbsHtml, paginationHtml } from './blog'

/** One filter group as `FilterForm` draws it, every label and value already worked out. */
export type PlainFilterGroup = {
  title: string
  open: boolean
  /** The checkbox rows' `name`. */
  param: string
  values: { value: string; label: string; count: number; checked: boolean }[]
  /** The price group's two inputs, instead of checkboxes. */
  price: { maxLabel: string; placeholder: string; min: string; max: string } | null
}

export type PlainCollection = {
  path: string
  title: string
  total: number
  page: number
  pages: number
  /** The products on this page, in order (their theme cards are fetched by handle). */
  handles: string[]
  groups: PlainFilterGroup[]
  /** The request's filters as URL pairs (`filterEntries`). */
  entries: [string, string][]
  /** The sort when it is not the collection's own; null otherwise. */
  sortParam: string | null
  sort: string
  sorts: string[]
  chips: { label: string; href: string }[]
  /** Any filter is on (`hasActiveFilters`). */
  filtered: boolean
}

/** The section's settings this writer honours (`MainCollection`'s props). */
export type PlainCollectionSettings = {
  showBreadcrumbs: boolean
  showFilters: boolean
  showSort: boolean
  uppercaseTitle: boolean
  columns: number | null
  columnsMobile: number | null
}

export const SORT_LABELS: Record<string, string> = {
  manual: 'Featured',
  relevance: 'Relevance',
  'best-selling': 'Best selling',
  'title-ascending': 'Alphabetically, A to Z',
  'title-descending': 'Alphabetically, Z to A',
  'price-ascending': 'Price, low to high',
  'price-descending': 'Price, high to low',
  'created-descending': 'Date, new to old',
}

/** `browseHref` over the request's filters and sort. */
function href(c: PlainCollection, entries: [string, string][], page: number): string {
  const params = new URLSearchParams()
  for (const [k, v] of entries) params.append(k, v)
  if (c.sortParam) params.set('sort_by', c.sortParam)
  if (page > 1) params.set('page', String(page))
  const qs = params.toString()
  return qs ? `${c.path}?${qs}` : c.path
}

const productCount = (n: number) => `${n} ${n === 1 ? 'product' : 'products'}`

const SUMMARY =
  'flex min-h-11 cursor-pointer list-none items-center justify-between text-body font-medium text-ink [&amp;::-webkit-details-marker]:hidden'
const ROW =
  'flex min-h-11 cursor-pointer items-center gap-3 py-1 text-small text-ink md:min-h-0'

function priceInputs(prefix: string, p: NonNullable<PlainFilterGroup['price']>): string {
  const input = (id: string, label: string, name: string, placeholder: string, value: string) =>
    `<label class="field min-w-0 flex-1" for="${prefix}-${id}"><span class="field__label text-small">${label}</span><input id="${prefix}-${id}" class="field__input w-full min-w-0" type="number" min="0" inputMode="numeric" placeholder="${esc(placeholder)}" name="${name}" value="${esc(value)}"/></label>`
  return `<div class="flex flex-col gap-2"><p class="text-small text-muted">${esc(`The highest price is ${p.maxLabel}`)}</p><div class="flex items-center gap-3">${input('min', 'From', 'filter.v.price.gte', '0', p.min)}${input('max', 'To', 'filter.v.price.lte', p.placeholder, p.max)}</div></div>`
}

/** `FilterForm`: a plain GET form; the script below submits it on every tick. */
function filterForm(c: PlainCollection, prefix: string): string {
  const groups = c.groups
    .map((g) => {
      const body = g.price
        ? priceInputs(prefix, g.price)
        : g.values
            .map(
              (v) =>
                `<label class="${ROW}"><input type="checkbox" class="size-4 accent-[var(--color-ink)]" name="${esc(g.param)}" value="${esc(v.value)}"${v.checked ? ' checked=""' : ''}/><span class="flex-1">${esc(v.label)}</span><span class="text-small text-muted">(${v.count})</span></label>`,
            )
            .join('')
      return `<details${g.open ? ' open=""' : ''} class="group/filter border-b border-line py-2"><summary class="${SUMMARY}">${esc(g.title)}<span aria-hidden="true" class="transition-transform group-open/filter:rotate-180">${iconSvg('chevron-down', 16)}</span></summary><div class="flex flex-col gap-1 pt-1 pb-2">${body}</div></details>`
    })
    .join('')
  const sort = c.sortParam ? `<input type="hidden" name="sort_by" value="${esc(c.sortParam)}"/>` : ''
  return `<form class="flex flex-col" action="${esc(c.path)}" method="get" data-filter-form="">${sort}${groups}<div class="mt-6 max-md:sticky max-md:bottom-0 max-md:z-10 max-md:bg-bg max-md:py-3"><button type="submit" class="btn btn--secondary btn--small w-full">Apply</button></div></form>`
}

const SORT_BUTTON =
  'flex items-center gap-2 rounded-[var(--radius-input,0.5rem)] border border-line px-3 py-2 text-small transition-colors duration-150 hover:border-[var(--color-ink)]'
const SORT_LIST =
  'pointer-events-none absolute right-0 z-20 mt-2 min-w-[12rem] origin-top-right scale-[0.97] rounded-[var(--radius-card,0.75rem)] border border-line bg-[var(--color-bg)] text-[var(--color-ink)] py-1 opacity-0 shadow-lg transition-[opacity,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] outline-none data-[open]:pointer-events-auto data-[open]:scale-100 data-[open]:opacity-100 motion-reduce:transition-none'
const SORT_OPTION =
  'flex w-full cursor-pointer items-center justify-between gap-4 px-3 py-2 text-left text-small'
// tw: rotate-180 bg-surface

/** `SortSelect`: the menu button and its list; a select in a form without scripts. */
function sortMenu(c: PlainCollection): string {
  const keep = c.entries
    .map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}"/>`)
    .join('')
  const options = c.sorts
    .map(
      (o) =>
        `<option value="${esc(o)}"${o === c.sort ? ' selected=""' : ''}>${esc(SORT_LABELS[o] ?? o)}</option>`,
    )
    .join('')
  const items = c.sorts
    .map((o) => {
      const on = o === c.sort
      const check = on
        ? '<svg aria-hidden="true" viewBox="0 0 16 16" class="size-3.5"><path d="M3 8.5l3 3 7-7" fill="none" stroke="currentColor" stroke-width="1.6"></path></svg>'
        : ''
      return `<button id="sort-opt-${esc(o)}" type="button" role="option" tabindex="-1" aria-selected="${on}" data-sort="${esc(o)}" class="${SORT_OPTION} ${on ? 'bg-surface' : ''}">${esc(SORT_LABELS[o] ?? o)}${check}</button>`
    })
    .join('')
  return `<div class="relative ml-auto" data-sort-menu="" data-action="${esc(c.path)}" data-keep="${esc(new URLSearchParams(c.entries).toString())}"><noscript><form class="flex items-center gap-2" action="${esc(c.path)}" method="get">${keep}<label for="sort-by" class="text-small text-muted whitespace-nowrap">Sort by</label><select id="sort-by" name="sort_by" class="field__input !w-auto py-2">${options}</select><button type="submit" class="btn btn--secondary btn--small">Apply</button></form></noscript><button type="button" aria-haspopup="listbox" aria-expanded="false" aria-controls="sort-by-list" class="${SORT_BUTTON}"><span class="text-muted">Sort by</span><span class="font-medium">${esc(SORT_LABELS[c.sort] ?? c.sort)}</span><svg aria-hidden="true" viewBox="0 0 16 16" class="size-3.5 transition-transform duration-150 "><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5"></path></svg></button><div id="sort-by-list" role="listbox" tabindex="-1" aria-label="Sort by" class="${SORT_LIST}">${items}</div></div>`
}

/** A positive whole number of columns, or null for "the grid's own" (`CollectionGrid`). */
export function perRow(value: unknown, max: number): number | null {
  return typeof value === 'number' && value >= 1 ? Math.min(max, Math.round(value)) : null
}

/**
 * The whole section. `cards` is the theme's card for each handle, in order (`themeCardsFor`);
 * null (our own card would draw) when it has none for one of them.
 */
export function collectionMainHtml(
  c: PlainCollection,
  s: PlainCollectionSettings,
  cards: { head: string; cards: string[] } | null,
): string | null {
  const empty = c.handles.length === 0
  if (!empty && (!cards || c.handles.some((_, i) => !cards.cards[i]))) return null
  const crumbs = s.showBreadcrumbs
    ? breadcrumbsHtml([{ label: 'Collections', href: '/collections' }, { label: c.title }])
    : ''
  const header = `<header class="collection__header"><h1 class="collection__title${s.uppercaseTitle ? ' uppercase!' : ''}">${esc(c.title)}</h1><p class="collection__count">${productCount(c.total)}</p></header>`
  const clearHref = esc(href(c, [], 1))
  const aside = s.showFilters
    ? `<aside class="browse__filters" aria-label="Filters"><div class="browse__filters-head"><h2 class="browse__filters-title">Filters</h2>${c.filtered ? `<a class="browse__clear" href="${clearHref}">Clear all</a>` : ''}</div>${filterForm(c, 'desktop')}</aside>`
    : ''
  const drawer = s.showFilters
    ? `<details class="group md:hidden"><summary class="btn btn--secondary btn--small list-none [&amp;::-webkit-details-marker]:hidden">Filters</summary><div class="fixed inset-0 z-50 flex flex-col bg-bg"><div class="flex items-center justify-between border-b border-line px-4 py-4"><div class="flex flex-col"><span class="h4">Filters</span><span class="text-small text-muted">${productCount(c.total)}</span></div><a href="${esc(href(c, c.entries, c.page))}" aria-label="Close" class="header__icon-btn" data-drawer-close="">${iconSvg('close', 24)}</a></div><div class="flex-1 overflow-y-auto px-4 pb-6">${filterForm(c, 'mobile')}</div></div></details>`
    : ''
  const chips =
    c.chips.length > 0
      ? `<ul class="browse__chips">${c.chips
          .map(
            (chip) =>
              `<li><a href="${esc(chip.href)}" aria-label="${esc(`Remove filter ${chip.label}`)}" class="browse__chip">${esc(chip.label)}<span aria-hidden="true">×</span></a></li>`,
          )
          .join('')}<li><a href="${clearHref}" class="browse__clear">Clear all</a></li></ul>`
      : ''
  const sort = s.showSort ? sortMenu(c) : ''
  let grid: string
  if (c.filtered && empty) {
    grid = `<div class="flex flex-col items-start gap-2 rounded-2xl border border-line p-8"><p class="h4">No products match these filters</p><p class="text-body text-muted">Try removing a filter or two.</p><a href="${clearHref}" class="btn btn--secondary btn--small mt-2">Clear all</a></div>`
  } else if (empty || !cards) {
    grid = '<p class="text-body collection__empty">Nothing in this collection yet.</p>'
  } else {
    const desktop = perRow(s.columns, 6)
    const phone = perRow(s.columnsMobile, 2)
    const style = [
      desktop ? `--columns-desktop:${desktop}` : '',
      phone ? `--columns-mobile:${phone}` : '',
    ]
      .filter(Boolean)
      .join(';')
    grid = `<div class="collection__grid shopify-section"${desktop ? ` data-columns="${desktop}"` : ''}${phone ? ` data-columns-mobile="${phone}"` : ''}${style ? ` style="${style}"` : ''}>${cards.head}${cards.cards.slice(0, c.handles.length).join('')}</div>`
  }
  const pager = paginationHtml(c.page, c.pages, (n) => href(c, c.entries, n))
  return `<section class="section-collection page-width">${crumbs}${header}<div class="${s.showFilters ? 'browse browse--filters' : 'browse'}">${aside}<div class="flex min-w-0 flex-col gap-6"><div class="flex flex-wrap items-center justify-between gap-3">${drawer}${chips}${sort}</div>${grid}${pager}</div></div></section>`
}

/**
 * What React makes interactive on the listing (`FilterForm`, `SortSelect`, `DrawerClose`), as
 * one small script after the section: a tick or Apply goes to the form's clean URL (blank prices
 * dropped), the sort menu opens and picks (arrow keys, Enter, Escape, a click outside), and the
 * drawer's close button shuts the drawer.
 */
export const COLLECTION_ISLAND = `(()=>{const url=f=>{const p=new URLSearchParams();for(const[k,v]of new FormData(f))if(typeof v==='string'&&v.trim()!=='')p.append(k,v);const q=p.toString(),a=f.getAttribute('action')||'';return q?a+'?'+q:a};for(const f of document.querySelectorAll('form[data-filter-form]')){f.addEventListener('change',e=>{const t=e.target;if(t instanceof HTMLInputElement&&t.type==='number')return;location.assign(url(f))});f.addEventListener('submit',e=>{e.preventDefault();location.assign(url(f))})}for(const a of document.querySelectorAll('[data-drawer-close]'))a.addEventListener('click',e=>{e.preventDefault();a.closest('details')?.removeAttribute('open')});for(const m of document.querySelectorAll('[data-sort-menu]')){const b=m.querySelector('button[aria-haspopup]'),l=m.querySelector('[role=listbox]'),o=[...l.querySelectorAll('[role=option]')],arrow=b.querySelector('svg');const cur=Math.max(0,o.findIndex(x=>x.getAttribute('aria-selected')==='true'));let i=cur,open=false;const paint=()=>o.forEach((x,j)=>x.classList.toggle('bg-surface',j===i));const set=v=>{open=v;b.setAttribute('aria-expanded',String(v));arrow.classList.toggle('rotate-180',v);if(v){l.setAttribute('data-open','');l.setAttribute('aria-activedescendant',o[i].id);l.focus()}else{l.removeAttribute('data-open');l.removeAttribute('aria-activedescendant')}};const pick=x=>{set(false);if(x.getAttribute('aria-selected')==='true')return;const p=new URLSearchParams(m.dataset.keep||'');p.set('sort_by',x.dataset.sort);location.assign(m.dataset.action+'?'+p.toString())};b.addEventListener('click',()=>{i=cur;paint();set(!open)});o.forEach((x,j)=>{x.addEventListener('click',()=>pick(x));x.addEventListener('pointerenter',()=>{i=j;paint();if(open)l.setAttribute('aria-activedescendant',x.id)})});l.addEventListener('keydown',e=>{const k=e.key;if(k==='ArrowDown')i=Math.min(o.length-1,i+1);else if(k==='ArrowUp')i=Math.max(0,i-1);else if(k==='Home')i=0;else if(k==='End')i=o.length-1;else if(k==='Enter'||k===' '){pick(o[i]);e.preventDefault();return}else if(k==='Escape'||k==='Tab'){set(false);e.preventDefault();return}else return;e.preventDefault();paint();l.setAttribute('aria-activedescendant',o[i].id)});document.addEventListener('pointerdown',e=>{if(open&&!m.contains(e.target))set(false)})}})()`
