import type { SupabaseClient } from '@supabase/supabase-js'

export const CONTACT_EMAIL = 'dhairyagurnani@gmail.com'

export type Access = { status: 'allowed' } | { status: 'waitlist' } | { status: 'error'; message: string }

/**
 * Asks the database whether the signed-in email is on the allowlist. A failed check is reported as an
 * error, never as "waitlist", so a broken lookup cannot lock out someone who should be let in.
 */
export async function checkAccess(supabase: SupabaseClient): Promise<Access> {
  const { data, error } = await supabase.rpc('is_allowed')
  if (error) return { status: 'error', message: 'We could not check your access just now. Try again in a moment.' }
  return data === true ? { status: 'allowed' } : { status: 'waitlist' }
}

/** Server-side guard for API routes; true only when the caller's email is on the allowlist. */
export async function isAllowed(supabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await supabase.rpc('is_allowed')
  return !error && data === true
}
