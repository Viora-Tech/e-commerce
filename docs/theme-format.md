# The section file format (our own themes)

Status: spec, 24 Dec 2026, branch `rust-move`. Parser: `packages/theme-format`.

Our own themes keep **one section in one file**. A new coder opens `sections/hero.section`
and sees, top to bottom:

1. a short list of the section's settings (the "front matter"),
2. the HTML,
3. optionally its CSS.

Nothing else is needed to understand or change the section.
Imported Shopify themes stay Liquid (`.liquid` with `{% schema %}`); this format is only for our
own themes.

## A first look

```html
---
name: Hero
settings:
  heading: text = "New arrivals"
  image: image
  button: link
---
<section class="hero">
  <img src="{{ image.size(1600) }}" alt="{{ image.alt }}">
  <h1>{{ heading }}</h1>
  {% if button %}<a class="btn" href="{{ button.url }}">{{ button.label }}</a>{% endif %}
</section>

<style>
  .hero { display: grid; gap: 1rem; }
</style>
```

That is a whole section. The editor shows a "Heading" text box, an "Image" picker and a
"Button" link field, made from the three lines under `settings:`.

## Files in a theme

```
sections/   one file per section: hero.section, faq.section, product-grid.section
parts/      small pieces sections share: price.part, product-card.part
locales/    words for each language: en.json, hi.json
assets/     theme.css (rules for the whole page), pictures, fonts
```

## 1. The front matter

It sits between two `---` lines at the very top of the file.

- Indent with **2 spaces**. Tabs are an error.
- `#` starts a comment, to the end of the line (not inside quotes).
- Text values go in double quotes: `"New arrivals"`. Inside, write `\"` for a quote.
- Names use letters, numbers and `_`, starting with a letter. New sections use lower case with
  `_` (`show_badge`, `button_2`). Sections moved over from our older configs keep their
  camelCase names (`textPosition`), so the shop's saved settings still match.

### Top-level keys

| Key | Needed | What it does |
| --- | --- | --- |
| `name:` | yes | The name merchants see in the editor ("Hero") |
| `description:` | no | One line under the name in the Add section list |
| `limit:` | no | How many times the section may be on one page (`limit: 1`) |
| `settings:` | no | The section's settings, one per line |
| `blocks:` | no | The kinds of blocks the merchant can add inside the section |
| `presets:` | no | Ready-made versions shown in Add section |

### A setting line

```
name: type(options) = default, label "Words", info "Help text"
```

Only `name: type` is needed. The rest is optional:

| Part | Example | Meaning |
| --- | --- | --- |
| `= default` | `= "Shop now"`, `= 600`, `= true`, `= center` | The value a new section starts with |
| `label "…"` | `label "Main heading"` | The label in the editor. Without it the name is used: `show_badge` shows as "Show badge" |
| `info "…"` | `info "Shown under the title"` | Small help text under the field |
| `placeholder "…"` | `placeholder "Type a heading"` | Grey hint inside an empty text box |
| `when other is value` | `when layout is split` | Show this field only when another setting has that value. Also `when other not value`, `when other set` (not empty) |

### Setting types

| Type | Editor shows | Value in the HTML | Example line |
| --- | --- | --- | --- |
| `text` | one-line text box | the text | `heading: text = "New arrivals"` |
| `textarea` | multi-line text box | the text | `note: textarea` |
| `richtext` | text with bold, italic, links, lists | safe HTML (shown as HTML, not escaped) | `body: richtext = "<p>Hello</p>"` |
| `number` | number box; `number(0..10)` limits it | a number | `columns: number(1..6) = 4` |
| `range` | slider; `range(min..max, step N, unit "px")` | a number | `height: range(300..900, step 50, unit "px") = 600` |
| `checkbox` | on/off switch | `true` or `false` | `show_badge: checkbox = true` |
| `select` | a list to pick from; `select(a, b, c)`. Give a label with `value "Label"` | the picked value | `align: select(left, center "Middle", right) = center` |
| `color` | colour picker | `#rrggbb` or empty | `background: color = "#ffffff"` |
| `image` | picture picker | `.url`, `.alt`, `.width`, `.height`, `.size(800)` | `image: image` |
| `link` | label + link picker | `.url`, `.label` | `button: link` |
| `product` | product picker | `.title`, `.url`, `.price`, `.image`, … | `product: product` |
| `collection` | collection picker | `.title`, `.url`, `.products` | `collection: collection` |
| `menu` | menu picker | `.links` (each with `.title`, `.url`, `.links`) | `menu: menu = "main-menu"` |
| `video` | video upload or YouTube/Vimeo link | `.url`, `.poster` | `video: video` |

**Shopify's types.** A Shopify section converted to this format (`apps/storefront-rs/docs/theme-convert.md`)
keeps its settings' own types, so these are accepted too: `url` (a link path), `inline_richtext`
and `html` (safe HTML, like `richtext`), `color_scheme` (a scheme name; the page gives the scheme),
`font_picker` (a font), `product_list` / `collection_list` (lists), `blog`, `article`, `page`
(pickers) and `video_url` (a YouTube/Vimeo link). The lists and pickers take no default. Error
messages only suggest the 14 types above; write those in new sections.

A picker setting (`image`, `link`, `product`, `collection`, `menu`, `video`) that is empty is
"false" in an `{% if %}`, so `{% if image %}` reads well.

### Blocks

Blocks are the pieces a merchant adds, removes and drags inside a section: slides, questions,
columns. Under `blocks:` list each kind of block; under each kind, its settings (4 spaces in).

```
blocks: max 12                 # at most 12 blocks of all kinds together (optional)
  question: max 20, label "Question"
    title: text = "How long does delivery take?"
    answer: richtext
  contact:                     # a second kind of block, no limit
    button: link
```

- The block line is `kind:` and optional `max N`, `min N`, `label "…"`.
- Without a label, the kind's name is used (`question` shows as "Question").

### Presets

Ready-made versions shown in Add section. Without `presets:` the editor offers one, named after
the section, with every default.

```
presets:
  - FAQ                                  # just a name
  - FAQ with 3 questions: question, question, question
    heading = "Questions?"               # settings changed in this preset (4 spaces in)
```

After the name, `:` and the blocks it starts with, in order. Quote the name if it holds a `:`.

## 2. The HTML (body)

Everything after the closing `---`, up to an optional `<style>` at the end.

- **Short names.** A setting is used by its name: `{{ heading }}`, not `section.settings.heading`.
  `section.id` is still there when you need a unique id.
- **Escaping is on.** `{{ heading }}` turns `<` into `&lt;`, so merchant text can never break the
  page. `richtext` values are already safe HTML and are not escaped.
- **No whitespace dashes.** Write `{% if %}`, never `{%- if -%}`. Whitespace is tidied when the
  page is built.
- **Calls with brackets.** `image.size(1600)`, `product.price.money()`, `t("cart.add")`.
- **Filters still work** for simple changes: `{{ title | upcase }}`.

### Tags you will use

```html
{% if show_badge %} … {% else %} … {% endif %}
{% for block in blocks %} … {% endfor %}
{% for product in collection.products.first(8) %} … {% endfor %}
{% include "price" with product %}
```

### Blocks in the HTML

`blocks` is the list of blocks in the order the merchant put them. Each block has `block.type`
(the kind), `block.id`, and its settings by name (`block.title`).
Put `{{ block.attrs }}` on each block's outer tag: it lets the editor select the block when
it is clicked. The section itself needs nothing: the engine draws every section inside a wrapper
`<div class="s-hero" id="section-…">` that carries what the editor needs.

```html
{% for block in blocks %}
  {% if block.type == "question" %}
    <details {{ block.attrs }}><summary>{{ block.title }}</summary>{{ block.answer }}</details>
  {% endif %}
{% endfor %}
```

### Parts (shared pieces)

A part is a small HTML file in `parts/` that many sections use, for example `parts/price.part`.
Include it by name. `with x` hands it one value, which it sees as `it`:

```html
{% include "price" with product %}
```

`parts/price.part`:

```html
<span class="price">{{ it.price.money() }}</span>
{% if it.compare_at_price %}<s>{{ it.compare_at_price.money() }}</s>{% endif %}
```

Parts have no front matter and no settings. A part can include other parts.

### Words in other languages

Fixed words (not merchant settings) come from `locales/<language>.json` through `t("key")`:

```html
<button>{{ t("cart.add_to_cart") }}</button>
```

`locales/en.json`: `{ "cart": { "add_to_cart": "Add to cart" } }`. A key that is missing shows
the key itself, so it is easy to spot.

## 3. CSS in the file

An optional `<style>` block at the **end** of the file holds the section's CSS.

- It is **scoped**: every rule only reaches this section. The build puts the class of the
  section's wrapper in front of each selector, so `.title { … }` in `hero.section` becomes
  `.s-hero .title { … }`. Write plain selectors and never worry about clashing with another
  section. `:scope` means the wrapper itself.
- `@media` and `@supports` work as usual (rules inside are scoped too). `@keyframes` names are
  left as they are.
- The CSS is static. It is sent once per page, however many times the section is used. For a
  value a merchant picks, set a CSS variable in the HTML and read it in the CSS:

  ```html
  <section class="hero" style="--hero-height: {{ height }}px">
  ```
  ```css
  .hero { min-height: var(--hero-height); }
  ```
- Rules for the whole page (fonts, colours, buttons) go in `assets/theme.css`.

## 4. Three full examples

### Hero

```html
---
name: Hero
description: Big picture with a heading and a button
limit: 3
settings:
  image: image
  heading: text = "New arrivals", placeholder "Type a heading"
  subheading: textarea
  button: link
  height: range(300..900, step 50, unit "px") = 600
  align: select(left, center, right) = center
  dark_text: checkbox = false, label "Dark text on light pictures"
---
<section class="hero hero--{{ align }}" style="--hero-height: {{ height }}px">
  {% if image %}
    <img class="hero__img" src="{{ image.size(1600) }}" alt="{{ image.alt }}"
         width="{{ image.width }}" height="{{ image.height }}">
  {% endif %}
  <div class="hero__text {% if dark_text %}is-dark{% endif %}">
    <h1>{{ heading }}</h1>
    {% if subheading %}<p>{{ subheading }}</p>{% endif %}
    {% if button %}<a class="btn" href="{{ button.url }}">{{ button.label }}</a>{% endif %}
  </div>
</section>

<style>
  .hero { position: relative; min-height: var(--hero-height); display: grid; }
  .hero__img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .hero__text { position: relative; align-self: center; padding: 2rem; color: #fff; }
  .hero__text.is-dark { color: #111; }
  .hero--center .hero__text { text-align: center; }
  @media (max-width: 48rem) { .hero__text { padding: 1rem; } }
</style>
```

### Product grid with a product picker

```html
---
name: Product grid
settings:
  heading: text = "Best sellers"
  collection: collection = "all"
  count: range(2..12) = 8, label "Products to show"
  columns: select(2, 3, 4) = 4
  featured: product, info "Shown first, bigger"
---
<section class="grid-section">
  <h2>{{ heading }}</h2>
  <div class="grid" style="--columns: {{ columns }}">
    {% if featured %}
      <div class="grid__featured">{% include "product-card" with featured %}</div>
    {% endif %}
    {% for product in collection.products.first(count) %}
      {% include "product-card" with product %}
    {% endfor %}
  </div>
</section>

<style>
  .grid { display: grid; gap: 1rem; grid-template-columns: repeat(var(--columns), 1fr); }
  .grid__featured { grid-column: span 2; }
  @media (max-width: 48rem) { .grid { grid-template-columns: repeat(2, 1fr); } }
</style>
```

`parts/product-card.part`:

```html
<a class="card" href="{{ it.url }}">
  <img src="{{ it.image.size(600) }}" alt="{{ it.image.alt }}" loading="lazy">
  <span class="card__title">{{ it.title }}</span>
  {% include "price" with it %}
</a>
```

### FAQ with blocks

```html
---
name: FAQ
settings:
  heading: text = "Questions"
  open_first: checkbox = true, label "Open the first question"
blocks: max 30
  question: label "Question"
    title: text = "How long does delivery take?"
    answer: richtext = "<p>2 to 5 working days.</p>"
presets:
  - FAQ: question, question, question
---
<section class="faq">
  <h2>{{ heading }}</h2>
  {% for block in blocks %}
    <details {{ block.attrs }} {% if open_first and loop.first %}open{% endif %}>
      <summary>{{ block.title }}</summary>
      <div class="faq__answer">{{ block.answer }}</div>
    </details>
  {% endfor %}
  <p class="faq__more">{{ t("faq.still_stuck") }}</p>
</section>

<style>
  .faq { max-width: 48rem; margin-inline: auto; }
  details { border-bottom: 1px solid #e5e5e5; padding-block: 1rem; }
  summary { cursor: pointer; font-weight: 600; }
</style>
```

## 5. What the parser checks

`packages/theme-format` reads the front matter and says what is wrong in plain words, with the
line and column:

```
hero.section:4:12  "picture" is not a setting type. Use one of: text, textarea, richtext, …
hero.section:6:3   "heading" is listed twice. Each setting needs its own name.
hero.section:9:28  The default for a checkbox must be true or false.
```

It also turns our older section configs (the Puck `fields` in `packages/blocks`) into this front
matter (`fromPuckConfig`), so existing sections can move over one by one.

## 6. Which template engine draws the HTML

Not decided yet (MiniJinja or our Rust Liquid engine; measured in `apps/editor-bench`). The body
rules above are the small shared part both can run, so a section file does not change when the
engine is picked.
