import { siteConfig } from '@commerce/config/site'
import { courierRechargesContent } from '@/data/courier-recharges'
import { translation } from '@/lib/i18n'

const kg = (grams: number) => `${(grams / 1000).toFixed(2)} kg`

export default [
  translation(courierRechargesContent, {
    kg,
    note: {
      title: 'कूरियर ने ज़्यादा चार्ज किया',
      weight: (charged, sent) => `कूरियर ने ${kg(charged)} चार्ज किया, आपने ${kg(sent)} भेजा`,
      chargedOnly: (charged) => `कूरियर ने ${kg(charged)} चार्ज किया`,
      extra: (amount) => `+${amount}`,
      billed: (booked, billed) => `बुकिंग ${booked} पर, बिल ${billed}`,
      when: (at) => `चार्ज हुआ ${at}`,
      zoneMode: (zone, mode) =>
        [zone ? `ज़ोन ${zone}` : null, mode ? `मोड ${mode}` : null].filter(Boolean).join(' · '),
      source: { api: 'कूरियर से', import: 'इम्पोर्ट किए बिल से' },
      dispute:
        'इस AWB और तराज़ू पर रखे पैक बॉक्स की फ़ोटो के साथ कूरियर से वज़न का विवाद (weight dispute) उठाएँ।',
      disputes: 'वज़न विवाद',
    },
    disputes: {
      title: 'वज़न विवाद',
      subtitle:
        'वे पार्सल जिन पर कूरियर ने बुकिंग से ज़्यादा चार्ज किया, या भेजे वज़न से ज़्यादा वज़न लगाया। हर AWB के लिए कूरियर से विवाद उठाएँ।',
      button: 'वज़न विवाद',
      resource: { singular: 'पार्सल', plural: 'पार्सल' },
      summary: (count, extra) => `${count} पार्सल पर दोबारा चार्ज · ${extra} ज़्यादा`,
      columns: {
        order: 'ऑर्डर',
        awb: 'AWB',
        courier: 'कूरियर',
        weight: 'भेजा → चार्ज',
        extra: 'ज़्यादा',
        charged: 'चार्ज की तारीख',
      },
      weightLine: (sent, charged) => `${sent} → ${charged}`,
      unknown: '—',
      copyWaybills: 'AWB कॉपी करें',
      copied: (n) => `${n} AWB कॉपी हुए`,
      copyFailed: 'कॉपी नहीं हो पाया। AWB चुनकर खुद कॉपी करें।',
      allCouriers: 'सभी कूरियर',
      empty: 'कोई दोबारा चार्ज हुआ पार्सल नहीं',
      emptyBody:
        'जब कूरियर किसी पार्सल पर बुकिंग से ज़्यादा चार्ज करे, वह यहाँ दिखेगा। Shiprocket के बिल अपने आप पढ़े जाते हैं; बाकी के लिए Delhivery का वॉलेट एक्सपोर्ट या किसी भी कूरियर का बिल इम्पोर्ट करें।',
    },
    import: {
      button: 'कूरियर बिल इम्पोर्ट करें',
      title: 'कूरियर बिल इम्पोर्ट करें',
      body: `कूरियर का वॉलेट या बिलिंग एक्सपोर्ट अपलोड करें। ${siteConfig.brand.name} हर AWB को आपके शिपमेंट से मिलाता है, पार्सल की लागत अपडेट करता है और दोबारा लगा चार्ज दिखाता है।`,
      courier: 'कूरियर',
      file: 'बिल फ़ाइल',
      fileHelp:
        'Delhivery: One panel › Billing › Wallet transactions › Download (.xlsx)। कोई और कूरियर: AWB, Amount और Charged weight (kg) कॉलम वाली .xlsx या .csv।',
      fileChosen: (name, kb) => `${name} · ${kb} KB`,
      choose: 'फ़ाइल चुनें',
      submit: 'इम्पोर्ट करें',
      cancel: 'रद्द करें',
      busy: 'बिल पढ़ा जा रहा है…',
      tooLarge: 'फ़ाइल बहुत बड़ी है। छोटी तारीख़ सीमा का एक्सपोर्ट लें।',
      done: (matched, updated) => `${matched} पार्सल मिले · ${updated} अपडेट हुए`,
      unmatched: (n) => `फ़ाइल के ${n} AWB आपके शिपमेंट नहीं हैं।`,
      failed: 'यह फ़ाइल इम्पोर्ट नहीं हो पाई।',
      cardTitle: 'कूरियर बिल',
      cardBody:
        'Delhivery पिकअप के बाद पार्सल दोबारा तौलता है और वॉलेट से फिर चार्ज करता है। वे चार्ज मुनाफ़े और वज़न विवाद में लाने के लिए उसका वॉलेट एक्सपोर्ट इम्पोर्ट करें।',
    },
    product: {
      title: 'कूरियर इस प्रोडक्ट को बार-बार ज़्यादा वज़न पर चार्ज कर रहे हैं',
      body: (count, days, extra) =>
        `पिछले ${days} दिनों में इस प्रोडक्ट वाले ${count} पार्सल ज़्यादा वज़न पर चार्ज हुए (${extra} ज़्यादा)। इसका वज़न और बॉक्स का साइज़ जाँचें।`,
      parcel: (order, sent, charged) => `#${order} · ${sent} → ${charged}`,
      view: 'वज़न विवाद देखें',
    },
  }),
]
