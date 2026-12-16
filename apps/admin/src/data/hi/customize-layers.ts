import { customizeLayersContent } from '@/data/customize-layers'
import { translation } from '@/lib/i18n'

export default [
  translation(customizeLayersContent.rows, {
    place: (name: string, at: number, of: number) => `${name}, ${of} में से सेक्शन ${at}`,
  }),
  translation(customizeLayersContent.search, {
    matches: (n: number) => `${n} मिले`,
  }),
  translation(customizeLayersContent.nesting, {
    limit: (max: number) => `ब्लॉक ज़्यादा से ज़्यादा ${max} लेवल तक एक-दूसरे के अंदर रखे जा सकते हैं`,
    tooDeep: (max: number) => `इससे ब्लॉक ${max} लेवल से ज़्यादा गहराई में चले जाएँगे`,
  }),
  translation(customizeLayersContent.blockPreview, {
    none: 'कोई प्रीव्यू नहीं',
    hint: 'यहाँ देखने के लिए किसी ब्लॉक पर पॉइंटर रखें।',
  }),
]
