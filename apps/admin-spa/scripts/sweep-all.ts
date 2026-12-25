/**
 * The full browser sweep in one command, for the owner: `bun run sweep:all` in apps/admin-spa.
 *
 * 1. Refuses to start unless ports 3100, 3200 and 3300 are free and at least 3 GB of memory is.
 * 2. Builds the SPA (skip with --no-build), then starts the Next admin (3200) and the SPA (3300),
 *    each in its own visible window.
 * 3. Opens a visible Chrome window on http://localhost:3200/login with a fresh, temporary profile.
 *    The owner signs in there themselves; this script never types an email or a code.
 * 4. Once the admin opens, takes that window's session cookie (kept in memory only), closes the
 *    window, adds the sweep's test records to the LOCAL database (scripts/sweep-fixtures.ts) and
 *    runs scripts/route-sweep.ts on every route: SPA vs Next screenshots, console errors, failed
 *    requests, headings. Partner pages (Meta, Google, WhatsApp, couriers, payments) are skipped.
 * 5. Always, even on Ctrl+C or an error: removes the test records, signs that session out,
 *    deletes the temporary profile and stops both servers by their process id.
 *
 * Results: ~/koomerce-sweeps/<date-time>/sweep.md (table), sweep.json, spa/ and next/ pictures.
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { seed, storeOf, unseed } from './sweep-fixtures'

const spaDir = path.resolve(import.meta.dir, '..')
const adminDir = path.resolve(spaDir, '../admin')
const NEXT = 'http://localhost:3200'
const SPA = 'http://localhost:3300'
const SIGN_IN_WAIT_MS = 20 * 60_000

const playwrightPath = path.resolve(
  spaDir,
  '../../node_modules/.bun/playwright-core@1.63.0/node_modules/playwright-core',
)
const { chromium } = (await import(playwrightPath)) as typeof import('playwright-core')

const say = (line: string) => console.log(`[sweep] ${line}`)

const portBusy = (port: number) =>
  new Promise<boolean>((resolve) => {
    const s = connect({ port, host: '127.0.0.1' })
    s.once('connect', () => {
      s.destroy()
      resolve(true)
    })
    s.once('error', () => resolve(false))
  })

function freeGb(): number {
  const r = spawnSync(
    'powershell',
    ['-NoProfile', '-Command', '(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory'],
    { encoding: 'utf8' },
  )
  return Number(r.stdout.trim()) / 1024 / 1024
}

/** A visible `cmd /k` window running `command` in `dir`; returns that window's process id. */
function startWindow(title: string, dir: string, command: string): number {
  const ps = `(Start-Process cmd -ArgumentList '/k','title ${title} && cd /d ${dir} && ${command}' -PassThru).Id`
  const r = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' })
  const pid = Number(r.stdout.trim())
  if (!pid) throw new Error(`Could not start ${title}: ${r.stderr}`)
  return pid
}

const stopWindow = (pid: number) =>
  spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })

async function waitFor(url: string, label: string, ms = 5 * 60_000) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    const ok = await fetch(url, { redirect: 'manual' })
      .then((r) => r.status < 500)
      .catch(() => false)
    if (ok) return
    await Bun.sleep(3000)
  }
  throw new Error(`${label} did not answer within ${ms / 60_000} minutes`)
}

// Preflight: one Next server at a time, and enough memory for it plus Chrome.
for (const port of [3100, 3200, 3300])
  if (await portBusy(port)) throw new Error(`Port ${port} is in use. Stop that server first.`)
const gb = freeGb()
if (gb < 3) throw new Error(`Only ${gb.toFixed(1)} GB free; the sweep needs 3 GB.`)

const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')
const out = path.join(os.homedir(), 'koomerce-sweeps', stamp)
mkdirSync(out, { recursive: true })

const pids: number[] = []
let profile = ''
let cookie = ''
let seeded = false
let cleaned = false

async function cleanUp() {
  if (cleaned) return
  cleaned = true
  if (seeded) {
    try {
      unseed()
      say('test records removed')
    } catch (err) {
      say(`COULD NOT remove the test records (ids eeeeeeee-0000-4000-8000-…): ${err}`)
    }
  }
  if (cookie)
    await fetch(`${NEXT}/api/auth/sign-out`, {
      method: 'POST',
      headers: { cookie, origin: NEXT, 'content-type': 'application/json' },
      body: '{}',
    }).catch(() => undefined)
  if (profile) rmSync(profile, { recursive: true, force: true })
  for (const pid of pids) stopWindow(pid)
  say('servers stopped')
}
process.on('SIGINT', () => {
  void cleanUp().then(() => process.exit(130))
})

try {
  if (!process.argv.includes('--no-build')) {
    say('building the SPA…')
    const b = spawnSync('node', ['node_modules/vite/bin/vite.js', 'build', '--logLevel', 'error'], {
      cwd: spaDir,
      stdio: 'inherit',
    })
    if (b.status !== 0) throw new Error('SPA build failed')
  }

  say('starting the Next admin (3200) and the SPA (3300)…')
  pids.push(startWindow('Next admin 3200', adminDir, 'bun run dev'))
  pids.push(startWindow('SPA 3300', spaDir, 'bun run serve'))
  await waitFor(`${NEXT}/login`, 'The Next admin')
  await waitFor(`${SPA}/`, 'The SPA')

  // The owner signs in by hand in a visible window; we only wait for the admin to open.
  profile = mkdtempSync(path.join(os.tmpdir(), 'koomerce-sweep-profile-'))
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chrome',
    headless: false,
    viewport: null,
  })
  const page = ctx.pages()[0] ?? (await ctx.newPage())
  await page.goto(`${NEXT}/login`)
  say('>>> Sign in in the Chrome window that just opened (localhost:3200), then pick the store.')
  const until = Date.now() + SIGN_IN_WAIT_MS
  let org: string | null = null
  while (Date.now() < until) {
    await Bun.sleep(2000)
    const url = page.url()
    const all = await ctx.cookies(NEXT)
    if (!all.some((c) => c.name.endsWith('better-auth.session_token'))) continue
    if (/\/(login|onboarding)/.test(url)) continue
    const header = all.map((c) => `${c.name}=${c.value}`).join('; ')
    const session = (await fetch(`${NEXT}/api/auth/get-session`, { headers: { cookie: header } })
      .then((r) => r.json())
      .catch(() => null)) as { session?: { activeOrganizationId?: string | null } } | null
    org = session?.session?.activeOrganizationId ?? null
    if (!org) continue
    cookie = header
    break
  }
  await ctx.close()
  if (!cookie || !org) throw new Error('Nobody signed in within 20 minutes')
  say('signed in; the Chrome window is closed, the sweep runs headless now')

  const urls = seed(storeOf(org))
  seeded = true
  writeFileSync(path.join(out, 'urls.json'), JSON.stringify(urls, null, 1))

  const sweep = spawn(
    'bun',
    ['scripts/route-sweep.ts', out, '--urls', path.join(out, 'urls.json')],
    {
      cwd: spaDir,
      stdio: 'inherit',
      env: { ...process.env, SWEEP_COOKIE: cookie },
    },
  )
  const code = await new Promise<number>((resolve) => sweep.on('exit', (c) => resolve(c ?? 1)))
  if (code !== 0) throw new Error(`route-sweep stopped with code ${code}`)
  say(`done: ${path.join(out, 'sweep.md')}`)
} finally {
  await cleanUp()
}
