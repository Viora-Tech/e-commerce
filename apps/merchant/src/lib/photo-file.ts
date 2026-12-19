import * as ImagePicker from 'expo-image-picker'
import { Platform } from 'react-native'
import { photoType } from './photo-rules'

export type PickedPhoto = {
  uri: string
  name: string
  /** Null when the server does not take this kind of picture. */
  type: string | null
  /** The bytes as they will be sent; the storage refuses a file of any other length. */
  file: Blob
  width: number
  height: number
}

/** Quality below 1 makes the picker write a smaller copy; `Compatible` turns HEIC into JPEG. */
const OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ['images'],
  quality: 0.85,
  preferredAssetRepresentationMode:
    ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
}

/** iOS is still sliding the picker away when it answers, and drops a sheet opened meanwhile. */
const PICKER_LEAVES_MS = Platform.OS === 'ios' ? 600 : 0

const SEND_TIMEOUT_MS = 3 * 60_000

/** A local file as a blob, with its true size. Expo's `fetch` does not read `file://`. */
function readFile(uri: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.onload = () => resolve(xhr.response as Blob)
    xhr.onerror = () => reject(new Error('could not read the photo'))
    xhr.open('GET', uri)
    xhr.responseType = 'blob'
    xhr.send()
  })
}

function firstBytes(file: Blob): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(new Error('could not read the photo'))
    reader.readAsArrayBuffer(file.slice(0, 12))
  })
}

/** Opens the camera or the phone's photos; null when the member backs out. */
export async function pickPhoto(from: 'camera' | 'library'): Promise<PickedPhoto | null> {
  const result =
    from === 'camera'
      ? await ImagePicker.launchCameraAsync(OPTIONS)
      : await ImagePicker.launchImageLibraryAsync(OPTIONS)
  const asset = result.canceled ? undefined : result.assets[0]
  if (!asset) return null
  const [file] = await Promise.all([
    readFile(asset.uri),
    new Promise((done) => setTimeout(done, PICKER_LEAVES_MS)),
  ])
  return {
    uri: asset.uri,
    name: asset.fileName || 'photo.jpg',
    type: photoType(await firstBytes(file)),
    file,
    width: Math.round(asset.width),
    height: Math.round(asset.height),
  }
}

/** PUT straight to the storage, as the admin does (apps/admin/src/lib/upload.ts). */
export function sendFile(
  upload: { url: string; headers: Record<string, string> },
  file: Blob,
  onProgress: (part: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', upload.url)
    xhr.timeout = SEND_TIMEOUT_MS
    for (const [name, value] of Object.entries(upload.headers)) xhr.setRequestHeader(name, value)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total))
    }
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new Error(`upload returned ${xhr.status}`))
    xhr.onerror = () => reject(new Error('network error during upload'))
    xhr.ontimeout = () => reject(new Error('upload took too long'))
    xhr.send(file)
  })
}
