/** The checkout's phone code step: the number, the code, and the address it fills in. */
export const checkoutPhoneContent = {
  number: {
    title: 'Your mobile number',
    body: 'For delivery updates. Ordered here before? We can fill in your address.',
    label: 'Mobile number',
    placeholder: '98765 43210',
    noNumber: 'No Indian mobile number?',
    useEmail: 'Use email instead',
    sending: 'Sending code…',
  },
  /** Back from the email way to the number. */
  useMobile: 'Use your mobile number instead',
  code: {
    title: {
      whatsapp: 'We sent a code on WhatsApp',
      sms: 'We sent a code by SMS',
      /** One went out a moment ago, by whichever way. */
      wait: 'We just sent you a code',
      wrong: 'Check the code',
      locked: 'Too many wrong codes',
      failed: 'We could not send a code',
    },
    to: (phone: string) => `To ${phone}`,
    change: 'Change',
    changeLabel: 'Change your mobile number',
    label: 'Six digit code',
    smsInstead: 'Send by SMS instead',
    whatsappAgain: 'Send a new code on WhatsApp',
    smsAgain: 'Send a new code by SMS',
    /** The countdown beside a button that is not ready yet. */
    inTime: (time: string) => `in ${time}`,
    note: 'The code only fills in your saved address. You can order without it.',
    failedNote: 'You can still order. Continue without a code and type your address.',
    wrong: 'This code is wrong or has expired. Try again or get a new one.',
    check: 'Check code',
    checking: 'Checking…',
    skip: 'Continue without a code',
  },
  saved: {
    title: 'Deliver to this address?',
    body: 'From your last order in this shop.',
    change: 'Change address',
    useSaved: 'Use the address from your last order',
    deliver: 'Deliver here',
  },
  address: {
    body: 'Start with your PIN code. We fill in the city and state.',
  },
}

export type CheckoutPhoneCopy = typeof checkoutPhoneContent
