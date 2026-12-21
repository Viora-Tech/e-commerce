import type { BarcodeType } from 'expo-camera'

/** Retail barcodes and QR codes; fewer kinds means fewer wrong reads. */
export const PRODUCT_CODES: BarcodeType[] = [
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
  'code128',
  'code39',
  'qr',
]

/**
 * The shop barcodes (EAN, UPC) are read only to say that they are not a serial: every box of a
 * product carries the same one (`serials` in hooks/use-scanner.ts).
 */
export const SERIAL_CODES: BarcodeType[] = [
  'code128',
  'code39',
  'code93',
  'codabar',
  'qr',
  'datamatrix',
  'ean13',
  'ean8',
  'upc_a',
  'upc_e',
]
