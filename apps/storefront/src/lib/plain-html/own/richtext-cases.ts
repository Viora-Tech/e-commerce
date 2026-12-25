/** Rich text bodies covering every node type (`richtext.test.ts`; Rust's `own/richtext.rs` test reads the generated JSON). */
const t = (text: string, format = 0) => ({ type: 'text', text, format })
const p = (...children: unknown[]) => ({ type: 'paragraph', children })
const doc = (...children: unknown[]) => ({ root: { type: 'root', children } })

/** Every node type the editor writes, with the attributes that change the markup. */
export const RICHTEXT_CASES: unknown[] = [
  doc(p(t('Hello & "you" <b>'), t(' bold', 1), t(' all', 127))),
  doc(p(), { type: 'paragraph', format: 'center', indent: 2, children: [t('x')] }),
  doc({ type: 'paragraph', format: 3, children: [t('right')] }, { type: 'paragraph', format: 'bogus', children: [] }),
  doc({ type: 'heading', tag: 'h3', children: [t('Head')] }, { type: 'heading', tag: 'h9', children: [t('H2')] }),
  doc({ type: 'quote', children: [t("It's")] }, p(t('a'), { type: 'linebreak' }, { type: 'tab' }, t('b'))),
  doc(
    p(
      { type: 'link', url: 'https://x.com/?a=1&b=2', target: '_blank', children: [t('l')] },
      { type: 'autolink', url: 'javascript:alert(1)', children: [t('bad')] },
      { type: 'link', url: '/pages/a', children: [t('rel')] },
    ),
  ),
  doc(
    { type: 'list', listType: 'number', start: 3, children: [{ type: 'listitem', value: 3, children: [t('three')] }] },
    { type: 'list', listType: 'bullet', start: 1, children: [{ type: 'listitem', value: 1, children: [t('one')] }, { type: 'listitem', children: [{ type: 'list', listType: 'bullet', children: [{ type: 'listitem', children: [t('deep')] }] }] }] },
    { type: 'list', listType: 'check', children: [{ type: 'listitem', checked: true, children: [t('done')] }, { type: 'listitem', checked: false, children: [t('todo')] }] },
  ),
  doc({ type: 'horizontalrule' }, {
    type: 'table',
    children: [
      { type: 'tablerow', children: [{ type: 'tablecell', headerState: 1, colSpan: 2, children: [p(t('H'))] }] },
      { type: 'tablerow', children: [{ type: 'tablecell', headerState: 0, rowSpan: 2, backgroundColor: '#fee', children: [p(t('c'))] }, { type: 'tablecell', backgroundColor: 'url(x)', children: [] }] },
    ],
  }),
  doc({ type: 'code', language: 'js', children: [{ type: 'code-highlight', text: 'let', highlightType: 'keyword' }, { type: 'code-highlight', text: ' a < b' }, { type: 'linebreak' }] }),
  doc(p({ type: 'mark', children: [t('hi')] }), p({ type: 'image', src: 'https://cdn.x/a.png', altText: 'A "pic"', width: 640, showCaption: true }), p({ type: 'image', src: 'data:x', altText: '' })),
  doc(p({ type: 'youtube', videoID: 'dQw4w9WgXcQ' }), p({ type: 'youtube', videoID: 'x' })),
  doc({ type: 'collapsible-container', open: true, children: [{ type: 'collapsible-title', children: [t('More')] }, { type: 'collapsible-content', children: [p(t('inside'))] }] }, { type: 'collapsible-container', children: [] }),
  doc({ type: 'mystery', children: [t('x')] }, p({ type: 'mystery' }), p(t(''))),
  'Plain line one\nLine <two> & three\n\nfour',
  doc(),
]
