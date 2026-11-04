import { DESCRIPTION_WORD_LIMIT, wordCount, type CompetitionScope } from '@/lib/industries'

export type Draft = { name: string; description: string; industry: string; scope: CompetitionScope }

/** Null when the draft can be saved, otherwise what to fix. Mirrors the database limits (name 1 to 120 characters, description 25 words). */
export function problemWith(d: Draft): string | null {
  const name = d.name.trim()
  if (!name) return 'Give the business a name.'
  if (name.length > 120) return 'Keep the name to 120 characters or fewer.'
  const words = wordCount(d.description)
  if (words === 0) return 'Write a short description.'
  if (words > DESCRIPTION_WORD_LIMIT) return `Cut the description to ${DESCRIPTION_WORD_LIMIT} words or fewer.`
  return null
}
