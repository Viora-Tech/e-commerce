/**
 * SOURCE OF TRUTH KEYWORDS: Japanese fallback font, Noto Sans JP, font subset by page text
 * WHAT:  A theme's late-loaded Google Fonts stylesheet for a Japanese, Chinese or Korean family
 *        asks only for the characters this page draws (Google's `text=`), not the whole family.
 * WHY:   The list of such a family's files is 340 KB (89 KB compressed): 120 pieces for each
 *        weight. Waimers names Noto Sans JP behind its Latin font for a handful of characters
 *        (羽 in a product name, the stars of a rating), so every page carried that list and two or
 *        three of the pieces, some 130 KB for under 10 KB of glyphs.
 * HOW:   `lib/liquid-defer.ts` keeps the address in `SCRIPT_FONT_ATTR` instead of `href`. Once
 *        React has hydrated (when the sheet used to be switched on) this script reads the page's
 *        text and links the same family and weights for it: one sheet for plain Latin, which the
 *        browser fetches a font for only where the family is the first choice, one for symbols
 *        that themes write in CSS `content`, plus whatever the page itself holds. Text that comes
 *        later (a drawer, search results, typing) asks for its own new characters. A page with
 *        more than `FULL_FAMILY_FROM` different ones, a shop written in Japanese, gets the whole
 *        family as before.
 * Same font files, weights and glyph shapes either way, so nothing looks different.
 */

/** Holds the full stylesheet's address on the parked `<link>`. */
export const SCRIPT_FONT_ATTR = 'data-theme-script-font'

/** Past this many different characters the pieces of the whole family are the better deal. */
export const FULL_FAMILY_FROM = 150

const SCRIPT_FAMILY =
  /^(?:Noto (?:Sans|Serif) (?:JP|KR|SC|TC|HK)|IBM Plex Sans (?:JP|KR)|M PLUS (?:Rounded )?1[pc]?|Zen (?:Kaku|Maru) Gothic(?: New| Antique)?|Nanum (?:Gothic|Myeongjo)|Sawarabi (?:Gothic|Mincho))$/

/**
 * Whether `href` is a Google Fonts stylesheet for such families alone. One that also asks for a
 * Latin family, or already names its text, is left as the theme wrote it.
 */
export function isScriptFontSheet(href: string): boolean {
  if (!href.startsWith('https://fonts.googleapis.com/css')) return false
  let query: URLSearchParams
  try {
    query = new URL(href.replace(/&amp;/g, '&')).searchParams
  } catch {
    return false
  }
  if (query.has('text')) return false
  const families = query.getAll('family').flatMap((f) => f.split('|'))
  return (
    families.length > 0 && families.every((f) => SCRIPT_FAMILY.test((f.split(':')[0] ?? '').trim()))
  )
}

/** Symbols a theme may write in CSS (`content: '✓'`), where the page's text does not show them. */
const SYMBOLS = '–—‘’“”„•…‹›€₹™←↑→↓↗↘−×÷■□▲△▴▶▸►▼▽▾◀◂◆◇○●★☆♡♥♪✓✔✕✖✗✦✧❤、。「」『』【】・ー〜'

export const SCRIPT_FONT_SCRIPT = `(function () {
  if (window.__commerceScriptFonts) return;
  var ATTR = '${SCRIPT_FONT_ATTR}';
  // Characters such a family may have: not Latin, right-to-left, Indic or emoji ones.
  var WIDE = /[\\u0250-\\u058f\\u2000-\\ufdcf\\ufe10-\\uffef\\u{20000}-\\u{3ffff}]/gu;
  window.__commerceScriptFonts = function () {
    var addresses = Array.prototype.map.call(document.querySelectorAll('link[' + ATTR + ']'), function (parked) {
      var address = parked.getAttribute(ATTR);
      parked.removeAttribute(ATTR);
      return address;
    });
    if (!addresses.length) return;
    var asked = new Set(), fresh = new Set(), timer = 0, watch = null;
    function link(text) {
      addresses.forEach(function (address) {
        var sheet = document.createElement('link');
        sheet.rel = 'stylesheet';
        sheet.href = address + (text ? '&text=' + encodeURIComponent(text) : '');
        document.head.appendChild(sheet);
      });
    }
    function read(text) {
      var found = text && text.match(WIDE);
      if (found) found.forEach(function (c) { if (!asked.has(c)) { asked.add(c); fresh.add(c); } });
    }
    function ask() {
      timer = 0;
      if (!fresh.size) return;
      if (asked.size > ${FULL_FAMILY_FROM}) {
        if (watch) watch.disconnect();
        document.removeEventListener('input', typed, true);
        link('');
      } else link(Array.from(fresh).sort().join(''));
      fresh.clear();
    }
    function soon() { if (fresh.size && !timer) timer = setTimeout(ask, 50); }
    function typed(e) { read(e.target && e.target.value); soon(); }
    function walk(root) {
      if (root.nodeType === 3) { read(root.data); return; }
      if (root.nodeType !== 1 || /^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT)$/.test(root.nodeName)) return;
      var text = document.createTreeWalker(root, 4), node;
      while ((node = text.nextNode())) {
        if (!/^(SCRIPT|STYLE|NOSCRIPT)$/.test(node.parentNode.nodeName)) read(node.data);
      }
      if (root.placeholder) read(root.placeholder);
      Array.prototype.forEach.call(root.querySelectorAll('[placeholder],input[value]'), function (el) {
        read(el.placeholder); read(el.value);
      });
    }
    read(${JSON.stringify(SYMBOLS)});
    walk(document.body);
    if (asked.size <= ${FULL_FAMILY_FROM}) {
      var latin = '';
      for (var i = 32; i < 256; i++) if (i < 127 || i > 160) latin += String.fromCharCode(i);
      link(latin);
      watch = new MutationObserver(function (changes) {
        changes.forEach(function (change) {
          if (change.type === 'characterData') read(change.target.data);
          else Array.prototype.forEach.call(change.addedNodes, walk);
        });
        soon();
      });
      watch.observe(document.body, { childList: true, characterData: true, subtree: true });
      document.addEventListener('input', typed, true);
    }
    ask();
  };
})();`
