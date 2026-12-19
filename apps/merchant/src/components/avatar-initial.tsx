import { Text, View } from 'react-native'
import { useTheme } from '@/hooks/use-theme'
import { avatarTint } from '@/lib/avatar-tint'
import { initials } from '@/lib/format'

type AvatarInitialProps = { name: string }

/** A customer's initials in a tinted circle (Figma V2 order row and order page). */
export default function AvatarInitial({ name }: AvatarInitialProps) {
  // Hooks
  const { scheme } = useTheme()

  // Render logic
  const tint = avatarTint(name, scheme)

  return (
    <View
      style={{ backgroundColor: tint.box }}
      className="size-11 items-center justify-center rounded-full"
    >
      <Text style={{ color: tint.word }} className="font-body-semibold text-body">
        {initials(name) || '?'}
      </Text>
    </View>
  )
}
