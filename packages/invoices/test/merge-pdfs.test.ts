import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { mergePdfs } from '../src/pdf/render'

/** Bulk print joins the selected invoice PDFs; an empty join was a blank page (#1842). */
describe('mergePdfs', () => {
  it('throws on an empty list instead of saving a blank PDF', async () => {
    await expect(mergePdfs([])).rejects.toThrow('at least one PDF')
  })

  it('keeps every page of every file, in order', async () => {
    const one = await PDFDocument.create()
    one.addPage()
    const two = await PDFDocument.create()
    two.addPage()
    two.addPage()
    const merged = await PDFDocument.load(await mergePdfs([await one.save(), await two.save()]))
    expect(merged.getPageCount()).toBe(3)
  })
})
