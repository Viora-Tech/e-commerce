/**
 * Writes src/procs/analytics_reports.json: the Analytics → Reports catalogue (`REPORTS`), as
 * `analytics.reports` answers it. Re-run when analytics-reports.ts changes.
 *   cd packages/api && bun ../../apps/api-rs/tools/reports.ts
 */
import { join } from 'node:path'
import { REPORTS } from '../../../packages/api/src/services/analytics-reports'

const text = JSON.stringify(REPORTS)
if (JSON.stringify(JSON.parse(text)) !== text) throw new Error('REPORTS does not survive JSON')
await Bun.write(join(import.meta.dir, '../src/procs/analytics_reports.json'), `${text}\n`)
console.log(`wrote ${REPORTS.length} reports`)
