import type { DnsRecord } from '@commerce/core/domains'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@commerce/ui/shadcn/table'
import CopyButton from '@/components/fields/copy-button'
import { domainsContent } from '@/data/domains'
import { useCopy } from '@/hooks/use-copy'

type DnsRecordsTableProps = {
  records: DnsRecord[]
}

/** The records to add at the registrar, inside the DNS check row; each value copies in one click. */
export default function DnsRecordsTable({ records }: DnsRecordsTableProps) {
  // Hooks
  const copy = useCopy(domainsContent.detail.records)

  // Render logic
  return (
    <div className="flex flex-col gap-2">
      <p className="text-caption text-muted-foreground">{copy.body}</p>
      <div className="overflow-x-auto rounded-lg border">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="w-28">{copy.columns.type}</TableHead>
              <TableHead>{copy.columns.name}</TableHead>
              <TableHead>{copy.columns.value}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {records.map((r) => (
              <TableRow key={`${r.type}-${r.name}`} className="align-top">
                <TableCell className="text-body">
                  <span className="font-mono font-semibold">{r.type}</span>
                  <span className="block text-caption text-muted-foreground">
                    {r.purpose === 'routing' ? copy.routing : copy.verification}
                  </span>
                </TableCell>
                <TableCell className="text-body">
                  <span className="flex items-center gap-1 font-mono">
                    <span className="break-all">{r.name}</span>
                    <CopyButton value={r.name} what={copy.columns.name} />
                  </span>
                </TableCell>
                <TableCell className="text-body">
                  <span className="flex items-center gap-1 font-mono">
                    <span className="break-all whitespace-normal">{r.value}</span>
                    <CopyButton value={r.value} what={copy.columns.value} />
                  </span>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
