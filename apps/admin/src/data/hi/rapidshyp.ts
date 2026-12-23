import { rapidshypAppContent } from '@/data/rapidshyp'
import { translation, untranslated } from '@/lib/i18n'

export default [
  translation(rapidshypAppContent, {
    connect: untranslated,
    overview: {
      title: 'ओवरव्यू',
      subtitle: 'आपका RapidShyp अकाउंट: वॉलेट, आज के पार्सल और पिकअप की जगहें।',
      notConnected: 'अभी जुड़ा नहीं है। शिपमेंट बुक करने के लिए अपने अकाउंट की जानकारी डालें।',
      connectCta: 'अकाउंट जोड़ें',
      rechargeWallet: 'वॉलेट रिचार्ज करें',
      rechargeUrl: 'https://app.rapidshyp.com/',
      tiles: {
        wallet: 'वॉलेट',
        recharge: 'रिचार्ज',
        lowAlert: (amount: string) => `${amount} से कम होने पर अलर्ट`,
        low: (amount: string) => `${amount} के अलर्ट से कम है। बुक करने से पहले रिचार्ज करें।`,
        notRecorded: 'दर्ज नहीं',
        notRecordedNote: 'RapidShyp बैलेंस नहीं बताता। कम बैलेंस के अलर्ट के लिए इसे डालें।',
        update: 'बदलें',
        bookedToday: 'आज बुक हुए',
        charged: (amount: string) => `${amount} लगे`,
        noneToday: 'आज अभी कुछ बुक नहीं हुआ',
        inTransit: 'रास्ते में',
        delayed: (n: number) => `${n} देर से`,
        noneDelayed: 'कोई भी तय तारीख से पीछे नहीं',
        rto: 'इस महीने RTO',
        rtoOf: (percent: string, n: number) => `${n} में से ${percent}`,
        noneThisMonth: 'इस महीने कुछ बुक नहीं हुआ',
      },
      recent: {
        title: 'हाल के शिपमेंट',
        viewAll: 'सब देखें',
        columns: { awb: 'AWB', order: 'ऑर्डर', status: 'स्थिति', updated: 'अपडेट' },
        empty: 'अभी कोई RapidShyp शिपमेंट नहीं। ऑर्डर → शिपमेंट से बुक करें।',
      },
      pickup: {
        title: 'पिकअप की जगहें',
        add: 'जोड़ें',
        default: 'डिफ़ॉल्ट',
        registered: 'रजिस्टर्ड',
        next: (when: string, n: number) => `अगला पिकअप: ${when} · ${n} पार्सल`,
        noNext: 'कोई पिकअप बुक नहीं',
        empty: 'अभी कोई पिकअप जगह नहीं। Connect पेज पर RapidShyp में रजिस्टर्ड निकनेम चुनें।',
      },
      connection: {
        title: 'कनेक्शन',
        edit: 'बदलें',
        storeName: 'स्टोर का नाम',
        apiKey: 'API key',
        works: 'चल रही है',
        saved: 'सेव है',
        tracking: 'ट्रैकिंग अपडेट',
        polled: 'दिन में कुछ बार जाँचे जाते हैं',
        pickupName: 'पिकअप जगह',
        unknown: 'सेट नहीं',
      },
      billBody:
        'RapidShyp पिकअप के बाद पार्सल दोबारा तौल सकता है और वॉलेट से फिर चार्ज कर सकता है। वे चार्ज मुनाफ़े और वज़न विवाद में लाने के लिए उसका बिल (AWB, Amount और Charged weight वाली .xlsx या .csv) इम्पोर्ट करें।',
      walletDialog: {
        title: 'RapidShyp वॉलेट बैलेंस',
        body: 'RapidShyp अपने API से बैलेंस नहीं बताता। कम बैलेंस का अलर्ट चलाने के लिए इसे RapidShyp पैनल से कॉपी करें।',
        label: 'बैलेंस',
        save: 'बैलेंस सेव करें',
        saved: 'बैलेंस सेव हो गया',
      },
    },
    pickupLocationsPage: {
      title: 'पिकअप की जगहें',
      subtitle:
        'RapidShyp आपके पार्सल कहाँ से उठाता है। हर नाम RapidShyp के पिकअप निकनेम से हूबहू मिलना चाहिए।',
      manage: 'जगहें संभालें',
      changeDefault: 'Connect पर बदलें',
      columns: {
        place: 'जगह',
        registered: 'RapidShyp में नाम',
        address: 'शहर और PIN कोड',
        next: 'अगला पिकअप',
      },
      next: (when: string, n: number) => `${when} · ${n} पार्सल`,
      none: 'कोई बुक नहीं',
      empty:
        'अभी कोई पिकअप जगह नहीं। Connect पेज पर RapidShyp में रजिस्टर्ड निकनेम चुनें, या किसी जगह पर कूरियर पिकअप चालू करें।',
    },
  }),
]
