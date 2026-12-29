//! Links in a subfolder market (`/ae`), as the Next storefront keeps a shopper there:
//! - the imported theme's own HTML (the layout's head, before-header and after-footer parts) gets
//!   every same-site `href` and `action` moved under the prefix on the server
//!   (`apps/storefront/src/lib/liquid-market-links.ts`, `withMarketPrefix`), only while the page
//!   has a Liquid market (`scope.market.market?.prefix`);
//! - our own blocks write store paths (`/products/x`), and a small script moves each same-site
//!   link and form under the prefix after load, as they appear, and every address the page pushes
//!   (`components/markets/market-links.tsx`, `MarketLinks`).

/// Paths that are the same in every market: our endpoints, assets and the app's own files.
const SHARED: [&str; 7] = ["/theme-actions", "/cdn", "/_next", "/api", "/assets", "/files", "/favicon"];

/// `marketHref`: `path` under `prefix`, unless it is shared by every market or already there.
pub fn market_href(path: &str, prefix: &str) -> String {
    if prefix.is_empty() || prefix == "/" || !path.starts_with('/') || path.starts_with("//") {
        return path.to_string();
    }
    if path == prefix || path.starts_with(&format!("{prefix}/")) || path.starts_with(&format!("{prefix}?")) {
        return path.to_string();
    }
    if SHARED.iter().any(|p| path == *p || path.starts_with(&format!("{p}/"))) {
        return path.to_string();
    }
    if path == "/" {
        prefix.to_string()
    } else {
        format!("{prefix}{path}")
    }
}

/// `withMarketPrefix`: `html` with every same-site `href` and `action` under `prefix`
/// (`/\b(href|action)=(["'])(\/(?!\/)[^"']*)\2/g`); unchanged without one.
pub fn with_market_prefix(html: &str, prefix: &str) -> String {
    if prefix.is_empty() || prefix == "/" {
        return html.to_string();
    }
    let b = html.as_bytes();
    let word = |c: u8| c.is_ascii_alphanumeric() || c == b'_';
    let mut out = String::with_capacity(html.len() + 64);
    let mut done = 0;
    let mut i = 0;
    while i < b.len() {
        let attr = if b[i..].starts_with(b"href=") {
            5
        } else if b[i..].starts_with(b"action=") {
            7
        } else {
            i += 1;
            continue;
        };
        // `\b` before the name: the start, or a non-word character before it.
        if i > 0 && word(b[i - 1]) {
            i += 1;
            continue;
        }
        let q = i + attr;
        let Some(&quote) = b.get(q).filter(|c| **c == b'"' || **c == b'\'') else {
            i += 1;
            continue;
        };
        let start = q + 1;
        let end = b[start..].iter().position(|c| *c == b'"' || *c == b'\'').map(|n| start + n);
        let ok = end.is_some_and(|e| b[e] == quote) && b.get(start) == Some(&b'/') && b.get(start + 1) != Some(&b'/');
        if !ok {
            i += 1;
            continue;
        }
        let end = end.unwrap();
        out.push_str(&html[done..start]);
        out.push_str(&market_href(&html[start..end], prefix));
        done = end;
        i = end + 1;
    }
    out.push_str(&html[done..]);
    out
}

/// `MarketLinks`' work as a plain script body (no tag): the prefix as a JSON string.
pub fn script(prefix: &str) -> String {
    let p = serde_json::to_string(prefix).unwrap_or_else(|_| "\"\"".into());
    SCRIPT.replace("__PREFIX__", &p)
}

const SCRIPT: &str = r#"(()=>{const P=__PREFIX__,S=['/theme-actions','/cdn','/_next','/api','/assets','/files','/favicon'],L='a[href^="/"], form[action^="/"]';if(!P||P==='/')return;const h=p=>{if(!p.startsWith('/')||p.startsWith('//'))return p;if(p===P||p.startsWith(P+'/')||p.startsWith(P+'?'))return p;if(S.some(s=>p===s||p.startsWith(s+'/')))return p;return p==='/'?P:P+p};const one=e=>{const a=e.tagName==='FORM'?'action':'href',v=e.getAttribute(a);if(!v)return;const n=h(v);if(n!==v)e.setAttribute(a,n)};const all=r=>{if(r instanceof Element&&r.matches(L))one(r);for(const e of r.querySelectorAll(L))one(e)};const u=x=>{if(x==null)return x;const q=new URL(x,location.href);if(q.origin!==location.origin)return x;return h(q.pathname+q.search+q.hash)};all(document);new MutationObserver(cs=>{for(const c of cs){if(c.type==='attributes'){if(c.target instanceof Element)one(c.target);continue}for(const n of c.addedNodes)if(n instanceof Element)all(n)}}).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['href','action']});const ps=history.pushState,rs=history.replaceState;history.pushState=function(s,t,x){return ps.call(this,s,t,u(x))};history.replaceState=function(s,t,x){return rs.call(this,s,t,u(x))}})()"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn moves_own_paths_under_the_prefix() {
        assert_eq!(market_href("/products/x", "/ae"), "/ae/products/x");
        assert_eq!(market_href("/", "/ae"), "/ae");
        assert_eq!(market_href("/ae", "/ae"), "/ae");
        assert_eq!(market_href("/ae/cart", "/ae"), "/ae/cart");
        assert_eq!(market_href("/ae?x=1", "/ae"), "/ae?x=1");
        assert_eq!(market_href("/aex", "/ae"), "/ae/aex");
        assert_eq!(market_href("/cdn/shop/x.png", "/ae"), "/cdn/shop/x.png");
        assert_eq!(market_href("/theme-actions/cart", "/ae"), "/theme-actions/cart");
        assert_eq!(market_href("/assetsx", "/ae"), "/ae/assetsx");
        assert_eq!(market_href("//cdn.example.com/a", "/ae"), "//cdn.example.com/a");
        assert_eq!(market_href("https://x.com/a", "/ae"), "https://x.com/a");
        assert_eq!(market_href("/products/x", ""), "/products/x");
    }

    #[test]
    fn rewrites_html_like_the_regex() {
        let html = r#"<a href="/collections/all">a</a><form action='/cart' method="post"><link href="/cdn/x.css"><a data-href="/x">b</a><a xhref="/y">c</a><a href="/q'x">d</a><a href="//e.com/">e</a><a href=/bare>f</a>"#;
        assert_eq!(
            with_market_prefix(html, "/ae"),
            r#"<a href="/ae/collections/all">a</a><form action='/ae/cart' method="post"><link href="/cdn/x.css"><a data-href="/ae/x">b</a><a xhref="/y">c</a><a href="/q'x">d</a><a href="//e.com/">e</a><a href=/bare>f</a>"#
        );
        assert_eq!(with_market_prefix(html, ""), html);
    }

    #[test]
    fn script_carries_the_prefix() {
        assert!(script("/ae").starts_with("(()=>{const P=\"/ae\","));
    }
}
