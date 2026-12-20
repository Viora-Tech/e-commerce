import { BlocksEmailSignup } from '@commerce/blocks/parts'
import type { ComponentConfig } from '@puckeditor/core'
import BlocksCopyright from '../components/blocks-theme/blocks-copyright'
import type { BlocksEmailSignupProps } from '../components/blocks-theme/blocks-email-signup'
import type { BlocksBrand } from '../components/blocks-theme/blocks-logo'
import BlocksPaymentIcons, {
  type BlocksPaymentIconsProps,
} from '../components/blocks-theme/blocks-payment-icons'
import BlocksSocialIcons, {
  type BlocksSocialIconsProps,
} from '../components/blocks-theme/blocks-social-icons'
import { blocksThemeContent as copy } from '../data/blocks-theme'
import type { WithBrand } from './blocks-theme-chrome'
import {
  block,
  C,
  choice,
  f,
  inSection,
  leafDefaults,
  leafLayout,
  S,
  segments,
  yesNo,
} from './blocks-theme-fields'
import type { SectionMetadata } from './dynamic'
import { inlineText } from './inline-fields'

type SignupLeaf =
  | 'BlocksSocialIcons'
  | 'BlocksEmailSignup'
  | 'BlocksCopyright'
  | 'BlocksPaymentIcons'

/** Social profiles, the email signup, copyright and payment marks: what ends a page. */
export function blocksSignupLeaves(withBrand: WithBrand): Record<SignupLeaf, ComponentConfig> {
  return {
    BlocksSocialIcons: block(
      'BlocksSocialIcons',
      {
        fields: {
          links: C({
            type: 'array',
            label: f.links,
            getItemSummary: (l: { platform?: string }) =>
              copy.socialNames[l.platform as keyof typeof copy.socialNames] ?? f.platform,
            defaultItemProps: { platform: 'instagram', url: '' },
            // A new link in Layers takes a platform not used yet, not a second Instagram.
            uniqueBy: 'platform',
            arrayFields: {
              platform: choice(f.platform, Object.entries(copy.socialNames)),
              url: { type: 'text', label: f.url },
            },
          }),
          circles: inSection(S.layout, yesNo(f.circles)),
          // Added later with no default: round buttons saved before it stay round.
          square: inSection(S.layout, {
            ...yesNo(f.squareIcons),
            visibleIf: { field: 'circles', is: true },
          }),
          size: inSection(
            S.layout,
            segments(f.size, [
              ['small', f.small],
              ['bar', f.tapSize],
              ['medium', f.medium],
              ['large', f.large],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      {
        links: [
          { platform: 'instagram', url: '' },
          { platform: 'youtube', url: '' },
          { platform: 'whatsapp', url: '' },
        ],
        ...leafDefaults(false),
      },
      ({ puck: _puck, ...p }) => (
        <BlocksSocialIcons {...(p as unknown as BlocksSocialIconsProps)} />
      ),
    ),

    BlocksEmailSignup: block(
      'BlocksEmailSignup',
      {
        fields: {
          heading: C(inlineText(f.heading)),
          placeholder: C({ type: 'text', label: f.placeholder }),
          button: C(inlineText(f.button)),
          // Added later with no default: a signup saved before them draws the same.
          buttonLook: C(
            segments(f.buttonLook, [
              ['text', f.buttonWords],
              ['arrow', f.arrow],
            ]),
          ),
          success: C({ type: 'text', label: f.success, placeholder: copy.signup.thanks }),
          note: C({ type: 'text', label: f.signupNote }),
          topicsHeading: C({ type: 'text', label: f.topicsHeading }),
          topics: C({
            type: 'array',
            label: f.topics,
            getItemSummary: (t: { label?: string }) => t.label || f.label,
            defaultItemProps: { label: '', tag: '' },
            arrayFields: {
              label: { type: 'text', label: f.label },
              tag: { type: 'text', label: f.topicTag },
            },
          }),
          look: inSection(
            S.layout,
            segments(f.style, [
              ['plain', f.plain],
              ['pill', f.pillBox],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      {
        heading: '',
        placeholder: copy.defaults.placeholder,
        button: copy.defaults.join,
        ...leafDefaults(false),
      },
      ({
        puck,
        id,
        heading,
        placeholder,
        button,
        buttonLook,
        success,
        look,
        topics,
        topicsHeading,
        note,
      }) => (
        <BlocksEmailSignup
          id={id as string}
          heading={heading as string}
          placeholder={placeholder as string}
          button={button as string}
          buttonLook={buttonLook as BlocksEmailSignupProps['buttonLook']}
          success={success as string | undefined}
          look={look as BlocksEmailSignupProps['look']}
          topics={topics as BlocksEmailSignupProps['topics']}
          topicsHeading={topicsHeading as string}
          note={note as string}
          action={(puck?.metadata as SectionMetadata | undefined)?.newsletterAction}
        />
      ),
    ),

    BlocksCopyright: block(
      'BlocksCopyright',
      { fields: { text: C({ type: 'text', label: f.copyright }), ...leafLayout(false) } },
      { text: copy.defaults.copyright, ...leafDefaults(false) },
      ({ id, text, resolved }) => (
        <BlocksCopyright
          id={id as string}
          text={text as string}
          resolved={resolved as BlocksBrand | null}
        />
      ),
      { resolveData: withBrand },
    ),

    BlocksPaymentIcons: block(
      'BlocksPaymentIcons',
      {
        fields: {
          methods: C({
            type: 'array',
            label: f.methods,
            getItemSummary: (m: { label?: string }) => m.label || f.method,
            defaultItemProps: { label: '' },
            arrayFields: { label: { type: 'text', label: f.method } },
          }),
          look: inSection(
            S.layout,
            segments(f.style, [
              ['pills', f.pills],
              ['cards', f.cards],
              ['marks', f.marks],
            ]),
          ),
          ...leafLayout(false),
        },
      },
      {
        methods: [
          { label: 'UPI' },
          { label: 'RuPay' },
          { label: 'Visa' },
          { label: 'Mastercard' },
          { label: 'COD' },
        ],
        ...leafDefaults(false),
      },
      ({ puck: _puck, ...p }) => (
        <BlocksPaymentIcons {...(p as unknown as BlocksPaymentIconsProps)} />
      ),
    ),
  }
}
