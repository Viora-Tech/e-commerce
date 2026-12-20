'use client'

import {
  contractBlocks,
  SIGNATURE_HEIGHT,
  SIGNATURE_WIDTH,
  signaturePath,
} from '@commerce/core/contracts'
import { useEffect, useState } from 'react'
import { CK_CARD, CK_HEADING, CK_LINK } from '@/lib/checkout-classes'
import { contractViewedAction } from '@/lib/contract-actions'
import type { ContractView } from '@/lib/contract-view'
import { useContractCopy } from '@/lib/use-contract-copy'
import ContractFacts from './contract-facts'
import ContractSignForm from './contract-sign-form'

type ContractReaderProps = { token: string; contract: ContractView; locale: string }

/** What a person does on a page and a link preview or a mail scanner does not. */
const GESTURES = ['pointerdown', 'touchmove', 'wheel', 'keydown'] as const

/** A company's private contract page: the facts, the text, and signing it or the signature given. */
export default function ContractReader({ token, contract, locale }: ContractReaderProps) {
  // Hooks
  const copy = useContractCopy(locale)
  const [signed, setSigned] = useState(contract.signed)
  useEffect(() => {
    if (signed) return
    const stop = new AbortController()
    const handleGesture = (e: Event) => {
      if (!e.isTrusted || document.visibilityState !== 'visible') return
      stop.abort()
      contractViewedAction(token).catch(() => undefined)
    }
    for (const name of GESTURES) {
      document.addEventListener(name, handleGesture, { passive: true, signal: stop.signal })
    }
    return () => stop.abort()
  }, [token, signed])

  // Event handlers
  const handleSigned = (next: NonNullable<ContractView['signed']>) => {
    setSigned(next)
    window.scrollTo({ top: 0 })
  }

  // Render logic
  return (
    <main className="flex flex-1 flex-col gap-5 pt-6">
      <div className="flex flex-col gap-1">
        <h1 className={`${CK_HEADING} text-[1.5rem]! break-words`}>{contract.name}</h1>
        <p className="text-ck-muted">{copy.from(contract.storeName, contract.companyName)}</p>
      </div>
      {signed ? (
        <section role="status" className={`${CK_CARD} flex flex-col gap-1 p-4`}>
          <h2 className={`${CK_HEADING} text-[1.125rem]! text-ck-success!`}>
            {copy.signed.heading}
          </h2>
          <p className="text-ck-muted">{copy.signed.body(contract.storeName)}</p>
          <svg
            role="img"
            aria-label={copy.signed.by(signed.name)}
            viewBox={`0 0 ${SIGNATURE_WIDTH} ${SIGNATURE_HEIGHT}`}
            className="h-20! w-60! max-w-full text-ck-ink"
          >
            <path
              d={signaturePath(signed.signature)}
              fill="none"
              stroke="currentColor"
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <p className="font-medium break-words">{signed.name}</p>
          <p className="text-[0.8125rem] text-ck-muted">{copy.signed.on(signed.at)}</p>
        </section>
      ) : null}
      <ContractFacts contract={contract} locale={locale} />
      <article className={`${CK_CARD} flex flex-col gap-2 p-4`}>
        {contractBlocks(contract.text).map((b) =>
          b.kind === 'heading' ? (
            <h2 key={b.key} className={`${CK_HEADING} text-[0.9375rem]!`}>
              {b.text}
            </h2>
          ) : (
            <p key={b.key} className="break-words whitespace-pre-line text-ck-muted">
              {b.text}
            </p>
          ),
        )}
        <p className="pt-1">
          <a href={`/contract/${token}/pdf`} download className={CK_LINK}>
            {signed ? copy.downloadSigned : copy.download}
          </a>
        </p>
      </article>
      {signed ? (
        <div className="h-6" />
      ) : (
        <ContractSignForm
          token={token}
          contract={contract}
          locale={locale}
          onSigned={handleSigned}
        />
      )}
    </main>
  )
}
