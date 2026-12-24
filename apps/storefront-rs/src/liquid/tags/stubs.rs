//! Shopify tags not ported yet. They parse exactly like the real ones (so a section still
//! renders around them) and record a stub hit. Block stubs render their body without the
//! wrapper or objects the real tag adds; the others render nothing.
//! Source of truth: `packages/core/src/theme-import/engine.ts` (FormTag, PaginateTag,
//! SectionTag, SectionsTag, ContentForTag). See `liquid/TODO.md`.

use crate::liquid::context::Context;
use crate::liquid::engine::{render_nodes, Emitter, Engine, Node, Stop, TagNode};
use crate::liquid::error::{Error, Result};

struct BlockStub {
    key: &'static str,
    body: Vec<Node>,
}

impl TagNode for BlockStub {
    fn render(&self, ctx: &mut Context, out: &mut Emitter) -> Result<()> {
        ctx.hit_stub(self.key);
        render_nodes(&self.body, ctx, out)
    }
}

struct InlineStub(&'static str);

impl TagNode for InlineStub {
    fn render(&self, ctx: &mut Context, _: &mut Emitter) -> Result<()> {
        ctx.hit_stub(self.0);
        Ok(())
    }
}

/// Shopify tags still to port: (name, end tag for block tags).
pub const SHOPIFY_TAGS: &[(&str, Option<&str>)] = &[
    ("form", Some("endform")),
    ("paginate", Some("endpaginate")),
    ("section", None),
    ("sections", None),
    ("content_for", None),
];

pub fn register(e: &mut Engine) {
    for (name, end) in SHOPIFY_TAGS {
        let key: &'static str = Box::leak(format!("tag:{name}").into_boxed_str());
        match end {
            Some(end) => {
                let end: &'static str = end;
                e.register_tag(name, move |t, rest, p| {
                    let (body, stop) = p.parse_until(rest, &[end])?;
                    if let Stop::End = stop {
                        return Err(Error::parse(format!("tag {} not closed", t.text())));
                    }
                    Ok(Box::new(BlockStub { key, body }) as Box<dyn TagNode>)
                });
            }
            None => e.register_tag(name, move |_, _, _| Ok(Box::new(InlineStub(key)) as Box<dyn TagNode>)),
        }
    }
}
