'use client'

/**
 * SOURCE OF TRUTH KEYWORDS: CourierAdvancedFields, CourierAdvancedCopy
 * WHAT:  the collapsed "Advanced" block of every courier's Connect page: the base URL override,
 *        any courier-only switches (`children`), and for couriers that push tracking, the webhook
 *        secret plus this store's real webhook address.
 * WHY:   Shiprocket, Delhivery and RapidShyp each kept their own copy and drifted apart (one
 *        showed `<store id>`, one a plain note instead of the info box). One block, one look.
 * WHERE: the `extras` slot of ProviderConnectPage in every components/apps/<courier>/connect-page.
 */

import { courierWebhookPath } from '@commerce/core/courier-webhook-path'
import { ChevronDown, InfoIcon } from '@commerce/ui/icons'
import { Alert, AlertDescription } from '@commerce/ui/shadcn/alert'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@commerce/ui/shadcn/collapsible'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@commerce/ui/shadcn/field'
import { Input } from '@commerce/ui/shadcn/input'
import type { ReactNode } from 'react'
import { useStoreId, webhookStoreId } from '@/hooks/use-store-id'
import { useWorkerUrl } from '@/hooks/use-worker-url'

export type CourierAdvancedCopy = {
  trigger: string
  baseUrlLabel: string
  baseUrlHelp: string
  webhookSecretLabel?: string
  webhookSecretHelp?: string
  webhookUrlLabel?: string
  webhookNeedsDomain?: string
}

type CourierAdvancedFieldsProps = {
  providerId: string
  copy: CourierAdvancedCopy
  baseUrl: string
  onField: (key: string, value: string) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The webhook secret; leave out for a courier with no tracking webhook (RapidShyp). */
  webhookSecret?: string | undefined
  /** Added after the shown address: Shipway's `?token=` (it signs nothing). */
  urlSuffix?: string | undefined
  /** Courier-only fields shown under the base URL (Delhivery's Express switch). */
  children?: ReactNode
}

export default function CourierAdvancedFields({
  providerId,
  copy,
  baseUrl,
  onField,
  open,
  onOpenChange,
  webhookSecret,
  urlSuffix = '',
  children,
}: CourierAdvancedFieldsProps) {
  // Hooks
  const workerUrl = useWorkerUrl()
  const storeId = useStoreId()

  // Derived
  const hasWebhook = webhookSecret !== undefined
  const webhookUrl = `${workerUrl}${courierWebhookPath(providerId, webhookStoreId(storeId))}${urlSuffix}`

  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="group flex w-fit items-center gap-1.5 text-body font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {copy.trigger}
        <ChevronDown
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform group-data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <FieldGroup className="pt-4">
          <Field>
            <FieldLabel htmlFor={`${providerId}-baseUrl`}>{copy.baseUrlLabel}</FieldLabel>
            <Input
              size="lg"
              id={`${providerId}-baseUrl`}
              autoComplete="off"
              value={baseUrl}
              onChange={(e) => onField('baseUrl', e.target.value)}
            />
            <FieldDescription>{copy.baseUrlHelp}</FieldDescription>
          </Field>
          {children}
          {hasWebhook ? (
            <>
              <Field>
                <FieldLabel htmlFor={`${providerId}-webhookSecret`}>
                  {copy.webhookSecretLabel}
                </FieldLabel>
                <Input
                  size="lg"
                  id={`${providerId}-webhookSecret`}
                  type="password"
                  autoComplete="off"
                  value={webhookSecret}
                  onChange={(e) => onField('webhookSecret', e.target.value)}
                />
                <FieldDescription>{copy.webhookSecretHelp}</FieldDescription>
              </Field>
              <div className="flex flex-col gap-2">
                <span className="text-body font-medium text-foreground">
                  {copy.webhookUrlLabel}
                </span>
                <code className="w-fit break-all rounded bg-muted px-1 py-0.5 font-mono text-caption text-foreground">
                  {webhookUrl}
                </code>
                <Alert tone="info">
                  <InfoIcon aria-hidden="true" />
                  <AlertDescription>{copy.webhookNeedsDomain}</AlertDescription>
                </Alert>
              </div>
            </>
          ) : null}
        </FieldGroup>
      </CollapsibleContent>
    </Collapsible>
  )
}
