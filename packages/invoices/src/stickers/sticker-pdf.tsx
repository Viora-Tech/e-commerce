/**
 * The stickers as a PDF to print (server only, with the vendored fonts): black on white, bars on
 * whole printer dots, and a thin dashed line to cut along when several share a page. The file asks
 * the print window for its actual size, because "fit to page" would stretch the bars.
 */
import { join } from 'node:path'
import { Document, Line, Page, Path, renderToBuffer, Svg, Text, View } from '@react-pdf/renderer'
import { PDFDocument, PrintScaling } from 'pdf-lib'
import { fontStack, MONO_FAMILY, registerFonts } from '../pdf/fonts'
import { fontsDir } from '../pdf/render'
import {
  barsPath,
  DOTS_PER_MM,
  STICKER_FACE,
  STICKER_PAD,
  type StickerPaper,
  type StickerSize,
  stickerBars,
  stickerGrid,
  stickerNumberSize,
  stickerRows,
} from './layout'

export type StickerSheet = {
  /** Above the barcode: "Veil · Black". */
  name: string
  serials: readonly string[]
  size: StickerSize
  paper: StickerPaper
}

/** A number whose barcode is too wide for the sticker: printing it would not scan. */
export class StickerTooSmallError extends Error {
  constructor(readonly serial: string) {
    super(`${serial} does not fit this sticker`)
    this.name = 'StickerTooSmallError'
  }
}

const PT_PER_DOT = 72 / 25.4 / DOTS_PER_MM
const pt = (dots: number) => dots * PT_PER_DOT
const BLACK = '#000000'

type Sticker = { serial: string; bars: { x: number; width: number }[] }

/** One page: the bars in a single drawing over the whole page, so no box rounds their edges. */
function StickerPage({ sheet, stickers }: { sheet: StickerSheet; stickers: Sticker[] }) {
  const face = STICKER_FACE[sheet.size]
  const rows = stickerRows(sheet.size)
  const grid = stickerGrid(sheet.size, sheet.paper)
  const page = { width: grid.page.width * DOTS_PER_MM, height: grid.page.height * DOTS_PER_MM }
  // A dot short of the page: a drawing of its full height spills over onto a blank page.
  const drawn = Math.floor(page.height) - 1
  const at = (i: number) => ({
    left: grid.left + (i % grid.columns) * face.width,
    top: grid.top + Math.floor(i / grid.columns) * face.height,
  })
  const usedRows = Math.ceil(stickers.length / grid.columns)
  const right = grid.left + grid.columns * face.width
  const bottom = grid.top + usedRows * face.height
  // Half a dot in, so a line one dot wide fills exactly that dot.
  const cuts =
    sheet.paper === 'roll'
      ? []
      : [
          ...Array.from({ length: grid.columns + 1 }, (_, c) => {
            const x = grid.left + c * face.width + 0.5
            return { x1: x, x2: x, y1: grid.top, y2: bottom }
          }),
          ...Array.from({ length: usedRows + 1 }, (_, r) => {
            const y = grid.top + r * face.height + 0.5
            return { x1: grid.left, x2: right, y1: y, y2: y }
          }),
        ]
  const line = (top: number, text: { size: number; line: number }, i: number) => ({
    position: 'absolute' as const,
    left: pt(at(i).left + STICKER_PAD),
    top: pt(at(i).top + top),
    width: pt(face.width - 2 * STICKER_PAD),
    // No height: a text that is a hair taller than its box is left out of the page without a word.
    fontSize: pt(text.size),
    lineHeight: text.line / text.size,
    textAlign: 'center' as const,
    maxLines: 1,
    textOverflow: 'ellipsis' as const,
  })

  return (
    <Page size={[pt(page.width), pt(page.height)]} style={{ color: BLACK, fontWeight: 600 }}>
      <Svg
        viewBox={`0 0 ${page.width} ${drawn}`}
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: pt(page.width),
          height: pt(drawn),
        }}
      >
        <Path
          fill={BLACK}
          d={stickers
            .map((s, i) => barsPath(s.bars, at(i).left, at(i).top + rows.bars, face.bars))
            .join('')}
        />
        {cuts.map((c) => (
          <Line
            key={`${c.x1}-${c.y1}-${c.x2}`}
            {...c}
            stroke={BLACK}
            strokeWidth={1}
            strokeDasharray="8 8"
          />
        ))}
      </Svg>
      {stickers.map((s, i) => (
        <View key={s.serial}>
          <Text style={{ ...line(rows.name, face.name, i), fontFamily: nameFont(sheet) }}>
            {sheet.name}
          </Text>
          <Text
            style={{
              ...line(rows.number, face.number, i),
              fontFamily: MONO_FAMILY,
              fontWeight: 500,
              fontSize: pt(stickerNumberSize(s.serial, sheet.size)),
            }}
          >
            {s.serial}
          </Text>
        </View>
      ))}
    </Page>
  )
}

const nameFont = (sheet: StickerSheet) => fontStack('inter', sheet.name)

/** Throws `StickerTooSmallError` rather than printing bars a scanner cannot read. */
export async function renderStickersToBuffer(sheet: StickerSheet): Promise<Uint8Array> {
  const stickers = sheet.serials.map((serial) => {
    const fit = stickerBars(serial, sheet.size)
    if (!fit) throw new StickerTooSmallError(serial)
    return { serial, bars: fit.bars }
  })
  const { perPage } = stickerGrid(sheet.size, sheet.paper)
  const pages = Array.from({ length: Math.ceil(stickers.length / perPage) }, (_, p) =>
    stickers.slice(p * perPage, (p + 1) * perPage),
  )
  const dir = fontsDir()
  registerFonts((file) => join(dir, file))
  const made = await renderToBuffer(
    <Document title={`${sheet.name} stickers`}>
      {pages.map((on) => (
        <StickerPage key={on[0]?.serial} sheet={sheet} stickers={on} />
      ))}
    </Document>,
  )
  const pdf = await PDFDocument.load(made)
  pdf.catalog.getOrCreateViewerPreferences().setPrintScaling(PrintScaling.None)
  return pdf.save()
}
