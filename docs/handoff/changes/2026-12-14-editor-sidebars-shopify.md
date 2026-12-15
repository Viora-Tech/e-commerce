# Editor sidebars, Shopify copy (14 Dec)

The theme editor's chrome rebuilt from the approved Figma section "Editor sidebars · Shopify copy ·
14 Dec" (file YmMNC5JOimqg61sI0eFI5a, node 1289:11813, page "Storefront · Theme editor"). Light
design approved by the owner; dark mode comes from the shadcn tokens (theme tokens only, no hex).
Done in three batches, one commit each.

## Batch 1: top bar, panel switcher, Sections tree (frames 10 and 1)

- **No icon rail.** `CustomizeRail` is now a horizontal switcher in the top bar's left side, after
  the back arrow: Sections, Theme settings, App embeds | Add section (+), Pages, Media, Build with
  AI, Page settings, Help. Tooltips sit under each button; Add section shows its `/` key. The open
  panel sits on a muted tile. The layout hands the switcher to the top bar through
  `PanelSwitcherContext` (`lib/customize-panel.ts`), because the editor builds the top bar while the
  layout owns the open panel. `data-rail-add` stays on "+", so `/` still works; the Add popover now
  opens under "+" instead of beside it.
- **Top bar layout:** left = back + switcher; centre = theme name, Live/Draft chip, page picker;
  right = Inspector arrow, device switch, zoom, undo, redo, save status, ⋯, then **Save | ▾**
  (`save-split-button.tsx`). Save waits for a change as before. On a draft theme Publish moved
  into the ▾ menu (same `onPublish`, members without publish rights get no ▾). The live theme has
  Save alone. New copy key `bar.saveMenu` ("More save options", Hindi added).
- **Sections tree:** the selected row is filled in `bg-primary text-primary-foreground` (near-black
  in light, near-white in dark) instead of the 10% wash plus left bar; its eye, ⋯, chevron and
  detail text follow in primary-foreground. Row icons are plain glyphs (no tinted tiles). Group
  headings read "Header", "Template", "Footer" in 0.8125rem semibold foreground; "On every
  page" moved to the heading's tooltip. "Add section" and "Add block" use the ringed ⊕ in regular
  weight, muted (foreground on hover) so a deep tree stays quiet, never blue; "Add section" opens the footer group (first row) as in Shopify. The insert line between rows is
  primary, not link blue. The Layers title is 0.875rem semibold with a 3rem header.

Not matched to the frame:

- Shopify's panel shortcuts (Ctrl+1/2/3) were not added: that would be new behaviour. Only "+"
  shows a key (`/`, which already worked).
- The Shopify frame shows the theme name on the left; ours keeps it in the centre beside the page
  picker, as frame 10 of our redesign.

Follow-up fix (owner check, dark mode): "Add section" and "Add block" rows are regular weight and
muted, with the ringed plus in the same colour, and turn foreground on hover, so a deep footer
tree stays quiet. Positions unchanged.

## Batch 2: Theme settings and App embeds (frames 2 to 5)

- **Theme settings is one accordion** (`theme-group-row.tsx`): a 3rem row per group with a chevron,
  one open at a time, the open group on a muted wash. Order: Logo and favicon, Colours, Shared
  colours, Dark mode, Typography, Buttons, Layout, Product cards, Cart, Social media, Custom CSS,
  Theme style, then Checkout branding (opens Settings in a new tab). The panel intro, the
  per-row summaries, the per-group help lines and the "More settings" heading are gone.
- **Compact rows**: new `setting-row.tsx` (name in a 6.5rem column, control on the right, help
  under) and `slider-field.tsx` (shadcn Slider plus a small number box with its unit; typed
  numbers are kept once inside the range). `SwatchRow` is now the name plus one 2rem box with a
  1rem swatch and the code inside; it is also used by imported-theme colour settings and app
  embed colour fields, so those match. Product cards and Logo width use the new slider too.
- **Colours**: one intro line, "Schemes" with its help, scheme tiles three a row, all one size
  (2.875rem tall), "Aa" in the text colour and two button pills, the name under the tile; the
  chosen tile has a 2px ring and a tooltip names which pages use it. A click still picks the
  scheme for light (or dark) pages.
- **Shared colours**: Brand, Accent, Background, Text, Buttons (the box opens the Text/Brand
  choice as before), then Muted text, Borders, Cards and panels, Text on primary, a Blocks
  theme's Block base / accent / border, and Success, Error, Sale badge; contrast warnings under.
- **Dark mode**: the dark mode switch, what a first visit shows, and Preview mode Light / Dark
  (moved from the top of the panel).
- **Typography**: Heading font and Body font as labelled pickers; a Blocks theme's two fonts
  under them ("Block heading font", "Block body font", moved from Blocks style); Heading size (the
  saved scale shown as a percent, 1.2 = 120 %), Body text size, Heading letter spacing as
  sliders; font pairings last. The S/M/L size scale chips are gone (the sliders set the same
  values).
- **Buttons**: Style (Filled / Outline), Corner radius slider, Capital letters switch with help.
  The corner chips (Square / Soft / Round) and the sample buttons are gone.
- **Layout**: every setting as a slider with its number; a Blocks theme's Block border width and
  Block corner radius (moved from Blocks style) at the end.
- **Theme style**: the preset tiles, Reset and the Undo notice (moved from the top "Palette").
- **App embeds**: search box with a search icon, then full-width rows split by lines (no cards):
  chevron, 1.25rem app logo, embed name semibold over the app name, switch. The intro line is
  gone; the "shows after you save" hint and the Apps link are plain lines at the end.
- Removed files (no other users): `typography-settings.tsx`, `colour-settings.tsx`,
  `blocks-style-settings.tsx`, `lib/theme-panel-summary.ts`.
- No saved data shape changed: every control writes the same theme fields as before.

Not matched to the frame:

- No "Add scheme" tile: adding schemes is new behaviour; it can come with batch 3's scheme editor.
- The frame's scheme help says "Click a tile to edit it"; clicking still picks the page scheme
  until batch 3 adds editing, so the help says so.
- The frame's Shared colours list has 7 rows; ours also lists the page scheme's other 4 colours
  and the 3 status colours so nothing is lost (batch 3 can move the scheme colours to the scheme
  editor). Its help says which scheme it edits, because these are not shared by every scheme.
- Layout: the frame shows a Page width select, S/M/L spacing and a Grid gap; our theme has no
  grid gap or width presets, so our real settings are shown as sliders.
- Border width and Corner radius from Blocks style went to Layout (as Block border width and
  Block corner radius), not Buttons: they style blocks, not buttons.
- Imported Shopify themes' Theme settings still use the older folded rows with summaries.

Follow-up fixes after the owner's batch 2 check:

- Typography shows one font pair. On a Blocks theme the sections paint with the Blocks fonts
  (`blocksTokenVars` overrides `--font-heading` / `--font-body`), so "Heading font" and "Body
  font" edit `theme.blocks.headingFont` / `bodyFont` there; the body pick is also copied to
  `theme.fonts.body`, which the cart's upsell cards still read. The theme's own heading font
  paints nothing on a Blocks theme and is not offered there. Pairings set the same pair.
- Slider number boxes drop trailing zeros and never show "-0": 0, -0.02, 1.1, 120.

## Batch 3: right panel (frames 6 to 9)

- **Scheme editing (frame 6)**: a scheme tile in Theme settings › Colours now opens that scheme
  in the right panel (`scheme-editor.tsx`): "Editing Charcoal" with ⋯ and ×, a preview tile, one
  line saying every section using it changes, then its eight colours (Background, Text, Muted
  text, Lines and borders, Cards and panels, Button, Button text, Accent) as swatch-and-code
  rows. Picking the scheme light (or dark) pages use moved from the tile click into ⋯ ("Use on
  light pages", "Use on dark pages"). The layout owns which scheme is open and the right panel's
  box (`SchemeEditContext` in `lib/customize-panel.ts`); Theme settings draws the editor into it
  with a portal, since it holds the theme. Picking a section closes it; it only shows while
  Theme settings is the open left panel. Shared colours dropped the four colours that now live
  in the scheme editor (Muted text, Borders, Cards and panels, Text on primary).
- **Section and block head (frames 7 and 9)**: one 3rem row with a line under it: the type's
  plain glyph, the name, ⋯ and ×. "Template · Home page" and the section's help paragraph moved
  into the name's tooltip; a block's "‹ Back to section" stays as a line under the row.
- **Compact rows**: `FieldFrame`'s compact row is a 6rem label column plus the control; labels
  are regular weight. Selects, numbers and plain segmented choices use it everywhere (not only on
  Blocks themes); text fields keep the label above. Number fields with a range use the shadcn
  Slider beside the number box. On/off switches no longer print "Yes"/"No" beside the switch.
- **Shared section settings (frame 8)**: the folded Layout / Spacing / Style / Advanced rows are
  plain headers with a hairline above: Layout, "Colour and spacing" (style, then padding),
  Visibility. Only Custom CSS (and the A/B test) stay folded, at the end. Display only: every
  setting saves in its own group as before.
- **Colour scheme on a section**: the same "Aa" tiles, three a row, with "Edit scheme" under them,
  which opens Theme settings with that scheme in the right panel.
- **Padding**: "Padding for" with the device switch, then Top padding and Bottom padding as sliders
  with their number and px. The spacing diagram, the − / + steppers and the None/S/M/L/XL quick
  sizes are gone.
- **Remove section / Remove block**: centred red text button with its trash icon.

Not matched to the frames:

- No "Remove colour scheme" and no "Add scheme": removing or adding schemes is new behaviour
  (sections can point at a scheme by id), so it waits for an owner decision.
- No "Style" picture tiles at the top of a section: the inspector has no section-style picker
  yet, so there is nothing to restyle.
- Frame 8's Corners (None/S/M/L) and Entrance select show as our existing controls (Corner
  radius segmented, the entrance animation picker); the groups are only regrouped, not renamed
  field by field.
- Frame 9's image picker (dashed box with Select and Upload), the link field with its icon and the
  "Open in a new tab" checkbox keep their current look; only their label rows changed.
- The padding device switch keeps our three sizes (desktop, tablet, mobile) as icons, not the
  frame's Desktop / Mobile words.

Follow-up fix after the owner's batch 3 check (labels and segmented controls):

- The compact row's label column is 7rem and its label stays on one line, never broken mid-word.
  A label too long for the column (`labelFitsRow` in `lib/customize-segments.ts`, which also
  counts the dynamic-source button beside it) goes above its control, as text fields do. Same
  rule in `SettingRow` (Theme settings, padding sliders) and the section colour scheme tiles.
- One rule for every segmented control (`segmentsInline`): beside its label when the label fits
  the column, there are at most three choices and they fit whole (or are alignment icons);
  otherwise the label goes above. Used by Puck radio fields, the shared section settings'
  segmented choices (Content width, Corner radius, Shadow…) and Background's Colour | Image.

Second follow-up (padding pair and the Hero's Height):

- Labels and segment choices are now measured as drawn (`lib/measure-text.ts`: canvas
  `measureText` in the page's font, cached; a per-character estimate in tests and on the server)
  instead of counting characters.
- Rows that belong together share one placement (`LabelGroup` in `lib/label-group.ts`): if one
  label goes above, all do. Used for Top/Bottom padding, a scheme's colours, Theme settings'
  Background/Text swatches and a block's flat colour fields (Background, Text…).
- The dynamic-source button no longer takes room in the label column: in a compact row it sits
  at the row's far end, after the control (where Shopify puts it). That was why "Bottom padding"
  went above while "Top padding" stayed beside its slider.
- "Height" (Small | Medium | Large) was stacked because the segment estimate used an 11rem
  control column and wide padding, so "Medium" did not fit a third. The column is now the real
  11.5rem (19.25rem panel less the 7rem label and 0.75rem gap) and three choices use 0.375rem
  side padding (`segmentPaddingRem`, same in `SettingsSegmented`), so three short words sit
  inline like "Between blocks". Four or more choices still go full width under the label.
- Fix after the browser check: "Medium" only just fit a third of the row and showed as "Medi…".
  Each segment now keeps 0.5rem spare (`SEGMENT_MARGIN_REM`: the selected ring and shadow, a
  scrollbar, font rounding). Small | Medium | Large no longer fits whole, so Height's label goes
  above and the choices take the full width; None | Dot | Line ("Between blocks") stays inline.

## Batch 4: frames 11 to 22 (top bar menus, canvas, pickers, dialogs)

Commits: 8f78d3649 (frames 11, 12, 13, 20, 21), 575371a6a (14, 22), cf510c42f (15, 16, 18),
6f7c62d4b (19). Frame 17 needed no code change (see below).

- 11 Page picker (`template-list.tsx`, `template-picker.tsx`): 17rem popover, search first, 2rem
  rows with each kind's glyph, groups split by thin lines in Shopify's order (Home, Products,
  Collections | Cart, Checkout | Pages, Blogs, Blog posts | Search, 404, Account, Login), the open
  page on a grey fill. Alternates, Create template and New page stay inline; the key hints at the
  foot are gone.
- 12 More actions (`editor-more-menu.tsx`): one 15rem menu without submenus. Preview store,
  Version history, Keyboard shortcuts (?), Help docs; then Edit code, Rename, Duplicate; then
  Audit, Full view, the real-page canvas and light/dark preview. Discard moved to the Save menu.
  New `Keyboard` icon in `@commerce/ui/icons`.
- 13 Save menu (`save-split-button.tsx`): one dark Save | ▾ on every theme. The ▾ holds Publish
  with "Make this theme live" (draft themes, members who may publish), Save and preview (opens the
  tab on the click, then the preview once saved), and with unsaved changes Save (Ctrl S) and
  Discard changes in red behind a confirm.
- 14 Canvas selection (`block-toolbar-bar.tsx`, `vendor-puck.css`, storefront
  `liquid-design-overlay.ts`): outline and name tag in the foreground neutral instead of blue
  (1px hover, 2px selected, as before); the toolbar is a fully rounded pill with a hairline border
  and small shadow; Remove is red; every control has a tooltip.
- 15 Add section (`add-picker*.tsx`, `add-section-popover.tsx`, `add-section-anchored.tsx`):
  40rem x 30rem, 2rem rows with the small section glyph (the row thumbnails are gone), group names
  semibold with a chevron on the right, the hovered row grey, Generate with AI · Soon as a plain
  row at the foot, the right half on grey with the picture, name, help, styles and a dark Add
  section button.
- 16 Add block: 17rem popover under the Add block row; search, Blocks | Apps, every group open
  under a small grey label, no preview (`add-block-preview.tsx` deleted).
- 18 Link field (`link-picker.tsx`): empty it reads "Paste a link or search" with the link glyph;
  the drop list opens under the field at its width; "Browse" heading only when Recent shows.
- 19 Keyboard shortcuts (`shortcut-list.tsx`, `lib/customize-shortcuts.ts`): General, Editing,
  View split by lines, each key in its own grey key cap; same list in the Help panel.
- 20 Publish confirm (`publish-theme-dialog.tsx`): "Publish Blocks?", one line naming the theme
  that stops being live and that it can be published again ("Unsaved changes are saved first."
  added when dirty), Cancel and Publish. The before/after card, domain and Version history line
  are gone (also in the theme library).
- 21 Leave with unsaved changes (`editor-leave-dialog.tsx`, `lib/leaving-href.ts` now shared
  with `LeaveGuard`): a link out of the editor asks "You have unsaved changes" with Discard and
  leave, Keep editing, Save and leave.
- 22 Phone preview (`phone-body.tsx`): a soft light rim with rounded corners (no dark bezel or
  island) and a "Phone · 390 px" caption under it.

Deviations (left out or kept, and why):

- 11: Products, Collections, Pages and Blog posts do not open a side list of real items; the
  existing resource picker beside the page picker still chooses the item. "All collections" and
  "Password page" are not template kinds we have.
- 12: "Edit default theme content" and "Get support" have no backend, so they are left out. The
  footer keeps the theme's name with Live and last saved; there is no theme version or maker to
  show. Our extra items (Audit, Full view, scripts, light/dark, Rename, Duplicate) stay as a
  second and third group rather than being dropped.
- 13: Save and Discard rows show only with unsaved changes (menus show only valid actions).
- 17 Image picker: no change. The shared admin "Select file" dialog already has search, Upload,
  a 5-column grid newest first, a ring on the ticked picture, Cancel and Done and drop to upload;
  it is used across the admin, so its filters, sort, folders and wide size stay. "Explore free
  images" has no backend.
- 21: closing or reloading the tab still shows the browser's own "Leave site?" box; browsers do
  not allow a page's own dialog there. The body says "Save them before you leave, or discard
  them" rather than "or they will be lost": page edits are kept as a server draft.
- 22: the device switch keeps Desktop, Tablet and Phone (Tablet is an existing feature). The
  rotate button is left out: the editor has no landscape preview.
- Pre-existing: two tests in `add-section-imported.test.tsx` fail on dev before this batch too
  (the imported group is not the one opened first).

Batch 4 fixes after the owner's check (dark admin, Blocks theme):

- 14: the outline is two-tone so it shows on any section colour in either admin mode: dark
  neutral (#171717) with a 1px white ring just inside it (inset shadow under the outline), 2px
  selected and 1px hover. The name tag is dark with white words and a thin white ring. Same on
  the real-store overlay.
- 12: the ⋯ menu grows to the window height less 1rem (`--available-height`), so it scrolls only
  on very short screens.
- 12: every row has an icon, so the labels line up: Audit this page (shield check) and Real store
  page (store) got one. In the Save menu, "Make this theme live" already sits in Publish's text
  column, under the word.

## Batch 5 (frames 23 to 31)

Built from the Ours frames in Figma section 1289:11813. Restyle and reorganise only; no server
or DB change.

- 23 Version history (`version-history-panel.tsx`): rows grouped under day headings (Today,
  12 Dec). Each row shows the time, who, what changed, and its Saved / Published / Live tag on the
  right; there are no avatars. Preview and Restore (both outline) show on hover and stay on the
  picked row. The Now row reads "Current draft · <me>" and "Unsaved changes". Adds
  `formatTime` in `lib/format-date.ts`.
- 24 Pages panel (`template-list.tsx` fill mode, `pages-panel.tsx`): "Templates" heading. A kind
  with alternates shows "N templates" and a chevron that folds them. The open page's kind starts
  open, and a search shows every alternate. The open page is the filled near-black row. New page
  is a plain ghost button. The alternate's ⋯ menu got icons (Pencil, Copy, red Trash).
- 25 Build with AI (`ai-panel.tsx`): "Asking about: <block>" with a × and three quick asks on
  top. The empty state shows the AI glyph, the bold question, then plain suggestion rows:
  "Build a section" (opens the describe box), then two prompts. The prompt box is pinned at the
  foot with "Uses AI credits" under it.
- 26 Page settings (`home-page-settings.tsx`): the URL handle shows the domain as a grey prefix.
  "Search engine listing" is a heading with the Google preview card first, then SEO title and
  description with "31 / 70" counts. The social image is a label over a picture tile with
  Change. Save and Discard are always pinned at the foot and are disabled until something
  changes.
- 27 Help (`help-panel.tsx`, `customize-rail.tsx`): the ? opens a 16rem popover, not a left
  panel. It lists Keyboard shortcuts (opens the ? dialog), Editor guide and Get support
  (WhatsApp, as the apps' help rows), then "What's new" with dots. `'help'` left `RailPanel`.
- 28 Command bar (`command-bar.tsx`): 36rem wide, plain grey hints on the right, and a grey foot
  with Kbd chips ("↑↓ to move, Enter to run, Esc to close").
- 29 Audit (`audit-panel.tsx`): a help line and a bold count, then rows split by lines. Each row
  has an amber warning icon, what's wrong, its section, how to fix it, and an outline Fix button
  that selects the block (or opens Theme settings).
- 30 Sections list (`LAYER_DROP_LINE` in `lib/customize-chrome.ts`): the landing slot is a 2px
  line in the text colour with a hollow dot, not the kit's blue dashed tile, so it shows in light
  and dark admin. `SortableListItem` now sets `data-dragging` on the slot; other sortables are
  unchanged. Hidden rows keep a grey name without the strike-through, and the crossed eye stays.
- 31 Media (`media-panel.tsx`): the "Soon" placeholder is gone. The panel has Upload in its head
  (the shared upload queue), a search, and a 2-column grid of the store's images with names, from
  `api.media.list`. A picture opens its Files page in a new tab.
- Fix: `use-add-picker.ts` now marks the imported theme's own group as the one opened first, so
  the two `add-section-imported.test.tsx` tests pass. The library group stays folded under it.

Deviations:

- 23: the Now row says "Unsaved changes" without the page name. The preview bar keeps its spot
  at the bottom of the canvas (it already had the frame's words and Back to draft); the top bar
  still says "Viewing an old version".
- 24: "Your pages" with Live / Draft per page is left out. The editor lists templates, not
  Online store pages, and has no page status. Alternates stay as indented rows under their kind.
- 25: "Ask for changes…" is the shared assistant composer's own placeholder, which is left as it
  is because the admin AI bar shares it.
- 26: visibility stays the existing Published / Password switch, and it covers the whole store.
- 27: "unread" has no backend, so the newest item's dot is dark and the rest are grey.
- 30: "Can't go here" is left out. Each Layers list sorts only within its own group or slot, so
  a drop is never refused. The lifted row keeps the kit's overlay (shadow, slight scale).
- 31: dragging a picture onto an image setting or the canvas is not built, because neither takes
  a drop yet. Only images are listed (the newest 42, the rest by search).

## Simpler rail (owner, 14 Dec, after batch 5)

The left icon bar now matches Shopify's: only Sections (Layers), Theme settings and App embeds.

- The "+ Add" icon is gone. Add section stays in the Layers list and on the canvas. The `/` key
  and Ctrl K's Add section open the Add popover under the switcher (`data-rail`): after the
  selected section, or at the end of the page.
- The Pages icon and panel are gone (`pages-panel.tsx` deleted, `TemplateList` lost its `fill`
  mode, so the frame 24 folding and filled row went with it). The top-bar page picker already
  had New page and each alternate's Rename / Duplicate / Delete, so nothing had to move.
- The Media icon and panel are gone (`media-panel.tsx` and its test deleted). Pictures are picked
  through each image setting's Select.
- Page settings is a row in the ⋯ menu (Settings icon). It opens the same left view.
- Help left the rail (`help-panel.tsx` deleted). The ⋯ menu now has Page settings, Keyboard
  shortcuts, What's new (Megaphone, opens `whats-new-dialog.tsx`), Help docs and Get support
  (link icon, WhatsApp; `editorSupportUrl` in `customize-rail.tsx`).
- Build with AI is a small ghost button, sparkle and "AI", left of ⋯. It opens the same AI panel.
- Ctrl K adds Page settings, Build with AI and Audit this page under Go to, and What's new, Help
  docs and Get support under Do. Pages are still listed there.
- `RailPanel` is now sections, ai, theme, settings, apps and audit. `EditorTools` gained
  `openWhatsNew`. The rail's unused copy (add, pages, media, settings, help), the Media panel's
  copy, `panels.pages`, `help.shortcuts`, `help.guide` and the Pages-panel template copy were
  removed, in English and Hindi.


## Batch 6 (frames 32 to 41)

- 32 Colour picker (`colour-picker.tsx`, HSV helpers in `lib/customize-colour.ts`): every editor
  swatch (scheme rows, imported settings, app embeds, a block's colour override) opens a 15rem
  popover: saturation square, hue strip (arrow keys work, Shift for big steps), the code box,
  and "Theme colours", the colours the theme's schemes use, as dots.
- 33 Font picker (`themes/font-picker.tsx`): heading and body font open a 17rem popover with a
  search, "In this theme" (the two fonts in use) and "All fonts", each name in its own face,
  a check on the chosen one.
- 34 Scheme editor (`scheme-editor.tsx`): ‹ back and the name; ⋯ has Rename, Duplicate, Use on
  light / dark pages and a red Delete scheme. The preview tile shows "Aa" and two buttons in the
  scheme's colours; the rows follow the frame's order.
- 35 Toasts (`components/layout/editor-toaster.tsx`, in the `(editor)` layout): one dark style,
  bottom centre above the canvas pill, 3 s. Undo / Try again are underlined links. Errors are red
  and alone show ×. A failed save stays until closed. "Hero removed · Undo" lost its extra line.
- 36 Empty template (`empty-template.tsx`, `canvas-empty-template.tsx`): a dashed box with Add
  section (Add popover at the top of the template) and Build with AI, in the Layers Template
  group and on the canvas between header and footer (edit mode only).
- 37 Loading (`editor-loading.tsx`): three rail icons, the Layers rows (2rem) with short label
  bars, a grey page with a soft pulse, no spinner. After 10 s: "Still loading… Reload".
- 38 Create template (`create-template-dialog.tsx`): "Create a product template", Name with
  "Saved as product.preorder", Based on (default or the kind's alternates, which the dialog now
  gets as `alternates`), and where to pick it afterwards.
- 39 Rename / Delete template (`template-manager-dialogs.tsx`): who moves sits on its own line;
  Delete is titled "Delete product.preorder?", says who goes back to the default template and
  that it can't be undone, red "Delete".
- 40 Full view: a top-bar button next to zoom; the pill reads "Full view", the Preview / Edit
  click mode, then "Show panels \".
- 41 Inline text: edited text gets a dark ring with a white gap; the canvas text bar is Bold,
  Italic, Link and Rewrite. Rewrite opens the AI panel on the block and sends "Rewrite the text"
  at once (`AskAiRequest.ask`).

Deviations:

- 32: opacity (the "100 %" box) is left out. Theme colours are stored as `#RRGGBB` only.
- 33: the Weight select under the list is left out. The theme has no font weight setting.
- 34: Delete is offered only when the scheme is not a page default and no section on the open
  page uses it. Other pages are not checked (only the open page is loaded); a section left on a
  deleted scheme falls back to the page's default colours. The eight colours keep their names
  (Accent, Cards and panels too) since they are what the theme stores.
- 35: toasts are a fixed 22rem wide, not sized to their text. The style covers all three
  full-screen editors (theme, theme code, checkout), as they share the layout.
- 38: the Template type select shows only when Create template was opened without a kind.
- 40: the Preview / Edit switch stays in the pill, so editing in full view still works. Esc
  still leaves full view too.
- 41: the text bar stays in the block's toolbar (where batch 1 put Puck's text menu), not a
  second bar over the text. Underline and Clear formatting moved to the right panel's menu
  only (Ctrl U still works on the canvas).
