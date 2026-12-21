import { Lock, Package, Tag } from 'lucide-react-native'
import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { useCopy } from '@/lib/copy'
import type { NewCode } from '@/lib/new-code'
import ChoiceRow from './choice-row'
import IconTile from './icon-tile'
import NewCodeHead from './new-code-head'
import PillButton from './pill-button'
import SoftField from './soft-field'
import TrayCard from './tray-card'

type NewCodeKindProps = { flow: NewCodeFlow; now: NewCode; onAgain: () => void }

/** "New code. What is it?", with what this member may not save switched off and why. */
export default function NewCodeKind({ flow, now, onAgain }: NewCodeKindProps) {
  // Hooks
  const copy = useCopy(newCodeCopy, newCodeHi)

  // Render logic
  const { products, stock } = flow.rights
  const allowed = products || stock

  return (
    <>
      <NewCodeHead title={allowed ? copy.kind.title : copy.locked.title} />
      <TrayCard inset="choices" gapClass="gap-2">
        <SoftField label={copy.kind.code} value={now.code} />
        {allowed ? (
          <>
            <ChoiceRow
              grey
              icon={Tag}
              label={copy.kind.box}
              body={products ? copy.kind.boxBody : copy.kind.boxLocked}
              disabled={!products}
              likely={now.shop ? copy.kind.looksLike : undefined}
              onPress={() => flow.pickKind('barcode')}
            />
            <ChoiceRow
              grey
              icon={Package}
              label={copy.kind.piece}
              body={stock ? copy.kind.pieceBody : copy.kind.pieceLocked}
              disabled={!stock}
              onPress={() => flow.pickKind('serial')}
            />
          </>
        ) : (
          <View className="flex-row items-center gap-3 p-3">
            <IconTile icon={Lock} />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text className="font-body-semibold text-row text-ink">{copy.locked.head}</Text>
              <Text className="font-body text-note text-muted">{copy.locked.body}</Text>
            </View>
          </View>
        )}
      </TrayCard>
      <PillButton
        label={copy.scanAgain}
        tone={allowed ? 'light' : 'accent'}
        arrow={!allowed}
        onPress={onAgain}
      />
    </>
  )
}
