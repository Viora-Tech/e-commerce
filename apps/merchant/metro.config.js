// Metro in the bun + turbo monorepo: watch the whole repo (workspace packages such as
// @commerce/api/client and @commerce/money are TypeScript sources), look in the app's own
// node_modules first, then the root, and always load React and React Native from this app so
// a hoisted library never pulls a second copy (the admin pins a different React).
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')
const { withNativeWind } = require('nativewind/metro')

const projectRoot = __dirname
const workspaceRoot = path.resolve(projectRoot, '../..')

const config = getDefaultConfig(projectRoot)

config.watchFolders = [workspaceRoot]
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, 'node_modules'),
  path.resolve(workspaceRoot, 'node_modules'),
]

const SINGLETONS = ['react', 'react-native']
const appOrigin = path.join(projectRoot, 'package.json')

config.resolver.resolveRequest = (context, moduleName, platform) => {
  const pinned = SINGLETONS.some((name) => moduleName === name || moduleName.startsWith(`${name}/`))
  return context.resolveRequest(
    pinned ? { ...context, originModulePath: appOrigin } : context,
    moduleName,
    platform,
  )
}

// Metro reads its cache for thousands of files at once, more than Windows lets one process open
// (EMFILE, and the app on the phone breaks on the next save). A queue keeps it to 200 at a time.
const MAX_OPEN = 200
const waiting = []
let open = 0

async function limited(run) {
  if (open >= MAX_OPEN) await new Promise((resolve) => waiting.push(resolve))
  else open += 1
  try {
    return await run()
  } finally {
    const next = waiting.shift()
    // The place passes straight to the next in line, so the count stays right.
    if (next) next()
    else open -= 1
  }
}

for (const store of config.cacheStores) {
  const get = store.get.bind(store)
  const set = store.set.bind(store)
  store.get = (key) => limited(() => get(key))
  store.set = (key, value) => limited(() => set(key, value))
}

// inlineRem 16: `rem` classes mean 16 dp, as on the web (NativeWind's default is 14).
module.exports = withNativeWind(config, { input: './global.css', inlineRem: 16 })
