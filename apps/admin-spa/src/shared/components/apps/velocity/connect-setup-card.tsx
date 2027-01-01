'use client'

import CopyButton from '@/components/fields/copy-button'
import DataCard from '@/components/layout/data-card'
import { velocityAppContent } from '@/data/velocity'
import { useCopy } from '@/hooks/use-copy'

type ConnectSetupCardProps = {
  webhookUrl: string
}

/**
 * "What to send Velocity", its own card under the form: our payment updates URL, and the webhook
 * secret the merchant typed above (never shown here: it is sent over a private channel).
 */
export default function ConnectSetupCard({ webhookUrl }: ConnectSetupCardProps) {
  // Hooks
  const { setup: copy } = useCopy(velocityAppContent).connect

  return (
    <DataCard title={copy.heading} subtitle={copy.intro}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <span className="text-body font-medium text-foreground">{copy.webhookLabel}</span>
          <div className="group/row flex items-center gap-2">
            <code className="break-all rounded bg-muted px-1 py-0.5 font-mono text-caption text-foreground">
              {webhookUrl}
            </code>
            <CopyButton value={webhookUrl} what={copy.webhookLabel} />
          </div>
          <p className="text-caption text-muted-foreground">{copy.webhookHelp}</p>
        </div>

        <div className="flex flex-col gap-1">
          <span className="text-body font-medium text-foreground">{copy.secretLabel}</span>
          <p className="text-caption text-muted-foreground">{copy.secretHelp}</p>
        </div>
      </div>
    </DataCard>
  )
}
