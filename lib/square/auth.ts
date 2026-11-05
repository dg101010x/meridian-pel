import { isAllowed } from '@/lib/access'
import { bearerToken, createUserClient } from '@/lib/supabase-server'

/** Validates the Supabase bearer token and the allowlist. Returns null if anything fails; never throws. */
export async function userFromRequest(request: Request): Promise<{ userId: string; email: string | null } | null> {
  try {
    const token = bearerToken(request.headers.get('authorization'))
    if (!token) return null
    const supabase = createUserClient(token)
    const { data, error } = await supabase.auth.getUser(token)
    if (error || !data?.user?.id) return null
    if (!(await isAllowed(supabase))) return null
    return { userId: data.user.id, email: data.user.email ?? null }
  } catch {
    return null
  }
}
