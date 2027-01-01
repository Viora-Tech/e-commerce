'use client'

import { Mic } from '@commerce/ui/icons'
import { useEffect, useRef, useState } from 'react'
import { assistantContent } from '@/data/assistant'
import { useCopy, useLocale } from '@/hooks/use-copy'

type DictationButtonProps = {
  /** The words heard so far, final once listening stops. */
  onText: (text: string) => void
  onListening: (listening: boolean) => void
  disabled: boolean
}

/** The browser's speech recogniser, only the parts used here (not in TypeScript's DOM types). */
type Recognition = {
  lang: string
  interimResults: boolean
  continuous: boolean
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onend: (() => void) | null
  onerror: (() => void) | null
  start: () => void
  stop: () => void
}
type RecognitionClass = new () => Recognition

function recognitionClass(): RecognitionClass | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as {
    SpeechRecognition?: RecognitionClass
    webkitSpeechRecognition?: RecognitionClass
  }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

const EQ_DELAY = ['[animation-delay:0ms]', '[animation-delay:150ms]', '[animation-delay:300ms]']

/**
 * Dictation for the Ask AI box (Beautiful UI Prompt Bar's mic, MIT): the browser's own speech
 * recognition, nothing sent anywhere else by us. Hidden where the browser has none.
 */
export default function DictationButton({ onText, onListening, disabled }: DictationButtonProps) {
  // Hooks
  const copy = useCopy(assistantContent)
  const locale = useLocale()
  const [supported, setSupported] = useState(false)
  const [listening, setListening] = useState(false)
  const recognition = useRef<Recognition | null>(null)
  useEffect(() => {
    setSupported(recognitionClass() !== null)
    return () => recognition.current?.stop()
  }, [])

  // Helpers
  const finish = () => {
    recognition.current = null
    setListening(false)
    onListening(false)
  }

  // Event handlers
  const handleClick = () => {
    if (recognition.current) {
      recognition.current.stop()
      return
    }
    const Klass = recognitionClass()
    if (!Klass) return
    const r = new Klass()
    r.lang = locale === 'hi' ? 'hi-IN' : 'en-IN'
    r.interimResults = true
    r.continuous = false
    r.onresult = (event) => {
      const text = Array.from(event.results)
        .map((result) => result[0]?.transcript ?? '')
        .join('')
      onText(text)
    }
    r.onend = finish
    r.onerror = finish
    recognition.current = r
    setListening(true)
    onListening(true)
    r.start()
  }

  // Early returns
  if (!supported) return null

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled && !listening}
      aria-pressed={listening}
      aria-label={listening ? copy.panel.stopDictate : copy.panel.dictate}
      title={listening ? copy.panel.stopDictate : copy.panel.dictate}
      className={`flex size-8 shrink-0 items-center justify-center rounded-lg transition-[background-color,color,scale] duration-150 active:scale-[0.94] disabled:opacity-50 ${listening ? 'bg-ai/15 text-ai' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
    >
      {listening ? (
        <span className="flex h-3.5 items-center gap-[0.156rem]" aria-hidden="true">
          {EQ_DELAY.map((delay) => (
            <span
              key={delay}
              className={`h-full w-[0.156rem] rounded-full bg-current animate-pulse motion-reduce:animate-none ${delay}`}
            />
          ))}
        </span>
      ) : (
        <Mic className="size-4" aria-hidden="true" />
      )}
    </button>
  )
}
