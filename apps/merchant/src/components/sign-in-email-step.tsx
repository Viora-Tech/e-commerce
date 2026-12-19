import { Mail } from 'lucide-react-native'
import { Text } from 'react-native'
import { authCopy } from '@/data/auth'
import { authHi } from '@/data/hi/auth'
import { useCopy } from '@/lib/copy'
import PillButton from './pill-button'
import TextField from './text-field'

type SignInEmailStepProps = {
  email: string
  onEmailChange: (email: string) => void
  onSubmit: () => void
  busy: boolean
}

/** Step 1 of sign-in (Figma V2): the email field and "Send me a login code". */
export default function SignInEmailStep({
  email,
  onEmailChange,
  onSubmit,
  busy,
}: SignInEmailStepProps) {
  // Hooks
  const copy = useCopy(authCopy, authHi)

  return (
    <>
      <TextField
        label={copy.emailLabel}
        icon={Mail}
        value={email}
        onChangeText={onEmailChange}
        placeholder={copy.emailPlaceholder}
        keyboardType="email-address"
        autoComplete="email"
        textContentType="emailAddress"
        returnKeyType="send"
        onSubmitEditing={onSubmit}
      />
      <PillButton
        arrow
        label={busy ? copy.sending : copy.sendCode}
        onPress={onSubmit}
        busy={busy}
        haptic
      />
      <Text className="text-center font-body text-small text-muted">{copy.newHere}</Text>
    </>
  )
}
