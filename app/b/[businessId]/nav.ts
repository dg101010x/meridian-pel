import type { IconName } from '@/app/_ui/icons'

export type NavItem = { key: 'home' | 'products' | 'data' | 'team' | 'settings'; label: string; icon: IconName; href: string }

const ITEMS: Omit<NavItem, 'href'>[] = [
  { key: 'home', label: 'Home', icon: 'home' },
  { key: 'products', label: 'Products', icon: 'box' },
  { key: 'data', label: 'Data', icon: 'upload' },
  { key: 'team', label: 'Team', icon: 'users' },
  { key: 'settings', label: 'Settings', icon: 'settings' },
]

export function navItems(businessId: string): NavItem[] {
  return ITEMS.map((item) => ({ ...item, href: `/b/${businessId}/${item.key}` }))
}

/** True when `pathname` is the item's page or one below it (for example /products/Tea). Never matches a longer sibling name. */
export function isActive(pathname: string | null, href: string): boolean {
  if (!pathname) return false
  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname
  return clean === href || clean.startsWith(`${href}/`)
}

/** The title of the section the path is in, for the top bar on small screens. */
export function sectionLabel(pathname: string | null, businessId: string): string {
  return navItems(businessId).find((i) => isActive(pathname, i.href))?.label ?? ''
}
