import type { Overlay } from '@/lib/copy'
import type { settingsCopy } from '../settings'

export const settingsHi: Overlay<typeof settingsCopy> = {
  title: 'सेटिंग्स',
  account: 'साइन इन है',
  switchStore: 'स्टोर',
  switchMeta: 'बदलें',
  onThisPhone: 'इस फ़ोन पर',
  version: 'ऐप वर्शन {v}',
}
