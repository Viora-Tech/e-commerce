import { menuEditorContent } from '@/data/menu-editor'
import { translation } from '@/lib/i18n'

export default [
  translation(menuEditorContent, {
    nameLabel: 'नाम',
    handleLine: (handle: string) => `हैंडल: ${handle}`,
    itemsHeading: 'मेनू आइटम',
    addItem: 'मेनू आइटम जोड़ें',
    addChild: { before: '', after: ' में मेनू आइटम जोड़ें' },
    editItem: (title: string) => `${title || 'मेनू आइटम'} बदलें`,
    removeItem: (title: string) => `${title || 'मेनू आइटम'} हटाएं`,
    done: 'हो गया',
    untitled: 'बिना नाम का आइटम',
    nestedProblems: (n: number) => (n === 1 ? 'अंदर एक टूटा लिंक' : `अंदर ${n} टूटे लिंक`),
    editor: {
      labelLabel: 'लेबल',
      labelPlaceholder: 'जैसे, हमारे बारे में',
      linkLabel: 'लिंक',
      linkPlaceholder: 'लिंक खोजें या पेस्ट करें',
      labelMissing: 'लेबल ज़रूरी है',
      linkMissing: 'लिंक ज़रूरी है',
      linkBad: 'अपने स्टोर का पेज (/pages/about) या पूरा वेब पता (https://…) डालें',
    },
    saveBlocked: 'सेव करने से पहले कुछ मेनू आइटम को लेबल और लिंक चाहिए',
    picker: {
      section: 'ऑनलाइन स्टोर',
      back: 'वापस',
      results: (n: number) => `${n} नतीजे`,
      loading: 'लोड हो रहा है',
      noResults: 'कोई नतीजा नहीं',
      pasteLink: (url: string) => `${url} से लिंक करें`,
      clear: 'लिंक हटाएं',
      categories: {
        home: 'होम पेज',
        search: 'सर्च',
        collections: 'कलेक्शन',
        products: 'प्रोडक्ट',
        pages: 'पेज',
        blogs: 'ब्लॉग',
        articles: 'ब्लॉग पोस्ट',
        policies: 'पॉलिसी',
      },
      allCollections: 'सभी कलेक्शन',
    },
  }),
]
