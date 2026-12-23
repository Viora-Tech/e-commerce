import { shipwayAppContent } from '@/data/shipway'
import { translation } from '@/lib/i18n'

export default [
  translation(shipwayAppContent, {
    connect: {
      title: 'Shipway जोड़ें',
      intro: 'अपना Shipway अकाउंट जोड़ने के लिए नीचे के तीन चरण पूरे करें। लगभग एक मिनट लगता है।',
      dashboardUrl: 'https://app.shipway.com/',
      signupUrl: 'https://app.shipway.com/register',
      openDashboard: 'Shipway खोलें',
      noAccount: 'Shipway अकाउंट नहीं है?',
      signUp: 'साइन अप करें',
      steps: {
        one: {
          title: 'अपनी License Key ढूँढें',
          body: 'Shipway में Profile, फिर Manage profile खोलें। वहाँ दिख रही License Key कॉपी करें।',
        },
        two: {
          title: 'इसे सुरक्षित रखें',
          body: 'आपके ईमेल और License Key से ही आपके अकाउंट पर बुकिंग हो सकती है, इसलिए इन्हें पासवर्ड मैनेजर में रखें और चैट में कभी शेयर न करें।',
          warning:
            'Shipway में टेस्ट मोड नहीं है: यहाँ से हुई हर बुकिंग असली पार्सल है, जिसका पैसा आपके Shipway वॉलेट से कटता है।',
        },
        three: {
          title: 'इसे नीचे पेस्ट करें',
          body: 'फ़ील्ड भरें, फिर "कनेक्शन जाँचें" दबाएँ। यह आपके Shipway वेयरहाउस भी ले आता है ताकि आप पिकअप वाला चुन सकें।',
        },
      },
      stepDone: 'हो गया',
      stepLabel: (n: number) => `चरण ${n}`,
      fields: {
        email: {
          label: 'Shipway ईमेल',
          help: 'वह ईमेल जिससे आप Shipway में साइन इन करते हैं।',
        },
        licenseKey: {
          label: 'License Key',
          help: 'Shipway → Profile → Manage profile से।',
        },
        warehouseId: {
          label: 'पिकअप वेयरहाउस ID',
          help: 'वह Shipway वेयरहाउस जहाँ से पार्सल उठते हैं। कनेक्शन जाँचने पर सूची दिखती है।',
          helpWithLocations: 'वह Shipway वेयरहाउस चुनें जहाँ से यह स्टोर भेजता है।',
        },
        returnWarehouseId: {
          label: 'रिटर्न वेयरहाउस ID',
          help: 'लौटे और RTO पार्सल कहाँ जाएँ। खाली छोड़ें तो पिकअप वेयरहाउस।',
        },
        originPincode: {
          label: 'भेजने का PIN कोड',
          help: 'आपके पिकअप वेयरहाउस का 6 अंकों का PIN कोड, रेट के लिए।',
        },
      },
      warehousesFetched: 'आपके Shipway वेयरहाउस नीचे आ गए हैं।',
      testConnection: 'कनेक्शन जाँचें',
      testing: 'जाँच हो रही है…',
      testHint: 'हम आपके अपने PIN कोड की जाँच करके और आपके वेयरहाउस पढ़कर यह देखते हैं। कुछ भी बुक नहीं होता।',
      advanced: {
        trigger: 'एडवांस्ड',
        baseUrlLabel: 'API बेस URL',
        baseUrlHelp: 'खाली छोड़ें।',
        webhookSecretLabel: 'वेबहुक टोकन',
        webhookSecretHelp:
          'तुरंत ट्रैकिंग अपडेट के लिए ज़रूरी। यहाँ कोई भी लंबा रैंडम टेक्स्ट लिखें, फिर उसे नीचे के वेबहुक पते के आखिर में ?token=आपका-टेक्स्ट जोड़ें। Shipway कोई सिग्नेचर नहीं भेजता, इसलिए इस टोकन के बिना आया पुश ठुकरा दिया जाता है।',
        webhookUrlLabel: 'ट्रैकिंग वेबहुक URL',
        webhookNeedsDomain:
          'वेबहुक तभी काम करते हैं जब आपका स्टोर किसी पब्लिक डोमेन पर लाइव हो; Shipway localhost या प्रीव्यू URL तक नहीं पहुँच सकता।',
      },
      rateLimited: 'बहुत ज़्यादा कोशिशें हुईं। कुछ मिनट रुककर फिर कोशिश करें।',
    },
    overview: {
      title: 'ओवरव्यू',
      subtitle: 'आपका Shipway अकाउंट: वॉलेट, आज के पार्सल और ट्रैकिंग आप तक कैसे पहुँचती है।',
      notConnected: 'अभी जुड़ा नहीं है। शिपमेंट बुक करने के लिए अपने अकाउंट की जानकारी डालें।',
      connectCta: 'अकाउंट जोड़ें',
      rechargeWallet: 'वॉलेट रिचार्ज करें',
      rechargeUrl: 'https://app.shipway.com/',
      tiles: {
        wallet: 'वॉलेट',
        recharge: 'रिचार्ज',
        lowAlert: (amount: string) => `${amount} से कम होने पर अलर्ट`,
        low: (amount: string) => `${amount} के अलर्ट से कम है। बुक करने से पहले रिचार्ज करें।`,
        notRecorded: 'दर्ज नहीं',
        notRecordedNote: 'Shipway बैलेंस नहीं बताता। कम बैलेंस के अलर्ट के लिए इसे डालें।',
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
        empty: 'अभी कोई Shipway शिपमेंट नहीं। ऑर्डर → शिपमेंट से बुक करें।',
      },
      connection: {
        title: 'कनेक्शन',
        edit: 'बदलें',
        account: 'अकाउंट',
        licenseKey: 'License Key',
        works: 'चल रही है',
        saved: 'सेव है',
        mode: 'मोड',
        liveOnly: 'सिर्फ़ लाइव, टेस्ट मोड नहीं',
        tracking: 'ट्रैकिंग अपडेट',
        webhookOn: 'मिल रहे हैं · वेबहुक चालू',
        polled: 'दिन में कुछ बार जाँचे जाते हैं',
        warehouse: 'पिकअप वेयरहाउस',
        returnWarehouse: 'रिटर्न वेयरहाउस',
        samePickup: 'पिकअप वाला ही',
        unknown: 'सेट नहीं',
      },
      billBody:
        'Shipway पिकअप के बाद पार्सल दोबारा तौल सकता है और वॉलेट से फिर चार्ज कर सकता है। वे चार्ज मुनाफ़े और वज़न विवाद में लाने के लिए उसका बिल (AWB, Amount और Charged weight वाली .xlsx या .csv) इम्पोर्ट करें।',
      walletDialog: {
        title: 'Shipway वॉलेट बैलेंस',
        body: 'Shipway अपने API से बैलेंस नहीं बताता। कम बैलेंस का अलर्ट चलाने के लिए इसे Shipway पैनल से कॉपी करें।',
        label: 'बैलेंस',
        save: 'बैलेंस सेव करें',
        saved: 'बैलेंस सेव हो गया',
      },
      insuranceTitle: 'इंश्योरेंस',
      insuranceBody:
        'Shipway अपने API से बुक हुए पार्सलों का इंश्योरेंस खुद करता है। ₹2,500 तक का पार्सल मुफ़्त कवर होता है। उससे ऊपर Shipway पूरी कीमत का लगभग 0.75% और 18% GST लेता है, ₹50,000 तक के पार्सल के लिए। Delivery options इसे अनुमान के रूप में दिखाता है; अपने पहले Shipway बिल पर यह चार्ज ज़रूर जाँचें।',
      webhookUrlLabel: 'ट्रैकिंग वेबहुक URL',
      webhookWhere: 'Shipway → Track → Tracking Webhooks में पेस्ट करें',
      webhookUrlHelp:
        'YOUR-WEBHOOK-TOKEN की जगह वह वेबहुक टोकन लिखें जो आपने Connect पेज (एडवांस्ड) पर डाला था, फिर पूरा पता Shipway में पेस्ट करें। कुछ भी बदलने से पहले हर पुश Shipway की ट्रैकिंग से मिलाया जाता है।',
      webhookTokenPlaceholder: 'YOUR-WEBHOOK-TOKEN',
    },
  }),
]
