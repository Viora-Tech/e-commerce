import { Redirect, Tabs } from 'expo-router'
import { useReducedMotion } from 'react-native-reanimated'
import TabBar from '@/components/tab-bar'
import { useStores } from '@/hooks/use-stores'
import { useTheme } from '@/hooks/use-theme'

/** The five tabs of Figma P1–P6 under the floating pill bar; no store picked sends to /stores. */
export default function TabsLayout() {
  // Hooks
  const stores = useStores()
  const { colors } = useTheme()
  const reduced = useReducedMotion()

  // Early returns
  if (stores.data && !stores.data.activeOrganizationId) return <Redirect href="/stores" />

  // Render logic
  // A quick cross-fade between tabs, so a tap on the bar never snaps the whole page at once.
  const options = {
    headerShown: false,
    sceneStyle: { backgroundColor: colors.canvas },
    animation: reduced ? ('none' as const) : ('fade' as const),
  }

  return (
    <Tabs screenOptions={options} tabBar={(props) => <TabBar state={props.state} />}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="orders" />
      <Tabs.Screen name="products" />
      <Tabs.Screen name="search" />
      <Tabs.Screen name="store" />
    </Tabs>
  )
}
