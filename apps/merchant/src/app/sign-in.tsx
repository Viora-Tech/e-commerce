import { useEffect, useState } from 'react'
import { KeyboardAvoidingView, Platform, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import SignInCodeStep from '@/components/sign-in-code-step'
import SignInEmailStep from '@/components/sign-in-email-step'
import { authCopy } from '@/data/auth'
import { authHi } from '@/data/hi/auth'
import { useAuth } from '@/hooks/use-auth'
import { authApi, errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { colors } from '@/lib/theme'
import { lastEmail, rememberEmail } from '@/lib/token-store'

/* Styled by hand: NativeWind maps className only on React Native's own views. */
const SAFE_AREA = { flex: 1, backgroundColor: colors.canvas }

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Sign in (Figma P19): email, then the 6-digit code from it. */
export default function SignInScreen() {
  // Hooks
  const copy = useCopy(authCopy, authHi)
  const { signIn } = useAuth()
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
    <SafeAreaView style={SAFE_AREA}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        className="flex-1 gap-4 px-6 pb-12 pt-24"
      >
        <View className="size-16 items-center justify-center rounded-[1.25rem] bg-night">
          <Text className="font-body-bold text-[1.75rem] text-white">K</Text>
        </View>
        <Text className="font-body-bold text-[2.125rem] leading-[2.5rem] tracking-title text-ink">
          {title}
        </Text>
        {step === 'email' ? (
          <Text className="font-body text-row text-muted">{copy.subline}</Text>
        ) : null}
        <View className="flex-1" />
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
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}
