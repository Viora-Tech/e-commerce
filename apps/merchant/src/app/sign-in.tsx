import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Text, useWindowDimensions, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import SignInCodeStep from '@/components/sign-in-code-step'
import SignInEmailStep from '@/components/sign-in-email-step'
import SignInHero from '@/components/sign-in-hero'
import { authCopy } from '@/data/auth'
import { authHi } from '@/data/hi/auth'
import { useAuth } from '@/hooks/use-auth'
import { useKeyboardOpen } from '@/hooks/use-keyboard-open'
import { authApi, errorMessage } from '@/lib/auth-api'
import { BRAND } from '@/lib/brand-mark'
import { useCopy } from '@/lib/copy'
import { lastEmail, rememberEmail } from '@/lib/token-store'

/** Space under the form when the phone has no home bar, in dp. */
const MIN_BOTTOM = 24
/** Phones at least this tall (dp) have room for the example order under the headline. */
const ROOMY = 740

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Sign in (Figma V2): email, then the 6-digit code from it. */
export default function SignInScreen() {
  // Hooks
  const copy = useCopy(authCopy, authHi)
  const { signIn } = useAuth()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboardOpen()
  const { height } = useWindowDimensions()
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // The last email used here fills the field, unless the member already typed.
  useEffect(() => {
    lastEmail()
      .then((saved) => {
        if (saved) setEmail((now) => now || saved)
      })
      .catch(() => undefined)
  }, [])

  // Helpers
  const fail = (err: unknown) => setError(errorMessage(err) ?? copy.offline)

  // Event handlers
  const handleSend = async () => {
    const clean = email.trim().toLowerCase()
    if (!EMAIL.test(clean)) {
      setError(copy.badEmail)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await authApi.requestOtp(clean)
      await rememberEmail(clean)
      setEmail(clean)
      setCode('')
      setNotice(null)
      setStep('code')
    } catch (err) {
      fail(err)
    } finally {
      setBusy(false)
    }
  }

  const handleVerify = async () => {
    if (!/^\d{6}$/.test(code)) {
      setError(copy.badCode)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const { tokens } = await authApi.verifyOtp(email, code)
      // The gate in RootNavigator opens the tabs; with no store picked they send on to /stores.
      await signIn(tokens)
    } catch (err) {
      fail(err)
      setBusy(false)
    }
  }

  const handleResend = async () => {
    setError(null)
    try {
      await authApi.requestOtp(email)
      setNotice(copy.resent)
    } catch (err) {
      fail(err)
    }
  }

  const handleChangeEmail = () => {
    setStep('email')
    setCode('')
    setError(null)
    setNotice(null)
  }

  // Render logic
  const title = step === 'email' ? copy.headline : copy.codeTitle

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1"
      style={{ paddingTop: insets.top, backgroundColor: BRAND.stage }}
    >
      <SignInHero
        title={title}
        body={step === 'email' ? copy.subline : undefined}
        example={step === 'email' && !keyboard && height >= ROOMY}
      />
      <View
        className="gap-4 rounded-t-[2.125rem] bg-canvas px-5 pt-7"
        style={{ paddingBottom: Math.max(insets.bottom, MIN_BOTTOM) }}
      >
        {error ? (
          <Text accessibilityRole="alert" className="text-center font-body text-note text-bad">
            {error}
          </Text>
        ) : null}
        {notice ? <Text className="text-center font-body text-note text-ok">{notice}</Text> : null}
        {step === 'email' ? (
          <SignInEmailStep
            email={email}
            onEmailChange={setEmail}
            onSubmit={handleSend}
            busy={busy}
          />
        ) : (
          <SignInCodeStep
            email={email}
            code={code}
            onCodeChange={setCode}
            onSubmit={handleVerify}
            onResend={handleResend}
            onChangeEmail={handleChangeEmail}
            busy={busy}
          />
        )}
      </View>
    </KeyboardAvoidingView>
  )
}
