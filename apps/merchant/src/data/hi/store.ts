import type { Overlay } from '@/lib/copy'
import type { storeCopy } from '../store'

export const storeHi: Overlay<typeof storeCopy> = {
  title: 'स्टोर',
  online: 'ऑनलाइन',
  switchTitle: 'आपके स्टोर',
  switchEyebrow: 'स्टोर बदलें',
  current: 'अभी वाला',
  owner: 'मालिक',
  admin: 'एडमिन',
  member: 'स्टाफ़',
  pickTitle: 'स्टोर चुनें',
  notSetUp: 'अभी सेट नहीं हुआ',
  switching: 'बदल रहे हैं…',
  rows: {
    customers: 'ग्राहक',
    shipments: 'शिपमेंट',
    analytics: 'एनालिटिक्स',
    discounts: 'छूट',
    onlineStore: 'ऑनलाइन स्टोर',
    apps: 'ऐप्स',
    settings: 'सेटिंग्स',
  },
  language: 'भाषा',
  languageValue: 'हिंदी',
  signOut: 'साइन आउट',
  signOutBody: 'दोबारा साइन इन करने के लिए ईमेल से नया कोड चाहिए होगा।',
  noStores: 'आप अभी किसी स्टोर में नहीं हैं। मालिक से इनवाइट मांगें।',
}
