'use client'

import type { Signature } from '@commerce/core/contracts'
import { Button } from '@commerce/ui/shadcn/button'
import { Dialog, DialogDescription, DialogTitle } from '@commerce/ui/shadcn/dialog'
import { useState } from 'react'
import ContractText from '@/components/contracts/contract-text'
import SignatureDrawing from '@/components/contracts/signature-drawing'
import DataCard from '@/components/layout/data-card'
import DialogContent from '@/components/layout/dialog-content'
import DialogFooter from '@/components/layout/dialog-footer'
import DialogHeader from '@/components/layout/dialog-header'
import { affiliatesContent } from '@/data/affiliates'
import { useCopy, useFormat } from '@/hooks/use-copy'

type SignedTermsCardProps = {
  /** The copy they signed on the signup page; null when they never signed one. */
  signed: { name: string; at: string; signature: Signature; text: string } | null
  /** How they joined, for the line shown when nothing was signed. */
  source: 'applied' | 'added' | 'enrolled'
}

/**
 * On an affiliate's page: the program terms they signed (name, time, drawn signature) and the
 * signed text in a popup, exactly as it read then. Affiliates from before signed terms, added by
 * the merchant or joined through Share and earn have none, and are never asked to sign.
 */
export default function SignedTermsCard({ signed, source }: SignedTermsCardProps) {
  // Hooks
  const { detail } = useCopy(affiliatesContent)
  const fmt = useFormat()
  const [open, setOpen] = useState(false)

  // Early returns
  const t = detail.signedTerms
  if (!signed) {
    return (
      <DataCard title={t.title}>
        <p className="text-body text-muted-foreground">{t.none[source]}</p>
      </DataCard>
    )
  }

  // Render logic
  return (
    <DataCard
      title={t.title}
      action={
        <Button variant="outline" onClick={() => setOpen(true)}>
          {t.view}
        </Button>
      }
    >
      <div className="flex flex-col gap-0.5">
        <SignatureDrawing signature={signed.signature} label={t.signatureOf(signed.name)} />
        <p className="text-body-strong text-ink-strong">{signed.name}</p>
        <p className="text-caption text-muted-foreground">
          {t.signedOn(fmt.dateTime(signed.at))}
        </p>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent size="wide">
          <DialogHeader>
            <DialogTitle>{t.dialogTitle}</DialogTitle>
            <DialogDescription>
              {t.dialogBody(signed.name, fmt.dateTime(signed.at))}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 rounded-lg border border-border bg-background p-5">
            <ContractText text={signed.text} />
            <div className="flex flex-col gap-0.5 pt-3">
              <SignatureDrawing signature={signed.signature} label={t.signatureOf(signed.name)} />
              <p className="text-body-strong text-ink-strong">{signed.name}</p>
              <p className="text-caption text-muted-foreground">
                {t.signedOn(fmt.dateTime(signed.at))}
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t.close}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DataCard>
  )
}
