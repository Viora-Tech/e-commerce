/** Download a blob URL under a file name. */
function download(url: string, name: string): void {
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
}

/** Hand a File from the API to the browser as a download, or open it for printing. */
export function saveFile(file: File, mode: 'download' | 'open' = 'download'): void {
  const url = URL.createObjectURL(file)
  if (mode === 'open') {
    window.open(url, '_blank', 'noopener')
  } else {
    download(url, file.name)
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/**
 * Open a File the API is still making in a new tab, for printing. The tab opens at the click,
 * before the wait: Chrome blocks a tab opened more than ~5 s after a click without a word, which
 * hid a bulk print of many invoices (owner, 1 Dec 2026). Call it straight from the click
 * handler, before any `await`. A blocked tab falls back to a download; a failure closes the tab.
 */
export async function openFile(load: () => Promise<File>): Promise<void> {
  const tab = window.open('', '_blank')
  if (tab) tab.opener = null
  let file: File
  try {
    file = await load()
  } catch (err) {
    tab?.close()
    throw err
  }
  const url = URL.createObjectURL(file)
  if (tab && !tab.closed) tab.location.href = url
  else download(url, file.name)
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
