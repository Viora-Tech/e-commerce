/**
 * Prints a Drizzle table's columns in the order `select()` returns them (TS key, SQL name, type),
 * for Rust copies of `tx.select().from(table)`.
 *   cd packages/api && bun ../../apps/api-rs/tools/cols.ts customer product
 */
import { join } from 'node:path'
import * as schema from '../../../packages/db/src/schema'

const API_DIR = join(import.meta.dir, '../../../packages/api')
const { getTableColumns } = await import(Bun.resolveSync('drizzle-orm', API_DIR))
for (const name of process.argv.slice(2)) {
  const table = (schema as Record<string, unknown>)[name]
  if (!table) throw new Error(`no table ${name}`)
  console.log(`## ${name}`)
  for (const [key, col] of Object.entries(getTableColumns(table) as Record<string, { name: string; columnType: string; dataType: string }>))
    console.log(`${key}\t${col.name}\t${col.columnType}\t${col.dataType}`)
}
