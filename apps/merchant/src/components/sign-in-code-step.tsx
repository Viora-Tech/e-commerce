import { Text, View } from 'react-native'
import { authCopy } from '@/data/auth'
import { authHi } from '@/data/hi/auth'
import { fill, useCopy } from '@/lib/copy'
import PillButton from './pill-button'
import PressScale from './press-scale'
import TextField from './text-field'

type SignInCodeStepProps = {
  email: string
  code: string
  onCodeChange: (code: string) => void
  onSubmit: () => void
  onResend: () => void
  onChangeEmail: () => void
  busy: boolean
}

/** Step 2 of sign-in: the 6-digit code from the email, resend and use another email. */
export default function SignInCodeStep({
  email,
  code,
  onCodeChange,
  onSubmit,
  onResend,
  onChangeEmail,
  busy,
}: SignInCodeStepProps) {
  // Hooks
  const copy = useCopy(authCopy, authHi)

  // Event handlers
  const handleChange = (text: string) => onCodeChange(text.replace(/\D/g, '').slice(0, 6))

  return (
    <>
      <Text className="font-body text-row text-muted">{fill(copy.codeBody, { email })}</Text>
      <TextField
        label={copy.codeLabel}
        value={code}
        onChangeText={handleChange}
        placeholder={copy.codePlaceholder}
        keyboardType="number-pad"
        autoComplete="one-time-code"
        textContentType="oneTimeCode"
        maxLength={6}
        autoFocus
        centered
        returnKeyType="done"
        onSubmitEditing={onSubmit}
      />
      <PillButton
        arrow
        label={busy ? copy.verifying : copy.verify}
        onPress={onSubmit}
        busy={busy}
        haptic
      />
      <View className="flex-row flex-wrap justify-center gap-x-6 gap-y-2">
        <PressScale
          accessibilityRole="button"
          hitSlop={8}
          onPress={onResend}
          className="min-h-11 justify-center"
        >
          <Text className="font-body-medium text-small text-ink">{copy.resend}</Text>
        </PressScale>
        <PressScale
          accessibilityRole="button"
          hitSlop={8}
          onPress={onChangeEmail}
          className="min-h-11 justify-center"
        >
          <Text className="font-body-medium text-small text-ink">{copy.changeEmail}</Text>
        </PressScale>
      </View>
    </>
  )
}
