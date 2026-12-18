import { Redirect, Tabs } from 'expo-router'
import TabBar from '@/components/tab-bar'
import { useStores } from '@/hooks/use-stores'
import { colors } from '@/lib/theme'

const SCREEN_OPTIONS = { headerShown: false, sceneStyle: { backgroundColor: colors.canvas } }

/** The five tabs of Figma P1–P6 under the floating pill bar; no store picked sends to /stores. */
export default function TabsLayout() {
  // Hooks
  const stores = useStores()

  // Early returns
  if (stores.data && !stores.data.activeOrganizationId) return <Redirect href="/stores" />

  return (
    <Tabs screenOptions={SCREEN_OPTIONS} tabBar={(props) => <TabBar state={props.state} />}>
      <Tabs.Screen name="index" />
      <Tabs.Screen name="orders" />
      <Tabs.Screen name="products" />
      <Tabs.Screen name="search" />
      <Tabs.Screen name="store" />
    </Tabs>
  )
}
