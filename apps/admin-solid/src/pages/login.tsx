import { useNavigate, useSearch } from '@tanstack/solid-router'
import { createSignal, Show } from 'solid-js'
import { loginContent } from '@/data/login'
import { auth } from '~/lib/auth'
import { useCopy } from '~/lib/copy'
import { queryClient } from '~/lib/query'
import { Button } from '~/ui/button'
import { Input } from '~/ui/input'

/**
 * Sign in with an email code (Better Auth email OTP, as the Next login page). On localhost in
 * development the admin server can hand the code back (/api/dev/otp), so a developer is not
 * reading the server log; anywhere else that endpoint answers 404 and the field stays empty.
 */
export default function LoginPage() {
  const copy = useCopy(loginContent)
  const search = useSearch({ from: '/login' })
  const navigate = useNavigate()
  const [email, setEmail] = createSignal('')
  const [code, setCode] = createSignal('')
  const [step, setStep] = createSignal<'email' | 'code'>('email')
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)

  const send = async (e: SubmitEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await auth.sendCode(email().trim())
      setStep('code')
      if (import.meta.env.DEV) {
        const res = await fetch(`/api/dev/otp?email=${encodeURIComponent(email().trim())}`)
        if (res.ok) setCode(((await res.json()) as { otp: string }).otp)
      }
    } catch {
      setError(copy.sendFailed)
    } finally {
      setBusy(false)
    }
  }
  const verify = async (e: SubmitEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await auth.signIn(email().trim(), code().trim())
      await queryClient.invalidateQueries()
      navigate({ to: search().next ?? '/orders' })
    } catch {
      setError(copy.wrongCode)
      setBusy(false)
    }
  }

  return (
    <main class="flex min-h-svh items-center justify-center bg-sidebar p-4">
      <div class="flex w-full max-w-96 flex-col gap-6 rounded-xl surface-card p-6">
        <Show
          when={step() === 'code'}
          fallback={
            <form class="flex flex-col gap-4" onSubmit={send}>
              <div class="flex flex-col gap-1">
                <h1 class="text-page-title">{copy.signIn.title}</h1>
                <p class="text-body text-muted-foreground">{copy.signIn.body}</p>
              </div>
              <label class="flex flex-col gap-1.5 text-body font-medium">
                {copy.email}
                <Input id="login-email" type="email" required autocomplete="email" placeholder={copy.emailPlaceholder} value={email()} onInput={(e) => setEmail(e.currentTarget.value)} />
              </label>
              <Button type="submit" loading={busy()}>{busy() ? copy.sending : copy.signIn.submit}</Button>
            </form>
          }
        >
          <form class="flex flex-col gap-4" onSubmit={verify}>
            <div class="flex flex-col gap-1">
              <h1 class="text-page-title">{copy.otp.title}</h1>
              <p class="text-body text-muted-foreground">{copy.otp.sentTo(email())}</p>
            </div>
            <label class="flex flex-col gap-1.5 text-body font-medium">
              {copy.otp.label}
              <Input inputmode="numeric" autocomplete="one-time-code" maxLength={6} required value={code()} onInput={(e) => setCode(e.currentTarget.value)} />
            </label>
            <Button type="submit" loading={busy()}>{busy() ? copy.otp.verifying : copy.otp.submit}</Button>
            <button type="button" class="text-body text-muted-foreground hover:text-foreground" onClick={() => setStep('email')}>
              {copy.otp.differentEmail}
            </button>
          </form>
        </Show>
        <Show when={error()}>
          <p role="alert" class="text-body text-destructive">{error()}</p>
        </Show>
      </div>
    </main>
  )
}
