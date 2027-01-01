'use client'

import type { DealTestDetail } from '@commerce/core/quantity-breaks'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import DataCard from '@/components/layout/data-card'
import { quantityBreaksExtrasContent } from '@/data/quantity-breaks-extras'
import { useCopy } from '@/hooks/use-copy'

type ResultsTiersCardProps = {
  detail: Pick<DealTestDetail, 'tiers' | 'addon'>
  /** Version B is no deal: its add-on row reads "—". */
  bNone: boolean
}

const pct = (n: number) => `${Math.round(n * 100)}%`

/** Which tier each version's orders reached, and how many ticked an add-on (Figma 1429:11163). */
export default function ResultsTiersCard({ detail, bNone }: ResultsTiersCardProps) {
  // Hooks
  const { results: copy } = useCopy(quantityBreaksExtrasContent)

  return (
    <DataCard title={copy.tiersTitle} subtitle={copy.tiersSubtitle}>
      {detail.tiers.length === 0 ? (
        <p className="text-body text-muted-foreground">{copy.tiersEmpty}</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{copy.tierColumn}</TableHead>
              <TableHead className="text-right">{copy.versionA}</TableHead>
              <TableHead className="text-right">{copy.versionB}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular-nums">
            {detail.tiers.map((t) => (
              <TableRow key={t.quantity}>
                <TableCell>{t.quantity === 0 ? copy.noTier : copy.tierItems(t.quantity)}</TableCell>
                <TableCell className="text-right">{pct(t.a)}</TableCell>
                <TableCell className="text-right">{pct(t.b)}</TableCell>
              </TableRow>
            ))}
            <TableRow>
              <TableCell>{copy.addonRow}</TableCell>
              <TableCell className="text-right">{pct(detail.addon.a)}</TableCell>
              <TableCell className="text-right">{bNone ? '—' : pct(detail.addon.b)}</TableCell>
            </TableRow>
          </TableBody>
        </Table>
      )}
    </DataCard>
  )
}
