import { BULK_WRITE_FIELDS, type BulkWriteField } from '@commerce/ai/client'
import { z } from 'zod'
import type { SearchParams } from '@/lib/list-query'
import type { BulkWriteFrom } from '@/lib/routes'

/** Most products one run takes (the API's BULK_MAX). */
const RUN_MAX = 200
const FROM: readonly BulkWriteFrom[] = ['products', 'seo', 'readiness']

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? ''
}

/**
 * Products → Write with AI's address: `?ids=` starts a run for those products, `?job=` reopens
 * a run, `?fields=` and `?from=` set what it writes and where Back goes.
 */
export function parseBulkWriteParams(params: SearchParams) {
  const ids = [
    ...new Set(
      first(params.ids)
        .split(',')
        .filter((id) => z.uuid().safeParse(id).success),
    ),
  ].slice(0, RUN_MAX)
  const job = first(params.job)
  const jobId = z.uuid().safeParse(job).success ? job : null
  const fields = first(params.fields)
    .split(',')
    .filter((f): f is BulkWriteField => (BULK_WRITE_FIELDS as readonly string[]).includes(f))
  const rawFrom = first(params.from)
  const from = FROM.find((f) => f === rawFrom) ?? 'products'
  return { ids, jobId, fields, from }
}
