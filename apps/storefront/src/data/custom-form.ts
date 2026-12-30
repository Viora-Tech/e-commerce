/** Words of a form the merchant built (`/forms/<slug>`, Forms app). The form's own text is the merchant's. */
export const customFormContent = {
  required: 'Required',
  optional: 'optional',
  choose: 'Choose…',
  sending: 'Sending…',
  addFiles: 'Choose files',
  fileRules: (files: number, mb: number) =>
    `PDF, JPG or PNG, up to ${mb} MB each${files > 1 ? `, at most ${files} files` : ''}.`,
  removeFile: 'Remove',
  signature: {
    help: 'Sign with your finger or the mouse.',
    clear: 'Clear',
    name: 'Full name',
  },
  errors: {
    required: 'Please fill this in.',
    email: 'Enter a valid email address.',
    phone: 'Enter a valid phone number.',
    url: 'Enter a full web address, starting with https://',
    choice: 'Pick one of the choices.',
    agree: 'Tick the box to agree.',
    signature: 'Draw your signature in the box.',
    signatureName: 'Type your full name.',
    fileType: 'Upload a PDF, JPG or PNG file.',
    fileSize: 'A file here is too big.',
    fileSizeOf: (mb: number) => `Each file must be under ${mb} MB.`,
    fileCount: 'Too many files here.',
    fileCountOf: (files: number) =>
      `Upload at most ${files} ${files === 1 ? 'file' : 'files'} here.`,
    filesTotal: 'All files together must be under 50 MB.',
    summary: 'Please check the highlighted fields.',
    limited: 'Too many tries. Please wait a few minutes and send again.',
    failed: 'Could not send the form. Please try again.',
    closed: 'This form is not taking answers any more.',
  },
  done: { title: 'Sent', again: 'Send another' },
  notFound: {
    title: 'Form not found',
    body: 'This link does not open a form. Ask whoever sent it for a new one.',
  },
  home: 'Back to the shop',
}

export type CustomFormCopy = typeof customFormContent
