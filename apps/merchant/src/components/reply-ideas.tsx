import { Sparkles } from 'lucide-react-native'
import { ActivityIndicator, ScrollView, Text, View } from 'react-native'
import { inboxHi } from '@/data/hi/inbox'
import { inboxCopy } from '@/data/inbox'
import { useAiAvailable, useQuickReplies, useSuggestReplies } from '@/hooks/use-inbox'
import { useTheme } from '@/hooks/use-theme'
import { errorMessage } from '@/lib/auth-api'
import { useCopy } from '@/lib/copy'
import { ICON_STROKE, pillShadow } from '@/lib/theme'
import PressScale from './press-scale'

type ReplyIdeasProps = {
  conversationId: string
  /** The shopper's message that waits for an answer; null when the store spoke last. */
  waitingFor: string | null
  /** Puts the words in the box. Nothing is sent. */
  onPick: (body: string) => void
}

/**
 * Above the box (Figma V2 "Suggested replies"): the store's saved replies, and AI drafts. The AI
 * spends the store's allowance, so it is asked only when the button is tapped.
 */
export default function ReplyIdeas({ conversationId, waitingFor, onPick }: ReplyIdeasProps) {
  // Hooks
  const copy = useCopy(inboxCopy, inboxHi)
  const { colors } = useTheme()
  const quick = useQuickReplies(true)
  const ai = useAiAvailable(true)
  const suggest = useSuggestReplies(conversationId)

  // Event handlers
  const handleSuggest = () => {
    if (waitingFor && !suggest.isPending) suggest.mutate(waitingFor)
  }

  // Render logic
  const { chat } = copy
  // Drafts for an older message are dropped as soon as the shopper writes again.
  const drafts = suggest.data?.forMessageId === waitingFor ? suggest.data.replies : null
  const canAsk = ai.data === true && waitingFor !== null && drafts === null
  const saved = quick.data ?? []
  const pills = [
    ...(drafts ?? []).map((body, i) => ({ key: `ai-${i}`, label: body, body })),
    ...saved.map((q) => ({ key: q.id, label: q.title, body: q.body })),
  ]
  const hint = suggest.isError
    ? (errorMessage(suggest.error) ?? chat.suggestFailed)
    : drafts?.length === 0
      ? chat.noSuggestions
      : canAsk
        ? chat.suggestHint
        : null

  // Early returns
  if (!canAsk && pills.length === 0 && !hint) return null

  return (
    <View className="gap-1.5">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-1.5 px-4 py-1"
      >
        {canAsk ? (
          <PressScale
            haptic
            accessibilityRole="button"
            accessibilityHint={chat.suggestHint}
            accessibilityState={{ busy: suggest.isPending, disabled: suggest.isPending }}
            disabled={suggest.isPending}
            onPress={handleSuggest}
            className="min-h-11 flex-row items-center gap-2 rounded-full bg-strong px-4"
          >
            {suggest.isPending ? (
              <ActivityIndicator size="small" color={colors['on-strong']} />
            ) : (
              <Sparkles size={16} color={colors['on-strong']} strokeWidth={ICON_STROKE} />
            )}
            <Text className="font-body-medium text-note text-on-strong">{chat.suggest}</Text>
          </PressScale>
        ) : null}
        {pills.map((p) => (
          <PressScale
            key={p.key}
            accessibilityRole="button"
            accessibilityLabel={p.body}
            onPress={() => onPick(p.body)}
            style={pillShadow(colors)}
            className="min-h-11 max-w-[17.5rem] justify-center rounded-full bg-surface px-4"
          >
            <Text numberOfLines={1} className="font-body-medium text-note text-ink">
              {p.label}
            </Text>
          </PressScale>
        ))}
      </ScrollView>
      {hint ? <Text className="px-5 font-body text-mini text-muted">{hint}</Text> : null}
    </View>
  )
}
