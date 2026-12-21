import type { Overlay } from '@/lib/copy'
import type { authCopy } from '../auth'

export const authHi: Overlay<typeof authCopy> = {
  headline: 'अपना स्टोर\nफ़ोन से चलाएं',
  subline: 'ऑर्डर, शिपिंग, स्टॉक और चैट, कहीं से भी।',
  example: { title: 'नया ऑर्डर #2481', body: '₹2,499 · आशा', mark: 'उदाहरण' },
  emailLabel: 'काम वाला ईमेल',
  sendCode: 'लॉगिन कोड भेजें',
  sending: 'भेज रहे हैं…',
  newHere: 'Koomerce पर नए हैं? वेब पर अपना स्टोर बनाएं।',
  badEmail: 'वह ईमेल डालें जिससे आप साइन इन करते हैं।',
  codeTitle: 'अपना ईमेल देखें',
  codeBody: 'हमने {email} पर 6 अंकों का कोड भेजा है।',
  verify: 'साइन इन करें',
  verifying: 'साइन इन हो रहा है…',
  resend: 'नया कोड भेजें',
  resent: 'नया कोड भेज दिया।',
  changeEmail: 'दूसरा ईमेल इस्तेमाल करें',
  badCode: 'ईमेल में आए 6 अंक डालें।',
  offline: 'Koomerce से जुड़ नहीं सके। इंटरनेट देखकर फिर कोशिश करें।',
  codeLabel: '6 अंकों का कोड',
}
