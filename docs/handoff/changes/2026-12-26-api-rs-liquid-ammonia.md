# api-rs: Liquid theme code and HTML sanitising (liquid + ammonia crates)

- New crates (owner OK 26 Dec 2026): `liquid`, `liquid-core`, `liquid-lib` (stdlib), `ammonia` in
  `apps/api-rs/Cargo.toml`.
- Answered from Rust (`procs/kit_writes_liquid.rs`, routed in `kit_routes_writes.rs`,
  `online_store.write`): `themes.code.save`, `themes.code.create`, `themes.code.publish`,
  `themes.code.publishAll`, `themes.customSections.save`, `themes.import.saveSettings`.
  Activity rows as TS. publish/publishAll add the theme convert job after commit (TS adds it in
  the call); the screenshot job is skipped because TS's never reaches Redis (':' in its job id).
- `procs/liquid_check.rs`: exact ports of `checkJson`, `checkCss`, `checkLiquid`, `checkCode`,
  `withoutSchema` (UTF-16 positions, same messages). The LiquidJS parse runs as the `liquid`
  crate with LiquidJS's built-in tags plus our Shopify tags (`section(s)`, `content_for`, `layout`,
  `commerce_script_nonce`, `form`, `paginate`, `style`, `stylesheet`, `javascript`, `schema`, `doc`)
  and any filter name. The crate reads it → saved here. The crate refuses → TS answers (its message
  is LiquidJS's). Not proven: a file the crate reads that LiquidJS refuses; the cases found are
  guarded (quoted render names holding Liquid, nesting deeper than 100, Object.prototype tag names).
- `procs/embed_clean.rs`: `sanitizeEmbedHtml` as a fixed-point check. ammonia is set with the same
  tags, attributes, schemes (`img` https only, no protocol-relative) and `img` loading/decoding;
  the HTML is kept only when ammonia's output (void tags written ` />` like sanitize-html) is the
  input itself. Anything else hands back: TS runs sanitize-html.
- Hands back (before any write): native themes' template saves and alternate templates (their
  JSON problems are answered here), Liquid the crate refuses, Custom HTML that would change,
  entities other than `&amp; &lt; &gt; &quot;`, `<`/`>` inside attribute values, empty attributes
  other than `alt`, iframes, Custom HTML over 20,000 characters, publishAll drafts with `$source` /
  `$loop`, imported publish with no BullMQ, array-index or `__proto__` keys, numbers JS prints
  differently, a `settings_schema.json` serde cannot read, schema shapes that make TS throw.
- Not ported: `themes.import.editor`, `themes.import.head`, `themes.import.render` (full Shopify
  Liquid render with drops and filters: LiquidJS's output can't be matched byte for byte),
  `themes.import.shopify` (zip unpack, media downloads, convert), `themes.download` (fflate zip,
  bytes differ by deflate and mtime), `themes.checkNeeds` (no Liquid/HTML part, needs app catalogue
  and binding checks first), `themes.proposeSection` (needs `@commerce/ai` section schema,
  instructions and clamp ported).
- Zod programs `zod/in_lq_code_save.json`, `in_lq_code_create.json`, `in_lq_theme_id.json`,
  `in_lq_custom_save.json`, `in_lq_save_settings.json` are hand-written. Regenerate:
  `cd packages/api && bun --no-env-file ../../apps/api-rs/tools/zod_input.ts themes.code.save=lq_code_save themes.code.create=lq_code_create themes.code.publish=lq_theme_id themes.customSections.save=lq_custom_save themes.import.saveSettings=lq_save_settings`.
- Sweep: `PW_ONLY=themes2` in `apps/api-rs/tools/parity_writes.ts`: 41/41 match, answers 35/35,
  DB diff 41/41. The harness now gives TS the `{themes}-convert` queue (`queuesOn.themeConvert`)
  and masks new v4 custom-section ids (`<random>`); a publish whose draft holds Liquid the crate
  refuses hands back (TS answers), same as saving that file. Building exposed one Rust compile
  error (non-exhaustive `options` match in `kit_writes_liquid.rs`), fixed.
