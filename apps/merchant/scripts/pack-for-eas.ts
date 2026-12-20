#!/usr/bin/env bun
/**
 * Copies the app and only the workspace files it really uses into an empty folder, so EAS gets a
 * small stand-alone project instead of the whole monorepo (no shop code, no .env files).
 *
 *   bun apps/merchant/scripts/pack-for-eas.ts <empty folder outside the repo>
 *
 * Then in that folder: `npm install`, and `EAS_NO_VCS=1 EAS_PROJECT_ROOT="$PWD" eas build
 * --platform android --profile preview`. Versions are the ones installed here.
 */
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Glob, Transpiler } from 'bun'

const posix = (path: string) => path.replaceAll('\\', '/')
const app = posix(resolve(import.meta.dir, '..'))
const repo = posix(resolve(app, '../..'))
const out = process.argv[2] && posix(resolve(process.argv[2]))
if (!out || out.startsWith(`${repo}/`)) throw new Error('Give a folder outside the repo')
if (existsSync(out)) throw new Error(`${out} already exists`)

const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'))
const writeJson = (path: string, value: unknown) =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`)

function installedVersion(name: string, from: string): string {
  for (const folder of [from, repo]) {
    const path = `${folder}/node_modules/${name}/package.json`
    if (existsSync(path)) return readJson(path).version
  }
  throw new Error(`${name} is not installed`)
}

// Follow every import that is not type-only, from the app into the workspace packages.
const transpilers = { ts: new Transpiler({ loader: 'ts' }), tsx: new Transpiler({ loader: 'tsx' }) }
const queue = [...new Glob('src/**/*.{ts,tsx}').scanSync(app)]
  .filter((file) => !file.includes('.test.'))
  .map((file) => `${app}/${posix(file)}`)
const seen = new Set<string>()
const shared = new Map<string, Set<string>>()
const entries: [specifier: string, file: string][] = []
const npm = new Map<string, string>()

while (queue.length > 0) {
  const file = queue.pop() as string
  if (seen.has(file)) continue
  seen.add(file)
  const inApp = file.startsWith(`${app}/`)
  const [pkg = '', ...rest] = file.slice(`${repo}/packages/`.length).split('/')
  if (!inApp) shared.set(pkg, (shared.get(pkg) ?? new Set()).add(rest.join('/')))
  if (!/\.tsx?$/.test(file)) continue
  const transpiler = transpilers[file.endsWith('x') ? 'tsx' : 'ts']
  for (const { path } of transpiler.scanImports(readFileSync(file, 'utf8'))) {
    const workspace = path.startsWith('@commerce/')
    if (workspace || (!inApp && path.startsWith('.'))) {
      const target = posix(realpathSync(Bun.resolveSync(path, dirname(file))))
      if (workspace) entries.push([path, target])
      queue.push(target)
    } else if (!inApp) {
      const name = path
        .split('/')
        .slice(0, path.startsWith('@') ? 2 : 1)
        .join('/')
      npm.set(name, installedVersion(name, `${repo}/packages/${pkg}`))
    }
  }
}

mkdirSync(out, { recursive: true })
const APP_FILES =
  'app.config.ts babel.config.js eas.json global.css nativewind-env.d.ts tailwind.config.js src assets'
for (const name of APP_FILES.split(' ')) {
  cpSync(`${app}/${name}`, `${out}/${name}`, {
    recursive: true,
    filter: (path) => !/\.test\.|\.env/.test(path),
  })
}

// Android's closed-app alerts (app.config.ts); git-ignored, so it may not be there.
const firebase = 'google-services.json'
if (existsSync(`${app}/${firebase}`)) copyFileSync(`${app}/${firebase}`, `${out}/${firebase}`)

const manifest = readJson(`${app}/package.json`)
const dependencies = Object.fromEntries(npm)
for (const name of Object.keys(manifest.dependencies)) {
  if (!name.startsWith('@commerce/')) dependencies[name] = installedVersion(name, app)
}
for (const [pkg, files] of shared) {
  const { name, type } = readJson(`${repo}/packages/${pkg}/package.json`)
  const root = `${repo}/packages/${pkg}/`
  const exports = Object.fromEntries(
    entries
      .filter(([, file]) => file.startsWith(root))
      .map(([specifier, file]) => [
        `.${specifier.slice(name.length)}`,
        `./${file.slice(root.length)}`,
      ]),
  )
  for (const file of files) {
    mkdirSync(dirname(`${out}/shared/${pkg}/${file}`), { recursive: true })
    copyFileSync(`${root}${file}`, `${out}/shared/${pkg}/${file}`)
  }
  writeJson(`${out}/shared/${pkg}/package.json`, {
    name,
    version: '0.0.0',
    private: true,
    type,
    exports,
  })
  dependencies[name] = `file:./shared/${pkg}`
}
const devDependencies = Object.fromEntries(
  Object.keys(manifest.devDependencies)
    .filter((name) => !name.startsWith('@commerce/') && name !== 'vitest')
    .map((name) => [name, installedVersion(name, app)]),
)
writeJson(`${out}/package.json`, {
  name: 'koomerce-merchant',
  version: '0.0.0',
  private: true,
  main: manifest.main,
  dependencies,
  devDependencies,
  // expo-router's web parts ask for react-dom; npm would take a newer one than our React allows.
  overrides: { 'react-dom': dependencies.react },
})

const { extends: _base, ...tsconfig } = readJson(`${app}/tsconfig.json`)
const base = readJson(`${repo}/packages/config/tsconfig.base.json`)
tsconfig.compilerOptions = { ...base.compilerOptions, ...tsconfig.compilerOptions }
writeJson(`${out}/tsconfig.json`, tsconfig)
writeFileSync(
  `${out}/metro.config.js`,
  `const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')
const { withNativeWind } = require('nativewind/metro')
const config = getDefaultConfig(__dirname)
config.watchFolders = [path.resolve(__dirname, 'shared')]
module.exports = withNativeWind(config, { input: './global.css', inlineRem: 16 })
`,
)
for (const name of ['.gitignore', '.easignore']) {
  writeFileSync(`${out}/${name}`, 'node_modules\n.expo\n.env*\ndist\n')
}
console.log(
  `${out}: app files plus ${[...shared.values()].reduce((sum, set) => sum + set.size, 0)} shared files`,
)
