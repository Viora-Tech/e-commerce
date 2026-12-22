/** Warranty claims kept fair: Block from claims, the claim limit, the "check this customer" badge and the claim's photos and videos. */
export const claimGuardContent = {
  block: {
    block: 'Block from claims',
    unblock: 'Allow claims again',
    blocked: 'Blocked from claims',
    blockedBy: (by: string | null, on: string) =>
      by ? `Blocked from claims by ${by} on ${on}` : `Blocked from claims on ${on}`,
    hint: 'They can not make a warranty claim online. The shop asks them to contact you. You can still make a claim for them.',
    confirmTitle: 'Block this customer from claims?',
    confirmBody:
      'They will see "Please contact us" instead of the claim form. Their open claims stay as they are. You can allow claims again at any time.',
    confirm: 'Block from claims',
    cancel: 'Cancel',
    doneBlocked: 'Blocked from claims',
    doneUnblocked: 'Claims allowed again',
    failed: 'That did not work. Please try again.',
    title: 'Warranty claims',
    on: 'Can make warranty claims online',
  },
  risk: {
    badge: 'Check this customer',
    counts: (claims: number, returns: number) =>
      `${claims === 1 ? '1 claim' : `${claims} claims`} and ${returns === 1 ? '1 return' : `${returns} returns`} in the last 12 months`,
  },
  limit: {
    on: 'Limit claims per customer',
    onHint:
      'Past the limit, the shop asks them to contact you. You can still make a claim for them.',
    atMost: 'At most',
    claims: 'claims',
    within: 'in',
    months: 'months',
  },
  media: {
    open: (n: number) => `Open photo ${n}`,
    openVideo: (n: number) => `Play video ${n}`,
    viewer: 'Photos and videos',
    counter: (n: number, of: number) => `${n} of ${of}`,
    previous: 'Previous',
    next: 'Next',
    openNewTab: 'Open in a new tab',
    links: 'Links the customer added',
  },
} as const
