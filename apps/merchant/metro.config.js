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

// inlineRem 16: `rem` classes mean 16 dp, as on the web (NativeWind's default is 14).
module.exports = withNativeWind(config, { input: './global.css', inlineRem: 16 })
