import { requestCameraPermissionsAsync } from 'expo-image-picker'
import { useRef, useState } from 'react'
import { Alert, Linking } from 'react-native'
import { commonCopy } from '@/data/common'
import { commonHi } from '@/data/hi/common'
import { photosHi } from '@/data/hi/photos'
import { photosCopy } from '@/data/photos'
import { api } from '@/lib/api'
import { isForbidden } from '@/lib/api-error'
import { errorMessage } from '@/lib/auth-api'
import { fill, useCopy } from '@/lib/copy'
import { type PickedPhoto, pickPhoto, sendFile } from '@/lib/photo-file'
import { PHOTO_MAX_BYTES, photoProblem } from '@/lib/photo-rules'
import { type PhotoJob, PhotoStopped, photoJob } from '@/lib/photo-upload'
import { useMember } from './use-member'
import { refreshProducts } from './use-products'

const MAX_MB = PHOTO_MAX_BYTES / 1024 / 1024

/**
 * Whether the member may add photos: products, and files (the upload itself asks for
 * `content.write`, as in the admin). Not offered to a role whose changes wait for approval: an
 * upload cannot wait half way.
 */
export function useCanAddPhotos(): boolean {
  const { data } = useMember()
  if (!data) return false
  return (['products.write', 'content.write'] as const).every(
    (p) => data.isOwner || (data.permissions.includes(p) && !data.needsApproval.includes(p)),
  )
}

/** Whether a confirm without an answer went through; a member who may not read files asks again. */
async function isConfirmed(mediaId: string): Promise<boolean> {
  try {
    const file = await api.media.get({ id: mediaId })
    return file.status !== 'pending'
  } catch (err) {
    if (isForbidden(err)) return false
    throw err
  }
}

function jobFor(productId: string, photo: PickedPhoto, contentType: string): PhotoJob {
  const dims =
    photo.width > 0 && photo.height > 0 ? { width: photo.width, height: photo.height } : {}
  return photoJob({
    presign: () =>
      api.media.presign({
        filename: photo.name.slice(-255),
        contentType,
        size: photo.file.size,
        ...dims,
      }),
    send: (upload, onProgress) => sendFile(upload, photo.file, onProgress),
    confirm: (id) => api.media.confirm({ id, ...dims }),
    isConfirmed,
    readProduct: () => api.products.get({ id: productId }),
    setVariantImages: (variantId, mediaIds) =>
      api.products.setVariantImages({ variantId, mediaIds }),
  })
}

/** One photo from the camera or the library onto the product: pick, check, confirm, upload. */
export function useAddPhoto(productId: string) {
  const copy = useCopy(photosCopy, photosHi)
  const common = useCopy(commonCopy, commonHi)
  const [photo, setPhoto] = useState<PickedPhoto | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  /** Trying again cannot help: this picture, or this store, does not work from here. */
  const [blocked, setBlocked] = useState(false)
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null)
  // Kept between tries, so "Try again" goes on where the last one stopped.
  const job = useRef<PhotoJob | null>(null)
  // A second tap in the same frame, before `busy` is drawn, is dropped here.
  const working = useRef(false)

  const pick = async (from: 'camera' | 'library') => {
    if (working.current) return
    working.current = true
    setNotice(null)
    try {
      if (from === 'camera' && !(await requestCameraPermissionsAsync()).granted) {
        Alert.alert(copy.camera.title, copy.camera.body, [
          { text: common.cancel, style: 'cancel' },
          { text: copy.camera.settings, onPress: () => void Linking.openSettings() },
        ])
        return
      }
      const picked = await pickPhoto(from)
      if (!picked) return
      const problem = photoProblem(picked.type, picked.file.size)
      job.current = picked.type && !problem ? jobFor(productId, picked, picked.type) : null
      setPhoto(picked)
      setProgress(0)
      setBlocked(problem !== null)
      setError(problem ? fill(copy.problems[problem], { n: MAX_MB }) : null)
      setOpen(true)
    } catch {
      setNotice({ text: copy.problems.unread, bad: true })
    } finally {
      working.current = false
    }
  }

  const confirm = async () => {
    if (working.current || !job.current) return
    working.current = true
    setBusy(true)
    setError(null)
    setProgress(0)
    try {
      await job.current.run(setProgress)
      job.current = null
      setOpen(false)
      setNotice({ text: copy.added, bad: false })
    } catch (err) {
      const stopped = err instanceof PhotoStopped
      setBlocked(stopped)
      setError(stopped ? copy.problems[err.reason] : (errorMessage(err) ?? copy.problems.failed))
    } finally {
      working.current = false
      setBusy(false)
      // Also after a failure: the photo may be on the product already.
      void refreshProducts()
    }
  }

  return {
    pick,
    notice,
    sheet: { photo, open, busy, progress, error, blocked, confirm, close: () => setOpen(false) },
  }
}

export type PhotoSheetState = ReturnType<typeof useAddPhoto>['sheet']
