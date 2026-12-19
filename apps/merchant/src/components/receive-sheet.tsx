import { useState } from 'react'
import { Text, View } from 'react-native'
import { serialsHi } from '@/data/hi/serials'
import { serialsCopy } from '@/data/serials'
import type { ReceiveProblem } from '@/hooks/use-receive'
import { fill, useCopy } from '@/lib/copy'
import { count } from '@/lib/format'
import ConfirmSheet from './confirm-sheet'
import CountInput from './count-input'
import PillButton from './pill-button'
import StepButton from './step-button'

type ReceiveSheetProps = {
  open: boolean
  name: string
  location: string
  /** Units still to come in on this line. */
  left: number
  scanned: number
  busy: boolean
  problem: ReceiveProblem | null
  onReceive: (accepted: number) => void
  onCheck: () => void
  onClose: () => void
}

/**
 * How many units came in. It starts empty on purpose: the count is the member's, never taken from
 * the scans by itself, since a box without a readable label is still a box in stock.
 */
export default function ReceiveSheet({
  open,
  name,
  location,
  left,
  scanned,
  busy,
  problem,
  onReceive,
  onCheck,
  onClose,
}: ReceiveSheetProps) {
  // Hooks
  const { receive, queued, noAnswer } = useCopy(serialsCopy, serialsHi)
  const [units, setUnits] = useState(0)

  // Render logic
  const copy = receive.sheet
  const unsure = problem?.kind === 'unsure'
  const problems = {
    queued,
    unsure: receive.unsure,
    notSaved: receive.notSaved,
  }
  const error =
    units > left
      ? fill(copy.tooMany, { n: count(left) })
      : units > 0 && units < scanned
        ? fill(copy.tooFew, { n: count(scanned) })
        : !problem
          ? null
          : problem.kind === 'refused'
            ? (problem.message ?? noAnswer)
            : problem.kind === 'tooMany'
              ? fill(copy.tooMany, { n: count(problem.left) })
              : problem.kind === 'changed'
                ? fill(receive.changed, { n: count(problem.came), asked: count(problem.asked) })
                : problems[problem.kind]
  const quick = [
    { n: scanned, label: fill(copy.scanned, { n: count(scanned) }) },
    { n: left, label: fill(copy.all, { n: count(left) }) },
  ].filter((q, i) => q.n > 0 && (i === 0 || q.n !== scanned))
  const short = units - scanned

  return (
    <ConfirmSheet
      open={open}
      title={copy.title}
      body={fill(copy.body, { name, location })}
      confirmLabel={
        unsure
          ? copy.check
          : units > 0
            ? fill(copy.confirm, { n: count(units) })
            : copy.confirmEmpty
      }
      disabled={
        problem?.kind === 'queued' || (!unsure && (units < 1 || units > left || units < scanned))
      }
      busy={busy}
      error={error}
      onConfirm={unsure ? onCheck : () => onReceive(units)}
      onClose={onClose}
    >
      <View className="gap-2.5">
        <View className="flex-row items-center justify-between rounded-full bg-chip p-1.5">
          <StepButton
            kind="minus"
            size="large"
            label={copy.less}
            disabled={busy || units <= 0}
            onPress={() => setUnits(units - 1)}
          />
          <CountInput
            label={copy.count}
            value={units}
            emptyValue={0}
            onChange={setUnits}
            className="min-w-16 p-0 text-center font-body-semibold text-title tracking-title text-ink"
          />
          <StepButton
            kind="plus"
            size="large"
            label={copy.more}
            disabled={busy || units >= left}
            onPress={() => setUnits(units + 1)}
          />
        </View>
        <View className="flex-row flex-wrap gap-2">
          {quick.map((q) => (
            <PillButton
              key={q.label}
              label={q.label}
              tone="light"
              size="small"
              disabled={busy}
              onPress={() => setUnits(q.n)}
            />
          ))}
        </View>
      </View>
      {short > 0 && units <= left ? (
        <View className="rounded-tile bg-warn-soft px-3.5 py-3">
          <Text className="font-body-medium text-note text-warn-ink">
            {fill(copy.short, { n: count(short) })}
          </Text>
        </View>
      ) : null}
    </ConfirmSheet>
  )
}
