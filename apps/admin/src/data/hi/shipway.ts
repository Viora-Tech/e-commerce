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
      title: 'Shipway',
      subtitle: 'Shipway के कूरियरों पर रेट, बुकिंग, लेबल, पिकअप, रिटर्न और ट्रैकिंग।',
      notConnected: 'अभी जुड़ा नहीं है। शिपमेंट बुक करने के लिए अपने अकाउंट की जानकारी डालें।',
      connectCta: 'अपना अकाउंट जोड़ें',
      connected: 'जुड़ा है',
      connectedAndTested: 'जुड़ा है ✓ जाँचा गया',
      goToShipments: 'शिपमेंट वर्कस्पेस खोलें',
      goToShipmentsHelp: 'Orders → Shipments से हर Shipway शिपमेंट बुक करें, ट्रैक करें और संभालें।',
      capabilitiesHeading: 'यह ऐप क्या कर सकता है',
      capabilities: {
        serviceability: 'देखें कि PIN कोड पर डिलीवरी होती है या नहीं',
        rates: 'चेकआउट और Create shipment में हर Shipway कूरियर का लाइव दाम',
        create_shipment: 'एक ही कदम में शिपमेंट बुक करें, AWB और लेबल पाएं',
        label: 'शिपिंग लेबल छापें',
        pickup: 'अपने पार्सलों का पिकअप बुक करें, हर कूरियर के लिए एक',
        manifest: 'पिकअप से पहले बुक हुए ऑर्डर का मैनिफ़ेस्ट बनाएं',
        tracking: 'दिन में कुछ बार स्कैन अपने-आप ट्रैक करें',
        webhook: 'वेबहुक जोड़ने पर लगभग तुरंत ट्रैकिंग अपडेट पाएं',
        cancel: 'पिकअप से पहले शिपमेंट रद्द करें',
        reverse_pickup: 'ग्राहक के रिटर्न के लिए कूरियर पिकअप बुक करें',
      },
      notYetSupported: 'Shipway के लिए अभी उपलब्ध नहीं',
      notYetSupportedItems: [
        'डिलीवरी के दिन (Shipway के रेट में दिन नहीं होते; चेकआउट आपके अपने ट्रांज़िट दिन इस्तेमाल करता है)',
        'इस ऐप से फ़ेल डिलीवरी (NDR) के कदम (अभी Shipway पैनल इस्तेमाल करें)',
        'वॉलेट बैलेंस और हर पार्सल का बिल',
      ],
      insuranceTitle: 'इंश्योरेंस',
      insuranceBody:
        'Shipway अपने API से बुक हुए पार्सलों का इंश्योरेंस खुद करता है। ₹2,500 तक का पार्सल मुफ़्त कवर होता है। उससे ऊपर Shipway पूरी कीमत का लगभग 0.75% और 18% GST लेता है, ₹50,000 तक के पार्सल के लिए। Delivery options इसे अनुमान के रूप में दिखाता है; अपने पहले Shipway बिल पर यह चार्ज ज़रूर जाँचें।',
      webhookUrlLabel: 'ट्रैकिंग वेबहुक URL',
      webhookWhere: 'Shipway → Track → Tracking Webhooks में पेस्ट करें',
      webhookUrlHelp:
        'YOUR-WEBHOOK-TOKEN की जगह वह वेबहुक टोकन लिखें जो आपने Connect पेज (एडवांस्ड) पर डाला था, फिर पूरा पता Shipway में पेस्ट करें। कुछ भी बदलने से पहले हर पुश Shipway की ट्रैकिंग से मिलाया जाता है।',
      webhookTokenPlaceholder: 'YOUR-WEBHOOK-TOKEN',
      copied: 'कॉपी हो गया',
    },
  }),
]
