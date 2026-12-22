/** SOURCE OF TRUTH: placeholderRef, isPlaceholderRef — WHAT: the reference an attempt carries before its gateway has answered (`attempt_<key>`) / WHY: applyPaymentStatus replaces only this placeholder with the reference an event names; a gateway reference already recorded stays (Velocity's webhook names our merchant order id, but its status and refund calls need Velocity's own order id) */
export const placeholderRef = (key: string): string => `attempt_${key}`

export const isPlaceholderRef = (ref: string, key: string | null): boolean =>
  key !== null && ref === placeholderRef(key)
