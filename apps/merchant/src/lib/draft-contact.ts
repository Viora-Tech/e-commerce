export type Contact = { name: string; phone: string; email: string }
export type ContactProblem = 'needName' | 'needContact' | 'badEmail' | 'badPhone'

/** Why this contact cannot be used yet; null when it can. An email or a phone is enough. */
export function contactProblem(c: Contact, needsName: boolean): ContactProblem | null {
  const email = c.email.trim()
  const digits = c.phone.replace(/\D/g, '').length
  if (needsName && !c.name.trim()) return 'needName'
  if (!email && !c.phone.trim()) return 'needContact'
  if (c.phone.trim() && digits < 10) return 'badPhone'
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return 'badEmail'
  return null
}

export const cleanContact = (c: Contact): Contact => ({
  name: c.name.trim(),
  phone: c.phone.trim(),
  email: c.email.trim().toLowerCase(),
})
