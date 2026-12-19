// NativeWind v4: classes compile through the jsx runtime and its babel plugins.
// `nativewind/babel` names its plugins as bare strings, which Babel resolves from
// react-native-css-interop's own folder. Bun's isolated installs don't put those packages
// there, so the same plugins are listed here with paths resolved from packages that
// do depend on them.
const { createRequire } = require('node:module')

const fromNativewind = createRequire(require.resolve('nativewind/package.json'))
const fromInterop = createRequire(fromNativewind.resolve('react-native-css-interop/package.json'))
const fromExpoPreset = createRequire(require.resolve('babel-preset-expo/package.json'))

module.exports = (api) => {
  api.cache(true)
  return {
    presets: [['babel-preset-expo', { jsxImportSource: 'nativewind' }]],
    plugins: [
      fromInterop('react-native-css-interop/dist/babel-plugin').default,
      [
        fromExpoPreset.resolve('@babel/plugin-transform-react-jsx'),
        { runtime: 'automatic', importSource: 'react-native-css-interop' },
      ],
      require.resolve('react-native-reanimated/plugin'),
    ],
  }
}
