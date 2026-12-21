import { useRef, useState } from 'react'
import { api } from '@/lib/api'

type Place = { city: string; stateCode: string }

/** The city and state of a PIN code, looked up once all six digits are there. */
export function usePincode(onFound: (place: Place) => void) {
  const [looking, setLooking] = useState(false)
  const [unknown, setUnknown] = useState(false)
  // Only the last PIN typed counts, whatever order the answers come in.
  const last = useRef('')

  const look = async (pincode: string) => {
    last.current = pincode
    setUnknown(false)
    setLooking(false)
    if (!/^[1-9]\d{5}$/.test(pincode)) return
    setLooking(true)
    const place = await api.customers.lookupPincode({ pincode }).catch(() => null)
    if (last.current !== pincode) return
    setLooking(false)
    setUnknown(!place)
    if (place) onFound({ city: place.city, stateCode: place.stateCode })
  }

  return { look, looking, unknown }
}
