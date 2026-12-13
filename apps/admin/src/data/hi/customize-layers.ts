import { customizeLayersContent } from '@/data/customize-layers'
import { translation } from '@/lib/i18n'

export default [
  translation(customizeLayersContent.nesting, {
    limit: (max: number) => `ब्लॉक ज़्यादा से ज़्यादा ${max} लेवल तक एक-दूसरे के अंदर रखे जा सकते हैं`,
    tooDeep: (max: number) => `इससे ब्लॉक ${max} लेवल से ज़्यादा गहराई में चले जाएँगे`,
  }),
]
