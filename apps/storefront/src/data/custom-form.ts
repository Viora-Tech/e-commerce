/** Words of a form the merchant built (`/forms/<slug>`, Forms app). The form's own text is the merchant's. */
export const customFormContent = {
  required: 'Required',
  optional: 'optional',
  choose: 'Choose…',
  sending: 'Sending…',
  addFiles: 'Choose files',
  fileRules: 'PDF, JPG or PNG, up to 8 MB each.',
  removeFile: 'Remove',
  errors: {
    required: 'Please fill this in.',
    email: 'Enter a valid email address.',
    phone: 'Enter a valid phone number.',
    url: 'Enter a full web address, starting with https://',
    choice: 'Pick one of the choices.',
    fileType: 'Upload a PDF, JPG or PNG file.',
    fileSize: 'Files must be under 8 MB each and 9 MB together.',
    fileCount: 'Upload at most 3 files here.',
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
