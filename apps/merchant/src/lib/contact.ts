import { Alert, Linking } from 'react-native'
import { apiOrigin } from './config'

/** wa.me wants the number with its country code and digits only; Indian 10-digit gets 91. */
export function whatsappNumber(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.length === 10 ? `91${digits}` : digits
}

async function open(url: string, noApp: string): Promise<void> {
  try {
    await Linking.openURL(url)
  } catch {
    Alert.alert(noApp)
  }
}

/** Each opens the phone's own app; `noApp` is said when the phone has none. Nothing is sent. */
export const openCall = (phone: string, noApp: string) => open(`tel:${phone}`, noApp)
/** `text` is filled in and waits there for the member to press send. */
export const openWhatsapp = (phone: string, noApp: string, text?: string) =>
  open(
    `https://wa.me/${whatsappNumber(phone)}${text ? `?text=${encodeURIComponent(text)}` : ''}`,
    noApp,
  )
export const openEmail = (email: string, noApp: string) =>
  open(`mailto:${encodeURIComponent(email).replace('%40', '@')}`, noApp)

/** A web page in the phone's browser. */
export const openPage = (url: string, noApp: string) => open(url, noApp)
/** The same page in the web admin, for what the app does not do ("/orders/<id>"). */
export const openAdmin = (path: string, noApp: string) => open(`${apiOrigin()}${path}`, noApp)
