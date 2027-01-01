import { productSingleContent } from '@/data/product-form-single'
import { translation } from '@/lib/i18n'

export default translation(productSingleContent, {
  pricing: {
    price: 'कीमत',
    priceHelp: 'खाली छोड़ें तो "कीमत जल्द आएगी" दिखेगा।',
    scheduleDates: 'MRP की तारीखें तय करें',
    datesHeading: 'MRP की तारीखें',
    removeDates: 'तारीखें हटाएं',
    profit: 'मुनाफ़ा',
    margin: 'मार्जिन',
    empty: '—',
  },
  inventory: {
    track: 'मात्रा ट्रैक करें',
    notTracked: 'ट्रैक नहीं हो रहा: इस प्रोडक्ट का स्टॉक कभी कम नहीं गिना जाता।',
    location: 'लोकेशन',
    available: 'उपलब्ध',
    defaultLocation: 'डिफ़ॉल्ट लोकेशन',
    keepSelling: 'स्टॉक खत्म होने पर भी बेचते रहें',
    keepSellingHelp: 'ग्राहक इसे प्री-ऑर्डर कर सकते हैं। शिप की तारीख नीचे प्री-ऑर्डर और लॉन्च में डालें।',
    hasSku: 'इस प्रोडक्ट का SKU या बारकोड है',
  },
})
