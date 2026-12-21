import { Plus } from 'lucide-react-native'
import { useState } from 'react'
import { Text, View } from 'react-native'
import { newCodeHi } from '@/data/hi/new-code'
import { newCodeCopy } from '@/data/new-code'
import { useItemSearch } from '@/hooks/use-item-search'
import { useKept } from '@/hooks/use-kept'
import type { NewCodeFlow } from '@/hooks/use-new-code'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { type NewCode, RECENT, recentItems } from '@/lib/new-code'
import ChoiceRow from './choice-row'
import Divider from './divider'
import ErrorCard from './error-card'
import Eyebrow from './eyebrow'
import NewCodeHead from './new-code-head'
import NewCodeRow from './new-code-row'
import SearchField from './search-field'
import SkeletonRows from './skeleton-rows'
import StaggerItem from './stagger-item'
import TrayCard from './tray-card'

type NewCodeProductProps = { flow: NewCodeFlow; now: NewCode; locationId: string | null }

/** "Which product is it?": what was scanned just now, a search, or a product not in the list yet. */
export default function NewCodeProduct({ flow, now, locationId }: NewCodeProductProps) {
  // Hooks
  const copy = useCopy(newCodeCopy, newCodeHi)
  const recent = useKept(recentItems, RECENT)
  const [text, setText] = useState('')
  const { asking, found, hits } = useItemSearch(text, locationId)

  // Render logic
  const typed = text.trim() !== ''
  const items = typed ? hits : recent
  const nothing = asking !== '' && found.isSuccess && !found.isFetching && hits.length === 0

  return (
    <>
      <NewCodeHead
        title={copy.product.title}
        sub={fill(now.kind === 'serial' ? copy.serial : copy.barcode, { code: now.code })}
        onBack={flow.back}
      />
      <TrayCard inset="choices" gapClass="gap-2">
        <SearchField
          quiet
          value={text}
          placeholder={copy.product.search}
          clearLabel={copy.product.clear}
          onChange={setText}
        />
        {!typed && items.length > 0 ? (
          <View className="px-1 pt-1.5">
            <Eyebrow>{copy.product.recent}</Eyebrow>
          </View>
        ) : null}
        {items.length > 0 ? (
          <View>
            {items.map((item, i) => (
              <StaggerItem key={item.variantId} index={i}>
                {i > 0 ? <Divider /> : null}
                <NewCodeRow item={item} onPress={() => flow.pickItem(item)} />
              </StaggerItem>
            ))}
          </View>
        ) : null}
        {nothing ? (
          <Text
            accessibilityLiveRegion="polite"
            className="px-1 py-2 font-body text-body text-muted"
          >
            {fill(copy.product.none, { q: asking })}
          </Text>
        ) : null}
      </TrayCard>
      {typed && found.isPending ? <SkeletonRows rows={2} /> : null}
      {asking && found.isError ? (
        <ErrorCard message={errorMessage(found.error)} onRetry={() => found.refetch()} />
      ) : null}
      <TrayCard inset="list">
        <ChoiceRow
          icon={Plus}
          label={copy.product.add}
          body={copy.product.addBody}
          onPress={flow.toMake}
        />
      </TrayCard>
    </>
  )
}
