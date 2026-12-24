/**
 * Image and media filter cases for engine parity (`image_url`, `img_url`, `image_tag`,
 * `placeholder_svg_tag`, `video_tag`, `media_tag`, external videos), with real image and video
 * drops. A value `{ __drop: 'image', ...LiquidImageData }` becomes an `ImageDrop` and
 * `{ __drop: 'video', url, mobileUrl, poster }` a `VideoDrop`, on both sides
 * (`reviveMedia` here, `drops::image::revive_media` in Rust).
 */
import { ImageDrop, VideoDrop } from '../../../../packages/core/src/theme-import/drops'
import type { Case, Corpus } from './theme-cases'

/**
 * Turns `__drop` markers into drops, all the way down. An object reached twice comes back as one
 * object (memo), like `structuredClone` and like real drops: `product.variants[0]` and
 * `product.selected_or_first_available_variant` are the same `VariantDrop`, so `==` (identity in
 * LiquidJS) is true. Rebuilding each reference apart made that `==` false, which no real page sees.
 */
export function reviveMedia<T>(value: T, memo = new Map<object, unknown>()): T {
  if (!value || typeof value !== 'object' || value instanceof ImageDrop || value instanceof VideoDrop) return value
  if (memo.has(value)) return memo.get(value) as T
  if (Array.isArray(value)) {
    const out: unknown[] = []
    memo.set(value, out)
    for (const v of value) out.push(reviveMedia(v, memo))
    return out as T
  }
  const o = value as Record<string, unknown>
  let out: unknown
  if (o.__drop === 'image') out = typeof o.url === 'string' && o.url ? new ImageDrop(o as never) : null
  else if (o.__drop === 'video')
    out = new VideoDrop({
      url: String(o.url ?? ''),
      mobileUrl: typeof o.mobileUrl === 'string' ? o.mobileUrl : null,
      poster: o.poster && typeof o.poster === 'object' && (o.poster as { url?: unknown }).url ? (o.poster as never) : null,
    })
  else {
    const rec: Record<string, unknown> = {}
    memo.set(value, rec)
    for (const [k, v] of Object.entries(o)) rec[k] = reviveMedia(v, memo)
    return rec as T
  }
  memo.set(value, out)
  return out as T
}

const copies = (base: string, widths: number[]) =>
  Object.fromEntries(widths.map((w) => [String(w), { webp: `${base}-w${w}.webp`, avif: `${base}-w${w}.avif` }]))

const img = {
  __drop: 'image',
  url: '/s/media/hero.jpg',
  alt: 'Hero "quoted" <b> & more',
  width: 1200,
  height: 800,
  id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  variants: copies('/s/media/hero', [960, 320, 640]),
}
const small = { __drop: 'image', url: '/s/media/sq.png', width: 500, height: 500, variants: copies('/s/media/sq', [320, 640]) }
const bare = { __drop: 'image', url: '/files/plain.jpg' }
const tall = { __drop: 'image', url: '/s/media/tall.jpg', alt: 'Tall', width: 600, height: 1800, id: 'not-a-uuid', variants: copies('/s/media/tall', [160, 480]) }
const video = { __drop: 'video', url: '/s/media/clip.mp4', mobileUrl: '/s/media/clip-720.mp4', poster: img }
const videoOne = { __drop: 'video', url: '/s/media/one.mp4' }

const env = {
  img,
  small,
  bare,
  tall,
  video,
  video_one: videoOne,
  no_image: null,
  product: { title: 'Mouse', featured_image: img, images: [img, small] },
  variant: { image: tall },
  card: { featured_image: { src: '/files/nested.jpg', alt: 'Nested' } },
  plain_image: { src: '/files/p.jpg', alt: 'Plain', width: 800, height: 400 },
  url_string: '/files/direct.jpg',
  yt: { host: 'youtube', external_id: 'dQw4w9WgXcQ', media_type: 'external_video' },
  vimeo: { host: 'vimeo', external_id: 12345 },
  no_id: { host: 'vimeo', external_id: '' },
  plain_video: {
    media_type: 'video',
    sources: [
      { url: '/v/hd.mp4', mime_type: 'video/mp4', height: 1080 },
      { url: '/v/x.m3u8', mime_type: 'application/x-mpegURL', height: 720 },
      { url: '/v/sd.mp4', height: 480 },
    ],
    preview_image: { src: '/v/poster.jpg' },
  },
  bad_sources: { sources: 'nope' },
  url_only_video: { url: '/v/only.mp4' },
  w: 300,
  label: 'Shoes & "Bags"',
}

const raw: [string, string][] = [
  // image_url
  ['url-drop-no-args', '{{ img | image_url }}'],
  ['url-drop-widths', '{{ img | image_url: width: 100 }}|{{ img | image_url: width: 320 }}|{{ img | image_url: width: 321 }}|{{ img | image_url: width: 961 }}|{{ img | image_url: width: 5000 }}'],
  ['url-small-past-largest', '{{ small | image_url: width: 900 }}|{{ small | image_url }}'],
  ['url-height-only', '{{ img | image_url: height: 200 }}|{{ img | image_url: width: 0 }}|{{ img | image_url: width: "abc" }}'],
  ['url-width-var', '{{ img | image_url: width: w }}|{{ img | image_url: width: "640" }}'],
  ['url-missing', '[{{ no_image | image_url: width: 300 }}][{{ nope | image_url }}][{{ 5 | image_url }}][{{ "" | image_url }}]'],
  ['url-string', '{{ url_string | image_url: width: 300 }}|{{ plain_image | image_url: width: 300 }}'],
  ['url-product', '{{ product | image_url: width: 400 }}|{{ variant | image_url: width: 100 }}|{{ card | image_url }}'],
  ['url-bare-drop', '{{ bare | image_url: width: 300 }}|{{ bare | image_url }}'],
  ['url-append', '{{ img | image_url: width: 300 | append: "?v=1" }}|{{ img | image_url: width: 300 | size }}'],
  ['url-props', '{% assign u = img | image_url: width: 300 %}{{ u.url }}|{{ u.width }}|{{ u.height }}|{{ u.image.alt }}'],
  ['url-in-assign-default', '{% assign i = nope | default: img %}{{ i | image_url: width: 640 }}'],
  // img_url and its legacy forms
  ['img-url-sizes', '{{ img | img_url: "100x" }}|{{ img | img_url: "x100" }}|{{ img | img_url: "700x700" }}|{{ img | img_url: "large" }}|{{ img | img_url: "master" }}|{{ img | img_url }}'],
  ['img-url-scale', '{{ img | img_url: "300x", scale: 2 }}|{{ img | img_url: "300x", scale: 1 }}|{{ img | img_url: "grande", scale: 3 }}'],
  ['img-url-odd', '{{ img | img_url: " Medium " }}|{{ img | img_url: "x" }}|{{ img | img_url: "0x" }}|{{ img | img_url: "abc" }}|{{ img | img_url: 300 }}|{{ img | img_url: "1x2x3" }}'],
  ['img-url-tall', '{{ tall | img_url: "1000x300" }}|{{ tall | img_url: "x900" }}|{{ tall | product_img_url: "small" }}'],
  ['img-url-plain', '{{ plain_image | img_url: "100x" }}|{{ url_string | collection_img_url: "large" }}|[{{ no_image | article_img_url: "large" }}]'],
  ['img-url-named-first', '{{ img | img_url: scale: 2 }}'],
  // image_tag
  ['tag-drop', '{{ img | image_tag }}'],
  ['tag-from-url', '{{ img | image_url: width: 600 | image_tag }}'],
  ['tag-height-from-url', '{{ img | image_url: height: 200 | image_tag }}'],
  ['tag-crop', '{{ img | image_url: width: 400, height: 400 | image_tag }}'],
  ['tag-attrs', '{{ img | image_url: width: 800 | image_tag: class: "hero", loading: "lazy", sizes: "100vw", widths: "300, 600", alt: label }}'],
  ['tag-srcset-off', '{{ img | image_tag: sizes: "50vw", srcset: false }}|{{ img | image_tag: srcset: nil, sizes: "50vw" }}'],
  ['tag-preload', '{{ small | image_tag: preload: true }}|{{ small | image_tag: preload: true, fetchpriority: "low" }}'],
  ['tag-width-only', '{{ tall | image_tag: width: 300 }}|{{ tall | image_tag: height: 300 }}|{{ tall | image_tag: width: "abc" }}'],
  ['tag-skip-values', '{{ small | image_tag: class: nil, id: false, data-x: 0, title: "" }}'],
  ['tag-plain', '{{ plain_image | image_tag }}|{{ url_string | image_tag: alt: "Direct" }}|[{{ no_image | image_tag }}]'],
  ['tag-product', '{{ product | image_tag }}|{{ card | image_url | image_tag }}'],
  ['tag-src-override', '{{ small | image_tag: src: "/x.jpg" }}'],
  ['img-tag', '{{ img | img_tag }}|{{ small | img_tag: "Small & square" }}|{{ url_string | img_tag }}'],
  // placeholder_svg_tag
  ['placeholder-names', '{{ "product-1" | placeholder_svg_tag }}{{ "collection-apparel-2" | placeholder_svg_tag: "placeholder-svg" }}'],
  ['placeholder-blank', '{{ "" | placeholder_svg_tag }}{{ nope | placeholder_svg_tag: "" }}{{ label | placeholder_svg_tag: label }}'],
  // video and media
  ['video-drop', '{{ video | video_tag }}'],
  ['video-flags', '{{ video | video_tag: autoplay: true, loop: true, muted: true, controls: false, class: "v", preload: "none" }}'],
  ['video-one', '{{ video_one | video_tag: controls: true }}'],
  ['video-plain', '{{ plain_video | video_tag }}|{{ url_only_video | video_tag }}|{{ "/v/s.mp4" | video_tag }}|[{{ nope | video_tag }}]'],
  ['video-bad', '{{ bad_sources | video_tag }}'],
  ['media-tag', '{{ video | media_tag: autoplay: true }}|{{ img | media_tag: class: "ignored" }}|{{ plain_video | media_tag }}|[{{ nope | media_tag }}]'],
  ['video-props', '{{ video.media_type }}|{{ video.alt }}|{{ video.aspect_ratio }}|{{ video.sources | size }}|{{ video.sources.last.height }}|{{ video.preview_image }}|{{ video }}|{{ video.id }}'],
  ['external', '{{ yt | external_video_url }}|{{ vimeo | external_video_url }}|[{{ no_id | external_video_url }}]|{{ yt | external_video_tag }}|[{{ nope | external_video_tag }}]'],
  ['model-viewer', '[{{ img | model_viewer_tag }}]'],
  // image drop fields
  ['image-props', '{{ img.src }}|{{ img.alt }}|{{ img.width }}x{{ img.height }}|{{ img.aspect_ratio }}|{{ img.id }}|{{ img.media_type }}|{{ img.presentation.focal_point }}|{{ img.preview_image.src }}'],
  ['image-srcset', '{{ img.srcset }}|[{{ bare.srcset }}]|{{ tall.id }}|{{ bare.width }}x{{ bare.height }}|{{ bare.id }}'],
  ['image-json', '{{ img | json }}|{{ video | json }}|{{ img | image_url: width: 300 | json }}'],
  ['image-size-loop', '{{ img.size }}|{% for p in small %}{{ p[0] }} {% endfor %}'],
  ['image-compare', '{% if img %}yes{% endif %}|{% if img == "/s/media/hero.jpg" %}eq{% endif %}|{% if bare.alt == blank %}blank{% endif %}'],
  ['images-loop', '{% for i in product.images %}{{ i | image_url: width: 300 }} {% endfor %}'],
  // srcsets written by hand (no page-level pass here; the Rust `srcset` module has its own tests)
  ['srcset-by-hand', '<img srcset="{{ img | image_url: width: 300 }} 300w, {{ img | image_url: width: 600 }} 600w, {{ img | image_url: width: 900 }} 900w">'],
]

export const mediaCorpus: Corpus = {
  name: 'media',
  partials: {},
  cases: raw.map(([id, template]): Case => ({ id, template, env })),
}
