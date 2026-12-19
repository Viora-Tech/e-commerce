import type { ComponentConfig } from '@puckeditor/core'
import KitForm, { type KitFormProps } from '../components/blocks-kit/kit-form'
import KitFormField, { type KitFormFieldProps } from '../components/blocks-kit/kit-form-field'
import KitPopup, { type KitPopupProps } from '../components/blocks-kit/kit-popup'
import KitSticky, { type KitStickyProps } from '../components/blocks-kit/kit-sticky'
import { blocksKitContent as copy } from '../data/blocks-kit'
import { C, kf, kitBlock, L, num, segments, text, yesNo } from './blocks-kit-fields'
import { BLOCKS_IN_GROUPS } from './blocks-theme-fields'

const slotOf = (allow: readonly string[]) =>
  C({ type: 'slot', label: kf.content, allow: [...allow] })
const area = (label: string) => ({ type: 'textarea', label }) as const

/**
 * The kit's frames: Form (Form fields that post to the store's Forms app), Pop-up (any blocks in
 * a dialog with a trigger) and Sticky bar (any blocks pinned to the screen).
 */
export function blocksKitFrames() {
  return {
    KitForm: kitBlock(
      'KitForm',
      {
        content: slotOf(['KitFormField', ...BLOCKS_IN_GROUPS]),
        button: C(text(kf.button)),
        thanks: C(text(kf.thanks)),
        error: C(text(kf.error)),
        // Added later with no default: a form saved before them draws the same.
        note: C(text(kf.formNote)),
        look: L(
          segments(kf.look, [
            ['plain', kf.formPlain],
            ['soft', kf.formSoft],
          ]),
        ),
      },
      {
        content: [
          {
            type: 'KitFormField',
            props: {
              label: copy.form.field,
              kind: 'email',
              input: 'text',
              options: '',
              placeholder: '',
              required: true,
            },
          },
        ],
        button: copy.form.button,
        thanks: copy.form.thanks,
        error: copy.form.error,
      },
      (p) => <KitForm {...(p as unknown as KitFormProps)} />,
    ),

    KitFormField: kitBlock(
      'KitFormField',
      {
        label: C(text(kf.label)),
        kind: C({
          type: 'select',
          label: kf.kind,
          options: [
            { label: kf.name, value: 'name' },
            { label: kf.email, value: 'email' },
            { label: kf.phone, value: 'phone' },
            { label: kf.message, value: 'message' },
            { label: kf.other, value: 'other' },
          ],
        }),
        input: C({
          ...segments(kf.input, [
            ['text', kf.line],
            ['textarea', kf.box],
            ['select', kf.choice],
            ['fixed', kf.fixedAnswer],
          ]),
          visibleIf: { field: 'kind', is: 'other' },
        }),
        options: C({ ...area(kf.options), visibleIf: { field: 'input', is: ['select', 'fixed'] } }),
        placeholder: C(text(kf.placeholder)),
        required: C(yesNo(kf.required)),
        // Added later with no default: a field saved before them draws the same.
        firstChosen: C({ ...yesNo(kf.firstChosen), visibleIf: { field: 'input', is: 'select' } }),
        help: C(text(kf.fieldHelp)),
        savedAs: C({ ...text(kf.savedAs), visibleIf: { field: 'kind', is: 'other' } }),
        half: L(yesNo(kf.half)),
      },
      {
        label: copy.form.field,
        kind: 'email',
        input: 'text',
        options: '',
        placeholder: '',
        required: true,
      },
      (p) => <KitFormField {...(p as unknown as KitFormFieldProps)} />,
    ),

    KitPopup: kitBlock(
      'KitPopup',
      {
        content: slotOf(BLOCKS_IN_GROUPS),
        trigger: C({
          type: 'select',
          label: kf.trigger,
          options: [
            { label: kf.delay, value: 'delay' },
            { label: kf.exit, value: 'exit' },
            { label: kf.scroll, value: 'scroll' },
          ],
        }),
        delay: C({ ...num(kf.delaySeconds, 0, 120), visibleIf: { field: 'trigger', is: 'delay' } }),
        againDays: C(num(kf.againDays, 0, 365)),
        size: L(
          segments(kf.size, [
            ['small', kf.small],
            ['medium', kf.medium],
            ['large', kf.large],
          ]),
        ),
      },
      { content: [], trigger: 'delay', delay: 8, againDays: 7, size: 'medium' },
      (p) => <KitPopup {...(p as unknown as KitPopupProps)} />,
    ),

    KitSticky: kitBlock(
      'KitSticky',
      {
        content: slotOf(BLOCKS_IN_GROUPS),
        position: L(
          segments(kf.position, [
            ['bottom', kf.bottom],
            ['top', kf.top],
          ]),
        ),
        devices: L(
          segments(kf.devices, [
            ['all', kf.allDevices],
            ['phone', kf.phoneOnly],
          ]),
        ),
        show: L(
          segments(kf.show, [
            ['always', kf.always],
            ['scrolled', kf.scrolled],
          ]),
        ),
      },
      { content: [], position: 'bottom', devices: 'phone', show: 'scrolled' },
      (p) => <KitSticky {...(p as unknown as KitStickyProps)} />,
    ),
  } satisfies Record<string, ComponentConfig>
}
