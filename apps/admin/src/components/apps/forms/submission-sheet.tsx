'use client'

import {
  answerLine,
  type CustomFormField,
  isAgreement,
  isSignature,
} from '@commerce/plugin-forms/types'
import { Download } from '@commerce/ui/icons'
import { Button } from '@commerce/ui/shadcn/button'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@commerce/ui/shadcn/sheet'
import { toast } from 'sonner'
import { saveFile } from '@/components/apps/gst-invoices/save-file'
import SignatureDrawing from '@/components/contracts/signature-drawing'
import { formsContent } from '@/data/forms'
import { useCopy, useLocale } from '@/hooks/use-copy'
import { api } from '@/lib/api-client'
import { errorText } from '@/lib/api-errors'
import { formatDateTime } from '@/lib/format-date'

export type SubmissionView = Awaited<ReturnType<typeof api.forms.custom.submissions>>[number]

type SubmissionSheetProps = {
  fields: CustomFormField[]
  submission: SubmissionView | null
  onClose: () => void
}

/** One submission in full: every answer under its label, and each uploaded file to download. */
export default function SubmissionSheet({ fields, submission, onClose }: SubmissionSheetProps) {
  // Hooks
  const copy = useCopy(formsContent.answers)
  const locale = useLocale()

  // Event handlers
  const handleDownload = async (index: number) => {
    if (!submission) return
    try {
      saveFile(await api.forms.custom.file({ submissionId: submission.id, index }))
    } catch (err) {
      toast.error(errorText(err, copy.downloadFailed))
    }
  }

  // Render logic
  return (
    <Sheet open={submission !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <SheetContent
        side="right"
        className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-xl"
      >
        {submission ? (
          <>
            <div className="flex flex-col gap-1 border-b border-line px-6 py-4">
              <SheetTitle className="text-page-title text-ink-strong">
                {submission.submitterName || copy.sheetTitle}
              </SheetTitle>
              <SheetDescription className="text-body text-muted-foreground">
                {copy.sheetDescription(formatDateTime(submission.createdAt, locale))}
              </SheetDescription>
            </div>
            <dl className="flex flex-col gap-4 px-6 py-5">
              {fields.map((f) => {
                const files = submission.files.filter((x) => x.key === f.key)
                const value = submission.data[f.key]
                return (
                  <div key={f.key} className="flex flex-col gap-1">
                    <dt className="text-caption text-muted-foreground">{f.label}</dt>
                    <dd className="text-body text-ink-strong">
                      {f.type === 'file' ? (
                        files.length > 0 ? (
                          <span className="flex flex-col items-start gap-1">
                            {files.map((x) => (
                              <Button
                                key={x.index}
                                variant="outline"
                                size="sm"
                                onClick={() => handleDownload(x.index)}
                              >
                                <Download className="size-4" aria-hidden="true" />
                                {x.filename}
                              </Button>
                            ))}
                          </span>
                        ) : (
                          <span className="text-muted-foreground">{copy.blank}</span>
                        )
                      ) : isAgreement(value) ? (
                        <span className="flex flex-col gap-1">
                          <span className="whitespace-pre-wrap break-words">{value.text}</span>
                          <span className="text-caption text-muted-foreground">
                            {copy.agreedAt(formatDateTime(value.at, locale))}
                          </span>
                        </span>
                      ) : isSignature(value) ? (
                        <span className="flex flex-col items-start gap-1">
                          <span className="rounded-md border border-hairline bg-background p-2">
                            <SignatureDrawing
                              signature={value.strokes}
                              label={copy.signature(value.name)}
                            />
                          </span>
                          <span className="text-caption text-muted-foreground">
                            {copy.signedBy(value.name, formatDateTime(value.at, locale))}
                          </span>
                        </span>
                      ) : answerLine(value) ? (
                        <span className="whitespace-pre-wrap break-words">{answerLine(value)}</span>
                      ) : (
                        <span className="text-muted-foreground">{copy.blank}</span>
                      )}
                    </dd>
                  </div>
                )
              })}
            </dl>
          </>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}
