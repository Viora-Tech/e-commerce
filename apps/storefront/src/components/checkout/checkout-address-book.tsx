'use client'

import type { ReactNode } from 'react'
import CheckoutAbroadFields from '@/components/checkout/checkout-abroad-fields'
import CheckoutAddressFields from '@/components/checkout/checkout-address-fields'
import CheckoutCountrySelect from '@/components/checkout/checkout-country-select'
import CheckoutEmailBlock from '@/components/checkout/checkout-email-block'
import CheckoutGstFields from '@/components/checkout/checkout-gst-fields'
import CheckoutIcon from '@/components/checkout/checkout-icon'
import LastAddress from '@/components/checkout/last-address'
import SavedAddressCard from '@/components/checkout/saved-address-card'
import { checkoutContent as content } from '@/data/checkout'
import {
  CK_BUTTON_PRIMARY,
  CK_BUTTON_SECONDARY,
  CK_HEADING,
  CK_LINK,
  CK_PANEL,
} from '@/lib/checkout-classes'
import { countryOptions } from '@/lib/checkout-countries'
import { SAVE_ADDRESS_ID } from '@/lib/checkout-form-input'
import { NEW_ADDRESS } from '@/lib/checkout-form-state'
import { phoneCopy } from '@/lib/checkout-phone-copy'
import type { CheckoutFormModel } from '@/lib/use-checkout-form'

type CheckoutAddressBookProps = { ck: CheckoutFormModel }

type AddressPanelProps = {
  ck: CheckoutFormModel
  heading: string
  /** Editing a saved address (Save writes the book); a new one is saved with the order. */
  editing: boolean
  children: ReactNode
}

const book = content.addressBook
const COUNTRY_ID = 'checkout-country'

/**
 * Where the order goes. A signed-in shopper with saved addresses picks a card (Home/Office
 * tag, edit and delete on each, the courier's answer under the picked one) or adds a new one;
 * everyone else fills in the PIN-first form. Editing a card swaps it for the form with Save
 * and Cancel; Save writes the address book (`saveAddressAction`, the account page's own).
 * A guest whose phone code was right sees their last order's address as a card first.
 */
export default function CheckoutAddressBook({ ck }: CheckoutAddressBookProps) {
  // Render logic
  const { addresses, customer, totals } = ck
  const cards = customer !== null && addresses.length > 0 && !totals.digitalOnly
  const delivery = ck.shipping?.delivery
  const status =
    ck.checking || !delivery?.ok
      ? null
      : ck.unserviceable
        ? { text: ck.deliveryText ?? content.delivery.unserviceable(delivery.pincode), ok: false }
        : { text: book.deliversTo(delivery.pincode), ok: true }
  // The Country picker: only when the store ships abroad, and not while a saved (Indian)
  // address is being edited or for gift cards, which are emailed.
  const picker =
    ck.countries.length > 1 && !totals.digitalOnly && ck.editingId === null ? (
      <CheckoutCountrySelect
        id={COUNTRY_ID}
        label={content.abroad.country}
        value={ck.form.countryCode}
        options={countryOptions(ck.countries)}
        onChange={ck.handleCountry}
      />
    ) : null
  const fields = ck.abroad ? (
    <CheckoutAbroadFields
      values={ck.form}
      errors={ck.shownErrors}
      fields={ck.settings.fields}
      copy={ck.copy}
      checking={ck.checking}
      unserviceable={ck.unserviceable ? ck.deliveryText : null}
      onField={ck.set}
      onLeave={ck.handleLeave}
      onPostcode={ck.handlePincode}
      onRegion={ck.handleState}
    />
  ) : (
    <CheckoutAddressFields
      values={ck.form}
      errors={ck.shownErrors}
      fields={ck.settings.fields}
      copy={ck.copy}
      digitalOnly={totals.digitalOnly}
      deliveryBy={ck.deliveryBy}
      unserviceable={ck.unserviceable ? ck.deliveryText : null}
      checking={ck.checking}
      onLabel={customer ? ck.handleLabel : null}
      onField={ck.set}
      onLeave={ck.handleLeave}
      onPincode={ck.handlePincode}
      onState={ck.handleState}
      onPlace={ck.handlePlace}
      onFinding={ck.handleFinding}
    />
  )
  const gst = ck.settings.gstin ? (
    <CheckoutGstFields
      values={ck.form}
      errors={ck.shownErrors}
      business={ck.business}
      companyShown={ck.settings.fields.company !== 'hidden'}
      copy={ck.copy}
      onBusiness={ck.handleBusiness}
      onField={ck.set}
      onLeave={ck.handleLeave}
    />
  ) : null
  // India's checkout of a store with markets abroad: where an address abroad orders instead.
  const otherStore =
    ck.abroadStore && !totals.digitalOnly ? (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-ck bg-ck-soft px-4 py-3">
        <p className="m-0 text-[0.875rem] text-ck-muted">{content.abroad.otherStore}</p>
        <a href={ck.abroadStore} className={`${CK_BUTTON_SECONDARY} h-9! shrink-0`}>
          {content.abroad.otherStoreButton}
        </a>
      </div>
    ) : null
  const form = (
    <>
      {picker}
      {fields}
    </>
  )
  // The form is open instead of the last order's address: the way back to it.
  const putBack =
    ck.phone.active && ck.phone.saved && !ck.phone.card ? (
      <button
        type="button"
        onClick={ck.phone.putBack}
        className={`${CK_LINK} min-h-11 w-fit text-left`}
      >
        {phoneCopy(ck.phone.setup?.locale).saved.useSaved}
      </button>
    ) : null
  // Early returns
  if (!cards) {
    return (
      <div className="flex flex-col gap-4">
        {putBack}
        {ck.lastAddressCard ? (
          <LastAddress ck={ck} status={status} />
        ) : (
          <div className={`${CK_PANEL} flex flex-col gap-4 p-5`}>
            {picker}
            {otherStore}
            {fields}
          </div>
        )}
        {gst}
        {ck.phone.active ? <CheckoutEmailBlock ck={ck} /> : null}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-3 border-0! p-0!">
        <legend className="sr-only">{book.legend}</legend>
        {addresses.map((a) =>
          ck.editingId === a.id ? (
            <AddressPanel key={a.id} ck={ck} heading={book.editHeading} editing>
              {form}
            </AddressPanel>
          ) : (
            <SavedAddressCard
              key={a.id}
              address={a}
              checked={ck.savedId === a.id && ck.editingId === null}
              status={status}
              busy={ck.savingAddress}
              onSelect={() => ck.handlePickAddress(a.id)}
              onEdit={() => ck.handleEdit(a.id)}
              onDelete={() => ck.handleDeleteAddress(a.id)}
            />
          ),
        )}
      </fieldset>
      {ck.savedId === NEW_ADDRESS ? (
        <AddressPanel ck={ck} heading={book.newHeading} editing={false}>
          {form}
        </AddressPanel>
      ) : (
        <button
          type="button"
          onClick={() => ck.handlePickAddress(NEW_ADDRESS)}
          className="flex min-h-14 w-full cursor-pointer items-center justify-center gap-2 rounded-ck border! border-dashed! border-ck-line-strong! bg-transparent! text-[0.9375rem] font-semibold text-ck-ink outline-none transition-colors duration-150 hover:border-ck-muted/60 hover:bg-ck-field! focus-visible:[box-shadow:0_0_0_3px_var(--ck-ring)] motion-reduce:transition-none"
        >
          <CheckoutIcon name="plus" className="size-4" />
          {book.add}
        </button>
      )}
      {otherStore}
      {gst}
    </div>
  )
}

/** The PIN-first form in a panel: a new address (Cancel), or a saved one being edited (Save). */
function AddressPanel({ ck, heading, editing, children }: AddressPanelProps) {
  return (
    <div className="flex flex-col gap-5 rounded-[calc(var(--ck-radius)*1.2)] bg-ck-bg p-5 [--ck-field:var(--ck-canvas)] [box-shadow:var(--ck-section-shadow)]">
      <h4 className={`${CK_HEADING} text-[0.9375rem]!`}>{heading}</h4>
      {children}
      {ck.addressError ? (
        <p role="alert" className="text-[0.8125rem] text-ck-danger">
          {ck.addressError}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <button
          type="button"
          onClick={ck.handleCancelAddress}
          disabled={ck.savingAddress}
          className={CK_BUTTON_SECONDARY}
        >
          {book.cancel}
        </button>
        {editing ? (
          <button
            id={SAVE_ADDRESS_ID}
            type="button"
            onClick={ck.handleSaveAddress}
            disabled={ck.savingAddress}
            aria-busy={ck.savingAddress}
            className={`${CK_BUTTON_PRIMARY} h-11! w-auto!`}
          >
            {ck.savingAddress ? book.saving : book.save}
          </button>
        ) : null}
      </div>
    </div>
  )
}
