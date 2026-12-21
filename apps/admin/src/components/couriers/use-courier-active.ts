'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { courierSwitchContent } from '@/data/courier-switch'
import { useCopy } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'

/** A connected courier with its switch and what switching it off would leave uncovered. */
export type CourierState = Awaited<ReturnType<typeof api.store.courierStates>>[number]

/**
 * A courier's Active/Off switch, as the payment gateways' (`useGatewayActive`): turning it off
 * waits for a confirm (`asking`), turning it on does not. The login stays saved either way.
 */
export function useCourierActive(courier: CourierState, onChanged: () => void) {
  const copy = useCopy(courierSwitchContent)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)

  const save = async (active: boolean) => {
    setBusy(true)
    try {
      await api.store.setCourierActive({ providerId: courier.id, active })
      toast.success((active ? copy.turnedOn : copy.turnedOff)(courier.label))
      onChanged()
    } catch (err) {
      toast.error(errorText(err, copy.failed))
    } finally {
      setBusy(false)
      setAsking(false)
    }
  }

  return {
    asking,
    setAsking,
    busy,
    /** The switch moved: on saves at once, off asks first. */
    change: (active: boolean) => (active ? void save(true) : setAsking(true)),
    confirmOff: () => save(false),
  }
}
