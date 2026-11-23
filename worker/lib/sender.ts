// Who is this newsletter from? Picks a stable sender key (address) and a human name.

import type { Address } from './forward'

export interface Sender {
  /** Lowercased email address of the original sender (the Sources key). */
  address: string
  /** Display name of the newsletter ("Morning Brew", "Lenny's Newsletter"). */
  name: string
  listId: string | null
}

/** "Morning Brew <morningbrew.list-id.example>" → { name: "Morning Brew", id: "morningbrew.list-id.example" } */
export function parseListId(raw: string | undefined | null): { name: string | null; id: string } | null {
  if (!raw) return null
  const s = raw.trim()
  const m = s.match(/^(.*?)\s*<([^>]+)>\s*$/)
  if (!m) return s ? { name: null, id: s.replace(/[<>]/g, '') } : null
  const name = m[1]!.replace(/^["'\s]+|["'\s]+$/g, '').trim()
  return { name: name || null, id: m[2]!.trim() }
}

const GENERIC_NAMES = /^(no-?reply|noreply|newsletter|news|hello|hi|info|team|support|the team|editor|editors|updates?|digest|mail|email)$/i

/** "Ben at Stratechery" → "Stratechery", "Lenny from Lenny's Newsletter" → "Lenny's Newsletter". */
export function tidyName(name: string): string {
  const n = name.replace(/^["'\s]+|["'\s]+$/g, '').replace(/\s+/g, ' ').trim()
  const m = n.match(/^.{1,40}?\s+(?:from|at|@|via)\s+(.{2,})$/i)
  return (m ? m[1]! : n).trim()
}

/** "crew@morningbrew.com" → "Morningbrew"; "x@mail.substack.com" → "Substack". */
export function nameFromAddress(address: string): string {
  const domain = address.split('@')[1] ?? address
  const parts = domain.split('.').filter((p) => !/^(mail|email|e|news|newsletter|send|m|mg|em\d*|www)$/i.test(p))
  const base = parts.length >= 2 ? parts[parts.length - 2]! : (parts[0] ?? domain)
  return base.charAt(0).toUpperCase() + base.slice(1)
}

export function detectSender(input: { from: Address | null; original?: Address | null; listIdHeader?: string | null }): Sender {
  const from = input.original ?? input.from
  const address = (from?.address || 'unknown@unknown').toLowerCase()
  const list = parseListId(input.listIdHeader)
  // a List-Id on a manual forward belongs to the forwarder's message, not the original
  const listName = input.original ? null : list?.name
  let name = ''
  if (listName && !GENERIC_NAMES.test(listName)) name = tidyName(listName)
  else if (from?.name && !GENERIC_NAMES.test(from.name)) name = tidyName(from.name)
  if (!name) name = nameFromAddress(address)
  return { address, name, listId: input.original ? null : (list?.id ?? null) }
}
