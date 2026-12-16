'use client'

import { Input } from '@commerce/ui/shadcn/input'
import { Textarea } from '@commerce/ui/shadcn/textarea'
import { FIELD_INPUT, FIELD_TEXTAREA } from '@/lib/customize-field-styles'
import { isLinkTextField } from '@/lib/customize-links'
import CustomizeColourField from './customize-colour-field'
import FieldFrame from './field-frame'
import IconPickerField from './icon-picker-field'
import LinkPicker from './link-picker'
import MenuPickerField from './menu-picker-field'
import ProductHandleField from './product-handle-field'
import ProductsField from './products-field'
import VideoSourceField from './video-source-field'

type CustomizeTextFieldProps = {
  field: {
    type: 'text' | 'textarea'
    label?: string
    placeholder?: string
    /** The field holds a menu handle (a footer Menu block): pick a store menu. */
    menuPicker?: boolean
    /** What an empty menu field means ("Main menu from Navigation"); it can then be cleared. */
    emptyLabel?: string
    /**
     * The field holds a collection handle: pick a collection. `true` (the Product grid): empty
     * means all products; `'pick'` (the Collection card): empty asks for one.
     */
    collectionPicker?: boolean | 'pick'
    /** The field holds a product handle: pick a product. */
    productPicker?: boolean
    /** The field holds several product handles (a Product grid's Picked by hand). */
    productsPicker?: boolean
    /** The field holds an icon key (the Blocks Icon block): pick from its icon set. */
    iconPicker?: boolean
    /** The field holds a colour override (a Blocks theme block's Colours): the colour picker. */
    colourPicker?: boolean
    /** The field holds a video: Upload (Files) or Link. `embed` plays YouTube and Vimeo too. */
    video?: 'embed' | 'file'
    /** A Blocks theme setting: a colour sits on Shopify's compact row. */
    section?: string
  }
  value: string | undefined
  onChange: (value: string) => void
  id?: string
  readOnly?: boolean
  /** Puck passes it from the sidebar form; `AutoField` (fields inside a Group, Columns …) does not. */
  name?: string | undefined
}

/**
 * Puck's `text` and `textarea` field types: one rounded, our-styled input —
 * or, for a link (`href`, or a field labelled "Link"), the link picker.
 */
export default function CustomizeTextField({
  field,
  value,
  onChange,
  id,
  readOnly,
  name = '',
}: CustomizeTextFieldProps) {
  // Early returns
  const label = field.label ?? name
  if (isLinkTextField(field, name)) {
    return (
      <FieldFrame label={label} htmlFor={id}>
        <LinkPicker id={id} value={value} onChange={onChange} readOnly={readOnly} />
      </FieldFrame>
    )
  }

  // A menu setting: one of the store's menus, its links edited in Content → Menus.
  if (field.menuPicker) {
    return (
      <FieldFrame label={label} htmlFor={id}>
        <MenuPickerField
          id={id}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
          emptyLabel={field.emptyLabel}
        />
      </FieldFrame>
    )
  }

  if (field.video) {
    return (
      <FieldFrame label={label}>
        <VideoSourceField
          id={id}
          label={label}
          kind={field.video}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      </FieldFrame>
    )
  }

  // The Blocks Product grid's collection: one of the store's collections, stored as its handle.
  if (field.collectionPicker) {
    return (
      <FieldFrame label={label} htmlFor={id}>
        <ProductHandleField
          kind={field.collectionPicker === 'pick' ? 'collectionCard' : 'collection'}
          id={id}
          value={value}
          onChange={onChange}
          readOnly={readOnly}
        />
      </FieldFrame>
    )
  }

  // The Blocks Icon block's glyph: a searchable grid of the theme's icon set.
  if (field.iconPicker) {
    return (
      <FieldFrame label={label} htmlFor={id}>
        <IconPickerField id={id} value={value} onChange={onChange} readOnly={readOnly} />
      </FieldFrame>
    )
  }

  // A Blocks theme block's colour override: swatch + hex, empty = the theme's colour.
  if (field.colourPicker) {
    return (
      <FieldFrame label={label} htmlFor={id} compact>
        <CustomizeColourField id={id} value={value} onChange={onChange} readOnly={readOnly} />
      </FieldFrame>
    )
  }

  if (field.productsPicker) {
    return <ProductsField label={label} value={value ?? ''} onChange={onChange} />
  }

  // A product handle (the Product card element, an imported theme's product setting): pick it
  // from the catalogue.
  if (field.productPicker || (field.type === 'text' && name.split('.').pop() === 'productHandle')) {
    return (
      <FieldFrame label={label} htmlFor={id}>
        <ProductHandleField id={id} value={value} onChange={onChange} readOnly={readOnly} />
      </FieldFrame>
    )
  }

  // Render logic
  const multiline = field.type === 'textarea'

  return (
    <FieldFrame label={label} htmlFor={id}>
      {multiline ? (
        <Textarea
          id={id}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          disabled={readOnly}
          rows={2}
          className={FIELD_TEXTAREA}
        />
      ) : (
        <Input
          id={id}
          value={value ?? ''}
          onChange={(e) => onChange(e.target.value)}
          placeholder={field.placeholder}
          disabled={readOnly}
          size="lg"
          className={FIELD_INPUT}
        />
      )}
    </FieldFrame>
  )
}
