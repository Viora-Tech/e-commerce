import type { ComponentConfig } from '@puckeditor/core'
import CollectionList from '../components/sections/collection-list'
import Faq from '../components/sections/faq'
import ImageBanner from '../components/sections/image-banner'
import ImageWithText from '../components/sections/image-with-text'
import LogoList from '../components/sections/logo-list'
import Multicolumn from '../components/sections/multicolumn'
import Testimonials from '../components/sections/testimonials'
import Video from '../components/sections/video'
import { sectionsContent as copy } from '../data/sections'
import { defaultSectionSettings } from '../section-settings'
import type { CardCollection, CardProduct } from '../types'
import { yesNo } from './custom-fields'
import { type FaqSettings, faqSettings, questionsField } from './faq-fields'
import {
  coverField,
  type Frame,
  framed,
  type Image,
  imageField,
  inlineLinkField,
  type Link,
  noImage,
  videoField,
} from './framed'
import { inlineRichtext, inlineText, inlineTextarea } from './inline-fields'
import { type AnnouncementBarProps, announcementBarSection } from './zero-drift/announcement-bar'
import { type FeaturedProductProps, featuredProductSection } from './zero-drift/featured-product'
import { type NewsletterProps, newsletterSection } from './zero-drift/newsletter'

/** Collections for the collection list section, in the order the handles were given. */
export type CollectionLoader = (handles: string[]) => Promise<CardCollection[]>

/** One product, by handle, for the featured product section. */
/** `pictures`: more than a card's usual two, for one that slides through them. */
export type SingleProductLoader = (handle: string, pictures?: number) => Promise<CardProduct | null>

export type LibraryProps = {
  AnnouncementBar: AnnouncementBarProps
  ImageBanner: Frame & {
    image: Image
    eyebrow: string
    heading: string
    text: string
    button: Link
    secondaryButton: Link
    height: 'small' | 'medium' | 'large'
    align: 'left' | 'center' | 'right'
    overlay: number
  }
  ImageWithText: Frame & {
    image: Image
    kicker: string
    heading: string
    text: string
    button: Link
    imageFirst: boolean
  }
  Multicolumn: Frame & {
    kicker: string
    heading: string
    columns: { title: string; text: string; image: Image; link?: Link | undefined }[]
  }
  CollectionList: Frame & {
    kicker: string
    heading: string
    style: 'below' | 'overlay'
    handles: { handle: string }[]
    resolved?: CardCollection[]
  }
  FeaturedProduct: FeaturedProductProps
  Testimonials: Frame & {
    kicker: string
    heading: string
    items: { quote: string; author: string; role: string }[]
  }
  LogoList: Frame & { heading: string; logos: { image: Image; href: string }[] }
  Faq: Frame & FaqSettings & { heading: string; items: { question: string; answer: string }[] }
  Video: Frame & {
    heading: string
    url: string
    autoplay?: boolean
    loop?: boolean
    poster: Image
  }
  Newsletter: NewsletterProps
}

type Loaders = {
  loadCollections?: CollectionLoader | undefined
  loadProduct?: SingleProductLoader | undefined
}

type LibraryConfig = Record<keyof LibraryProps, ComponentConfig>

const heading = inlineText('Heading')

export function librarySections(loaders: Loaders): LibraryConfig {
  return {
    AnnouncementBar: announcementBarSection(),

    ImageBanner: framed<LibraryProps['ImageBanner']>(
      'Image banner',
      {
        image: imageField(),
        eyebrow: inlineText('Eyebrow'),
        heading,
        text: inlineRichtext('Text'),
        button: inlineLinkField(),
        secondaryButton: inlineLinkField('Secondary button'),
        height: {
          type: 'select',
          label: 'Height',
          options: [
            { label: 'Small', value: 'small' },
            { label: 'Medium', value: 'medium' },
            { label: 'Large', value: 'large' },
          ],
        },
        align: {
          type: 'radio',
          label: 'Text alignment',
          options: [
            { label: 'Left', value: 'left' },
            { label: 'Center', value: 'center' },
            { label: 'Right', value: 'right' },
          ],
        },
        overlay: { type: 'number', label: 'Overlay opacity (%)', min: 0, max: 90 },
      },
      {
        image: noImage,
        eyebrow: copy.imageBanner.eyebrow,
        heading: copy.imageBanner.heading,
        text: copy.imageBanner.text,
        button: { label: copy.imageBanner.button, href: '/collections/all' },
        secondaryButton: { label: copy.imageBanner.secondary, href: '/collections/all' },
        height: 'medium',
        align: 'left',
        overlay: 30,
      },
      (p) => <ImageBanner {...p} />,
      {
        defaultProps: {
          settings: defaultSectionSettings({ padTop: 0, padBottom: 0 }),
          image: noImage,
          eyebrow: copy.imageBanner.eyebrow,
          heading: copy.imageBanner.heading,
          text: copy.imageBanner.text,
          button: { label: copy.imageBanner.button, href: '/collections/all' },
          secondaryButton: { label: copy.imageBanner.secondary, href: '/collections/all' },
          height: 'medium',
          align: 'left',
          overlay: 30,
        },
      },
    ),

    ImageWithText: framed<LibraryProps['ImageWithText']>(
      'Image with text',
      {
        image: imageField(),
        kicker: inlineText('Eyebrow'),
        heading,
        text: inlineRichtext('Text'),
        button: inlineLinkField(),
        imageFirst: {
          type: 'radio',
          label: 'Image position',
          options: [
            { label: 'Left', value: true },
            { label: 'Right', value: false },
          ],
        },
      },
      {
        image: noImage,
        kicker: copy.imageWithText.kicker,
        heading: copy.imageWithText.heading,
        text: copy.imageWithText.text,
        button: { label: copy.imageWithText.button, href: '/pages/about' },
        imageFirst: true,
      },
      (p) => <ImageWithText {...p} />,
    ),

    Multicolumn: framed<LibraryProps['Multicolumn']>(
      'Multicolumn',
      {
        kicker: inlineText('Eyebrow'),
        heading,
        columns: {
          type: 'array',
          label: 'Columns',
          getItemSummary: (c: { title?: string }) => c.title || 'Column',
          arrayFields: {
            title: inlineText('Title'),
            text: inlineRichtext('Text'),
            image: imageField('Icon or image'),
            link: inlineLinkField('Link'),
          },
        },
      },
      {
        kicker: copy.multicolumn.kicker,
        heading: copy.multicolumn.heading,
        columns: copy.multicolumn.columns.map((c) => ({ ...c, image: noImage })),
      },
      (p) => <Multicolumn kicker={p.kicker} heading={p.heading} columns={p.columns} />,
    ),

    CollectionList: framed<LibraryProps['CollectionList']>(
      'Collection list',
      {
        kicker: inlineText('Eyebrow'),
        heading,
        style: {
          type: 'radio',
          label: 'Title',
          options: [
            { label: 'Below the image', value: 'below' },
            { label: 'Over the image', value: 'overlay' },
          ],
        },
        handles: {
          type: 'array',
          label: 'Collections',
          // The admin names each block by the collection's title from the store; the handle is never a name.
          getItemSummary: () => 'Collection',
          arrayFields: { handle: { type: 'text', label: 'Collection handle' } },
        },
      },
      {
        kicker: copy.collectionList.kicker,
        heading: copy.collectionList.heading,
        style: 'below',
        handles: [],
      },
      (p) => (
        <CollectionList
          kicker={p.kicker}
          heading={p.heading}
          style={p.style}
          collections={p.resolved ?? []}
          empty={copy.collectionList.empty}
        />
      ),
      {
        resolveData: async ({ props }) => ({
          props: {
            resolved: loaders.loadCollections
              ? await loaders.loadCollections(
                  (props.handles ?? []).map((h) => h.handle).filter(Boolean),
                )
              : [],
          },
          readOnly: { resolved: true },
        }),
      },
    ),

    // Zero Drift's featured-product section; config in ./zero-drift/featured-product.tsx.
    FeaturedProduct: featuredProductSection(loaders),

    Testimonials: framed<LibraryProps['Testimonials']>(
      'Testimonials',
      {
        kicker: inlineText('Eyebrow'),
        heading,
        items: {
          type: 'array',
          label: 'Testimonials',
          getItemSummary: (t: { author?: string }) => t.author || 'Testimonial',
          arrayFields: {
            quote: inlineTextarea('Quote'),
            author: inlineText('Name'),
            role: inlineText('Detail'),
          },
        },
      },
      {
        kicker: copy.testimonials.kicker,
        heading: copy.testimonials.heading,
        items: copy.testimonials.items.map((t) => ({ ...t })),
      },
      (p) => <Testimonials kicker={p.kicker} heading={p.heading} items={p.items} />,
    ),

    LogoList: framed<LibraryProps['LogoList']>(
      'Logo list',
      {
        heading,
        logos: {
          type: 'array',
          label: 'Logos',
          getItemSummary: (l: { image?: Image }) => l.image?.alt || 'Logo',
          arrayFields: { image: imageField('Logo'), href: { type: 'text', label: 'Link' } },
        },
      },
      { heading: copy.logoList.heading, logos: [] },
      (p) => <LogoList heading={p.heading} logos={p.logos} />,
    ),

    Faq: framed<LibraryProps['Faq']>(
      'FAQ',
      {
        heading,
        items: questionsField(),
        ...faqSettings({ multiOpen: true, icon: 'plus' }),
      },
      { heading: copy.faq.heading, items: copy.faq.items.map((q) => ({ ...q })) },
      (p, _meta, editing) => (
        <Faq
          heading={p.heading}
          items={p.items}
          openFirst={p.openFirst}
          multiOpen={p.multiOpen}
          icon={p.icon}
          editing={editing}
        />
      ),
    ),

    Video: framed<LibraryProps['Video']>(
      'Video',
      {
        heading,
        url: videoField('Video', 'embed'),
        autoplay: yesNo('Autoplay, muted'),
        loop: yesNo('Loop'),
        poster: coverField(),
      },
      { heading: copy.video.heading, url: '', autoplay: false, loop: false, poster: noImage },
      (p) => (
        <Video
          heading={p.heading}
          url={p.url}
          autoplay={p.autoplay}
          loop={p.loop}
          poster={p.poster}
          empty={copy.video.empty}
        />
      ),
    ),

    Newsletter: newsletterSection(),
  }
}
