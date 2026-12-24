import type { Overlay } from '@/lib/copy'
import type { settingsCopy } from '../settings'

export const settingsHi: Overlay<typeof settingsCopy> = {
  title: 'सेटिंग्स',
  account: 'साइन इन है',
  switchStore: 'स्टोर',
  switchMeta: 'बदलें',
  eyebrow: 'स्टोर',
  more: 'और',
  computer: 'ब्राउज़र में खोलें',
  computerMeta: 'थीम, GST',
  help: 'मदद',
  helpMeta: 'हमें लिखें',
  privacy: 'प्राइवेसी पॉलिसी',
  onThisPhone: 'इस फ़ोन पर',
  version: 'ऐप वर्शन {v}',
}
