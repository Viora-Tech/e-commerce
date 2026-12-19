import { View } from 'react-native'

type DividerProps = {
  /** Starts after the row's avatar or icon, as in the order list. */
  inset?: boolean
}

/** The hairline between rows in a card. */
export default function Divider({ inset = false }: DividerProps) {
  return <View className={`h-px bg-line ${inset ? 'ml-[4.25rem] mr-3' : 'w-full'}`} />
}
