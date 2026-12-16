import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import WorkerUrlProvider from '@/components/layout/worker-url-provider'
import { useWorkerUrl } from './use-worker-url'

function Address() {
  return <code>{useWorkerUrl()}/webhooks</code>
}

const tsxFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? tsxFiles(join(dir, e.name))
      : e.name.endsWith('.tsx')
        ? [join(dir, e.name)]
        : [],
  )

describe('the worker address shown to merchants', () => {
  it('is the one the server hands to the layout', () => {
    const html = renderToStaticMarkup(
      <WorkerUrlProvider url="https://api.example.com">
        <Address />
      </WorkerUrlProvider>,
    )
    expect(html).toBe('<code>https://api.example.com/webhooks</code>')
  })

  it('is never read from the build inside a component', () => {
    const bad = tsxFiles(join(__dirname, '../components')).filter((f) =>
      readFileSync(f, 'utf8').includes('process.env.NEXT_PUBLIC_WORKER_URL'),
    )
    expect(bad).toEqual([])
  })
})
