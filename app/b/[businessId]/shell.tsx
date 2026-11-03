'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { BrandLink, focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { BusinessSwitcher } from './business-switcher'
import { useBusiness } from './business-context'
import { isActive, navItems } from './nav'

function SideNav({ businessId, onNavigate }: { businessId: string; onNavigate?: () => void }) {
  const pathname = usePathname()
  return (
    <nav aria-label="Main" className="px-3">
      <ul className="space-y-1">
        {navItems(businessId).map((item) => {
          const active = isActive(pathname, item.href)
          return (
            <li key={item.key}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                onClick={onNavigate}
                className={`flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${focusRing} ${
                  active ? 'bg-stone-100 text-stone-900' : 'text-stone-600 hover:bg-stone-50 hover:text-stone-900'
                }`}
              >
                <Icon name={item.icon} className={`h-5 w-5 ${active ? 'text-orange-800' : 'text-stone-500'}`} />
                {item.label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'

// Below the lg breakpoint the sidebar is a slide-over: a dialog that takes focus, keeps Tab inside, closes on
// Escape, a tap on the dim area, or choosing a link, and hands focus back to the menu button.
function Drawer({ businessId, onClose }: { businessId: string; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    panel.current?.querySelector<HTMLElement>('button')?.focus()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
      previous?.focus()
    }
  }, [])

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
      return
    }
    if (e.key !== 'Tab') return
    const list = Array.from(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    if (list.length === 0) return
    const first = list[0]
    const last = list[list.length - 1]
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <div className="fixed inset-0 z-50 lg:hidden" onKeyDown={onKeyDown}>
      <div aria-hidden="true" onClick={onClose} className="absolute inset-0 bg-stone-900/40" />
      <div
        ref={panel}
        id="mobile-menu"
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-white shadow-xl"
      >
        <div className="flex items-center justify-between px-5 py-3">
          <BrandLink />
          <button
            type="button"
            onClick={onClose}
            className={`flex h-11 w-11 items-center justify-center rounded-full text-stone-700 hover:bg-stone-100 ${focusRing}`}
          >
            <Icon name="x" />
            <span className="sr-only">Close menu</span>
          </button>
        </div>
        <SideNav businessId={businessId} onNavigate={onClose} />
      </div>
    </div>
  )
}

export function Shell({ children }: { children: ReactNode }) {
  const { business, email, signOut } = useBusiness()
  const [drawer, setDrawer] = useState(false)
  const closeDrawer = useCallback(() => setDrawer(false), [])

  // A drawer left open while the window grows to desktop width would come back on shrinking.
  useEffect(() => {
    const query = window.matchMedia('(min-width: 1024px)')
    const onChange = () => query.matches && setDrawer(false)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  return (
    <div className="min-h-screen bg-stone-50 text-stone-900">
      <a
        href="#main-content"
        className={`sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-full focus:bg-stone-900 focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-white ${focusRing}`}
      >
        Skip to content
      </a>

      <aside className="hidden border-r border-stone-200 bg-white lg:fixed lg:inset-y-0 lg:left-0 lg:flex lg:w-60 lg:flex-col">
        <div className="px-5 py-3">
          <BrandLink />
        </div>
        <SideNav businessId={business.id} />
      </aside>

      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 border-b border-stone-200 bg-white/90 backdrop-blur">
          <div className="mx-auto flex max-w-[1100px] items-center gap-2 px-3 py-2 sm:px-6">
            <button
              type="button"
              onClick={() => setDrawer(true)}
              aria-expanded={drawer}
              aria-controls="mobile-menu"
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-stone-700 hover:bg-stone-100 lg:hidden ${focusRing}`}
            >
              <Icon name="menu" />
              <span className="sr-only">Open menu</span>
            </button>
            <BusinessSwitcher />
            <div className="ml-auto flex shrink-0 items-center gap-1">
              <span className="hidden max-w-56 truncate text-sm text-stone-600 md:inline">{email}</span>
              <button
                type="button"
                onClick={signOut}
                className={`min-h-11 rounded-full px-4 text-sm font-semibold text-stone-700 hover:bg-stone-100 ${focusRing}`}
              >
                Sign out
              </button>
            </div>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="mx-auto max-w-[1100px] px-5 pb-20 pt-10 outline-none sm:px-8">
          {children}
        </main>
      </div>

      {drawer && <Drawer businessId={business.id} onClose={closeDrawer} />}
    </div>
  )
}
