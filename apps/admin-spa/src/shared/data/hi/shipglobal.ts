import { shipglobalAppContent, shipglobalBookingContent } from '@/data/shipglobal'
import { translation } from '@/lib/i18n'

export default [
  translation(shipglobalAppContent, {
    connect: {
      title: 'ShipGlobal जोड़ें',
      intro: 'अपने ShipGlobal अकाउंट से विदेश में ऑर्डर भेजें। तीन स्टेप, करीब पाँच मिनट।',
      dashboardUrl: 'https://v2.app.shipglobal.in/auth/login',
      signupUrl: 'https://v2.app.shipglobal.in/auth/signup',
      openDashboard: 'ShipGlobal खोलें',
      noAccount: 'ShipGlobal अकाउंट नहीं है?',
      signUp: 'साइन अप करें',
      steps: {
        one: {
          title: 'ShipGlobal में साइन इन करें',
          body: 'अपने ShipGlobal अकाउंट में साइन इन करें और उसकी KYC (GSTIN और IEC) पूरी करें, ताकि ShipGlobal आपके एक्सपोर्ट फ़ाइल कर सके।',
        },
        two: {
          title: 'API यूज़रनेम और पासवर्ड कॉपी करें',
          body: 'ShipGlobal में Settings › API खोलें और API यूज़रनेम और API पासवर्ड कॉपी करें। API सेक्शन न दिखे तो ShipGlobal सपोर्ट से पूछें।',
          warning:
            'ShipGlobal के API में टेस्ट मोड नहीं है: हर बुकिंग असली लेबल है, जिसका पैसा आपके ShipGlobal वॉलेट से कटता है।',
        },
        three: {
          title: 'नीचे डालें और एक्सपोर्ट की जानकारी जोड़ें',
          body: 'जहाँ से पार्सल निकलते हैं उसका PIN कोड और शहर, अपना IEC और डिफ़ॉल्ट सर्विस डालें। फिर "कनेक्शन जाँचें" दबाएँ।',
        },
      },
      stepDone: 'हो गया',
      stepLabel: (n) => `स्टेप ${n}`,
      fields: {
        username: { label: 'API यूज़रनेम', help: 'ShipGlobal › Settings › API से।' },
        password: {
          label: 'API पासवर्ड',
          help: 'API यूज़रनेम के पास दिखता है। एन्क्रिप्ट करके रखा जाता है।',
        },
        addressNickname: {
          label: 'पिकअप पते का निकनेम',
          help: 'वैकल्पिक। ShipGlobal में सेव किए पिकअप पते का निकनेम। खाली छोड़ें तो डिफ़ॉल्ट पता इस्तेमाल होगा।',
        },
        customerNickname: {
          label: 'कस्टमर निकनेम',
          help: 'सिर्फ़ फ़्रैंचाइज़ी अकाउंट के लिए, जैसा ShipGlobal ने दिया। नहीं तो खाली छोड़ें।',
        },
        originPincode: {
          label: 'ओरिजिन PIN कोड',
          help: 'जहाँ से आपके पार्सल निकलते हैं, उसका 6 अंकों का PIN कोड।',
        },
        originCity: { label: 'ओरिजिन शहर', help: 'उस PIN कोड का शहर।' },
        iec: {
          label: 'IEC (Importer-Exporter Code)',
          help: 'DGFT से मिला आपका 10 अक्षरों का कोड। कमर्शियल एक्सपोर्ट क्लियर करने के लिए भारतीय कस्टम्स को इसकी ज़रूरत है।',
        },
        iossNumber: {
          label: 'IOSS नंबर',
          help: 'वैकल्पिक। EU जाने वाले पार्सल के लिए, अगर आप IOSS में रजिस्टर्ड हैं।',
        },
        service: {
          label: 'डिफ़ॉल्ट सर्विस',
          help: 'तब बुक होती है जब आप Create shipment में लाइव रेट से कोई सर्विस नहीं चुनते।',
        },
      },
      testConnection: 'कनेक्शन जाँचें',
      testing: 'जाँच हो रही है…',
      testHint: 'हम इस लॉगिन से ShipGlobal से एक सैंपल रेट माँगते हैं। कुछ बुक नहीं होता, कोई पैसा नहीं कटता।',
      rateLimited: 'बहुत सारी कोशिशें। कुछ मिनट रुककर फिर कोशिश करें।',
    },
    overview: {
      title: 'ShipGlobal',
      subtitle:
        'ShipGlobal से विदेश में ऑर्डर भेजें: लाइव रेट, कस्टम्स लाइनों के साथ एक्सपोर्ट बुकिंग, लेबल और ट्रैकिंग।',
      notConnected:
        'अभी जुड़ा नहीं है। विदेश भेजना शुरू करने के लिए अपना ShipGlobal API यूज़रनेम और पासवर्ड डालें।',
      connectCta: 'अपना अकाउंट जोड़ें',
      connected: 'जुड़ा हुआ',
      connectedAndTested: 'जुड़ा हुआ ✓ जाँचा गया',
      goToShipments: 'शिपमेंट वर्कस्पेस खोलें',
      goToShipmentsHelp:
        'विदेश जाने वाले ऑर्डर Create shipment में ShipGlobal की हर सर्विस उसके लाइव दाम के साथ दिखाते हैं। देश के अंदर के ऑर्डर आपके भारतीय कूरियर से ही जाते हैं।',
      capabilitiesHeading: 'यह ऐप क्या कर सकता है',
      capabilities: {
        serviceability: 'विदेश जाने वाले ऑर्डर के लिए ShipGlobal दिखाएँ',
        rates: 'ShipGlobal की हर सर्विस का लाइव दाम और डिलीवरी समय',
        create_shipment: 'आपके प्रोडक्ट्स से भरी कस्टम्स लाइनों के साथ एक्सपोर्ट बुक करें',
        label: 'ShipGlobal वॉलेट से लेबल का पैसा दें और ऑर्डर से प्रिंट करें',
        tracking: 'ऑर्डर पर ट्रैकिंग अपडेट, अपने-आप',
        cancel: 'यहीं से लेबल कैंसल करें, पैसा ShipGlobal वॉलेट में वापस',
        international: 'भारत से एक्सपोर्ट, हर ऑर्डर के साथ HS कोड और IOSS',
      },
      notYetSupported: 'ShipGlobal के लिए अभी उपलब्ध नहीं',
      notYetSupportedItems: ['पिकअप: ShipGlobal में बुक करें', 'देश के अंदर के पार्सल और कैश ऑन डिलीवरी'],
      copied: 'कॉपी हो गया',
    },
  }),
  translation(shipglobalBookingContent, {
    said: (words) => (words ? ` ShipGlobal का जवाब: "${words}"।` : ''),
    note: {
      title: (number) => `ShipGlobal में ${number} के नाम से पहले से सेव है`,
      unpaid: (number) =>
        `इसका पैसा अभी नहीं कटा है। ShipGlobal से बुक करें, हम इसी ऑर्डर का पैसा देंगे, दूसरा ऑर्डर नहीं बनेगा। वज़न, साइज़, सर्विस, पता या सामान बदलेंगे तो हम पहले वहाँ ${number} रद्द करेंगे और नया ऑर्डर बनाएँगे।`,
      unclear:
        'ShipGlobal ने नहीं बताया कि इसका पैसा कटा या नहीं। ShipGlobal से बुक करें, हम पहले यही देखेंगे, ताकि पैसा दो बार न कटे।',
      asked: (number) =>
        `हम पता नहीं कर पाए कि इसका पैसा कटा या नहीं। कट गया है तो "खुद भेजें" चुनकर ${number} डालें। ShipGlobal से फिर बुक करेंगे तो हम वहाँ ${number} रद्द करके नया ऑर्डर बनाएँगे।`,
    },
    steps: {
      add_money: (number) =>
        `आपका ऑर्डर ShipGlobal में ${number} के नाम से सेव है, पर ShipGlobal वॉलेट में इसके लिए पूरे पैसे नहीं हैं। अपने ShipGlobal वॉलेट में पैसे डालें, फिर यहाँ दोबारा शिपमेंट बनाएँ: इसी ऑर्डर का पैसा दिया जाएगा।`,
      label_refused: (number) =>
        `आपका ऑर्डर ShipGlobal में ${number} के नाम से सेव है, पर ShipGlobal ने इसका लेबल नहीं बनाया, इसलिए कोई पैसा नहीं कटा। दिक्कत ठीक करें, फिर यहाँ दोबारा शिपमेंट बनाएँ: यही ऑर्डर आगे बढ़ेगा। अगर आप ShipGlobal पर ${number} का पैसा दे चुके हैं, तो उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें।`,
      unclear: (number) =>
        `आपका ऑर्डर ShipGlobal में ${number} के नाम से सेव है, पर पैसे देते समय ShipGlobal ने जवाब नहीं दिया, इसलिए पता नहीं कि पैसा कटा या नहीं। ShipGlobal पर ${number} देखें। पैसा कट गया है तो उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें। नहीं कटा है तो यहाँ दोबारा शिपमेंट बनाएँ, हम एक बार फिर देखेंगे।`,
      will_replace: (number) =>
        `अब भी पता नहीं चला कि ShipGlobal पर ${number} का पैसा कटा या नहीं, इसलिए हमने दोबारा पैसा नहीं दिया। पैसा कट गया है तो उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें। नहीं कटा है तो यहाँ दोबारा शिपमेंट बनाएँ: हम ${number} रद्द करेंगे (कटा हुआ पैसा ShipGlobal लौटा देगा) और नया ऑर्डर बनाएँगे।`,
      paid_before: (number) =>
        `ShipGlobal के पास यह पार्सल ${number} के नाम से पहले से है, और आपके बदलाव से पहले की जानकारी के साथ इसका पैसा दिया जा चुका है। वैसे ही भेजना है तो उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें। नई जानकारी के साथ भेजना है तो यहाँ दोबारा शिपमेंट बनाएँ: हम ${number} रद्द करेंगे (ShipGlobal पैसा लौटा देगा) और नया ऑर्डर बनाएँगे।`,
      on_its_way: (number) =>
        `यह पार्सल ShipGlobal के पास ${number} के नाम से, आपके बदलाव से पहले की जानकारी के साथ, रास्ते में है, इसलिए हमने इसे दोबारा बुक नहीं किया। इसे इस ऑर्डर में सेव करने के लिए उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें।`,
      not_cancelled: (number) =>
        `ShipGlobal में यह पार्सल अब भी ${number} के नाम से सेव है और रद्द नहीं हुआ, इसलिए हमने दूसरा ऑर्डर नहीं बनाया। ShipGlobal पर ${number} रद्द करें, फिर यहाँ दोबारा शिपमेंट बनाएँ।`,
    },
    orderExists: (invoice) =>
      `यह ऑर्डर (इनवॉइस ${invoice}) आपके ShipGlobal पैनल में पहले से है, इसलिए दोबारा नहीं जोड़ा गया। वहीं इसका पैसा दें, फिर उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें।`,
    orderExistsAfterCancel: (invoice, number) =>
      `पुराना ऑर्डर ${number} ShipGlobal पर रद्द हो गया, पर ShipGlobal उसी इनवॉइस नंबर (${invoice}) से नया ऑर्डर नहीं लेता। अपने ShipGlobal पैनल में ऑर्डर बनाएँ, फिर उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें।`,
    noNumber: (invoice, orderId) =>
      `ShipGlobal ने ऑर्डर (इनवॉइस ${invoice}) ले लिया, पर ऐसा कोई ट्रैकिंग नंबर नहीं भेजा जिसे हम पढ़ सकें।${orderId ? ` वहाँ इसकी ऑर्डर आईडी: ${orderId}।` : ''} इसे यहाँ दोबारा बुक न करें। अपना ShipGlobal पैनल खोलें, वहीं इसका पैसा दें, फिर उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें।`,
    forSupport: (fields) => (fields ? ` सपोर्ट के लिए: जवाब में ${fields} था।` : ''),
    maybeSaved: (invoice) =>
      `ShipGlobal ने ठीक से जवाब नहीं दिया, इसलिए पता नहीं कि ऑर्डर सेव हुआ या नहीं। दोबारा शिपमेंट बनाने से पहले अपने ShipGlobal पैनल में इनवॉइस ${invoice} ढूँढें। वहाँ मिले तो वहीं पैसा दें और उसका ट्रैकिंग नंबर यहाँ "खुद भेजें" से डालें।`,
  }),
]
