import type { CartView, CheckoutLook, SavedAddress, SignedInCustomer } from '@commerce/core'
import type { CheckoutSettings, CheckoutTextOverrides } from '@commerce/core/checkout-settings'
import type {
  CheckoutAccountMode,
  LoginMethod,
  SignInOptions,
} from '@commerce/core/customer-accounts'
import type { PaymentMethodRule } from '@commerce/core/payment-method-rules'
import type { PolicyLink } from '@commerce/core/policies'
import type { EmiOffersConfig } from '@commerce/plugin-emi/offer'
import type { ReturnedPayment } from '@/components/checkout/checkout-returned'
import type { CheckoutPay } from '@/lib/checkout-pay'
import type { CheckoutPhoneSetup } from '@/lib/checkout-phone-result'
import type { CheckoutFieldKey } from '@/lib/checkout-validation'
import type { CartDiscountView } from '@/lib/discount-view'
import type { CheckoutMethod } from '@/lib/payments'
import type { CartDepositTerms } from '@/lib/preorder'

/** Settings → Customer accounts, as the Contact card needs it. */
type CheckoutSignIn = {
  /** Code methods the store can send, in order; never empty. */
  methods: LoginMethod[]
  /** `account_required`: the shopper signs in before anything else. */
  checkout: CheckoutAccountMode
  /** Providers, passkeys and the rest the store switched on. */
  options: SignInOptions | null
}

export type CheckoutFormInput = {
  cart: CartView
  methods: CheckoutMethod[]
  /** Discount in force for this cart, resolved on the server. */
  discount: CartDiscountView | null
  /** The signed-in shopper, or null for guest checkout. */
  customer?: SignedInCustomer | null
  /** The signed-in shopper's store credit balance; 0 (or left out) for a guest or none. */
  storeCreditPaise?: number
  /** Their saved addresses, default first. */
  addresses?: SavedAddress[]
  /** Deposit pre-orders: the balance left for later and the store's deposit terms. */
  deposit?: CartDepositTerms
  /** Settings → Checkout; the server re-checks every rule on submit. */
  settings: CheckoutSettings
  /** Published store policies, linked above the button. */
  policies?: PolicyLink[]
  /** Settings → Checkout → Branding, the store name and logo. */
  look: CheckoutLook
  /**
   * The way to pay to open on (`?pay=`, the EMI sheet's "Buy with this plan"); null or absent
   * keeps the usual first way to pay. Ignored when the store does not offer it for this cart.
   */
  pay?: CheckoutPay | null | undefined
  /** The payment the shopper just came back from unpaid, and why; null on an ordinary checkout. */
  returned?: ReturnedPayment | null | undefined
  /** The older EMI hint's smallest amount; null when the store has none or uses the EMI app. */
  emiMinPaise?: number | null
  /** EMI & pay later app: what it offers at checkout; null when it shows nothing here. */
  emiOffers?: EmiOffersConfig | null | undefined
  /** How shoppers sign in here, and whether a guest may check out. */
  signIn?: CheckoutSignIn
  /** Settings → Checkout: the number first, then a code; null keeps the ordinary contact step. */
  phoneCode?: CheckoutPhoneSetup | null
  /** Settings → Checkout → Checkout content (#158): the store's wording in this language. */
  text?: CheckoutTextOverrides
  /** Settings → Payments → Payment rules (#150): ways to pay hidden for some orders. */
  methodRules?: PaymentMethodRule[]
  /** The Country picker: India, then the countries the store's shipping zones cover. */
  countries?: string[]
  /** The country a new address opens in: the shopper's market country when offered. */
  defaultCountry?: string
  /**
   * India's checkout of a store with markets abroad: the same checkout in the shopper's country
   * store (`/us/checkout`), linked under the address. Null when no market abroad is enabled.
   */
  abroadStore?: string | null
  /**
   * Offer "Share this order with our advertising partners": the store sends Purchase to an ad
   * pixel server side and the shopper has not already said yes to marketing on the banner.
   */
  orderSharing?: boolean
}

export type ChangeHandler = (
  e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
) => void

export const NO_DEPOSIT: CartDepositTerms = { laterPaise: 0, nonRefundableDays: null }
export const INDIA_ONLY = ['IN']
/** The fields a new country empties, so their checks start over. */
export const PLACE_KEYS: readonly string[] = ['pincode', 'stateCode', 'city']
export const GUEST_EMAIL: CheckoutSignIn = { methods: ['email'], checkout: 'guest', options: null }
/** The Send code button in Contact; Pay points here until the shopper signs in. */
export const SEND_CODE_ID = 'checkout-send-code'
/** The Save button of an address being edited. */
export const SAVE_ADDRESS_ID = 'checkout-address-save'

/** What an address book entry needs before Save writes it. */
export const ADDRESS_KEYS = [
  'pincode',
  'name',
  'lastName',
  'line1',
  'line2',
  'city',
  'stateCode',
  'phone',
] as const
/** The fields the Contact card shows; every other field is the Delivery card's. */
export const CONTACT_KEYS: readonly CheckoutFieldKey[] = ['email', 'phone']
