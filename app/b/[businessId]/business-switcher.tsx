'use client'

import Link from 'next/link'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { focusRing } from '@/app/_ui/brand'
import { Icon } from '@/app/_ui/icons'
import { useBusiness } from './business-context'

// A menu button listing the user's businesses. Opens on click or arrow-down, closes on Escape, Tab, a click
// outside, or choosing a link; arrow keys, Home and End move between the items.
export function BusinessSwitcher() {
  const { business, businesses } = useBusiness()
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const menuId = useId()

  const items = useCallback(() => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []), [])

  const close = useCallback((returnFocus: boolean) => {
    setOpen(false)
    if (returnFocus) button.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return
    const current = menu.current?.querySelector<HTMLElement>('[aria-checked="true"]') ?? items()[0]
    current?.focus()
    function onPointerDown(e: PointerEvent) {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open, items])

  function onMenuKeyDown(e: React.KeyboardEvent) {
    const list = items()
    const at = list.indexOf(document.activeElement as HTMLElement)
    if (e.key === 'Escape') {
      e.preventDefault()
      close(true)
    } else if (e.key === 'Tab') {
      setOpen(false)
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      list[(at + 1) % list.length]?.focus()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      list[(at - 1 + list.length) % list.length]?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      list[0]?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      list[list.length - 1]?.focus()
    }
  }

  const itemClass = `flex min-h-11 items-center gap-2 rounded-xl px-3 text-sm text-stone-800 hover:bg-stone-100 ${focusRing}`

  return (
    <div ref={root} className="relative min-w-0">
      <button
        ref={button}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault()
            setOpen(true)
          }
        }}
        className={`flex min-h-11 max-w-full items-center gap-2 rounded-full px-3 text-sm font-semibold text-stone-900 hover:bg-stone-100 ${focusRing}`}
      >
        <span className="truncate">{business.name}</span>
        <Icon name="chevron-down" className="h-4 w-4 shrink-0 text-stone-500" />
        <span className="sr-only">Switch business</span>
      </button>
      {open && (
        <div
          ref={menu}
          id={menuId}
          role="menu"
          aria-label="Your businesses"
          onKeyDown={onMenuKeyDown}
          className="absolute left-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-2.5rem)] rounded-2xl border border-stone-200 bg-white p-2 shadow-lg"
        >
          {businesses.map((b) => (
            <Link
              key={b.id}
              href={`/b/${b.id}/home`}
              role="menuitemradio"
              aria-checked={b.id === business.id}
              onClick={() => setOpen(false)}
              className={itemClass}
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center text-orange-800">
                {b.id === business.id && <Icon name="check" className="h-4 w-4" strokeWidth={2.4} />}
              </span>
              <span className="truncate">{b.name}</span>
            </Link>
          ))}
          <div className="my-1 border-t border-stone-100" role="separator" />
          <Link href="/onboarding?new=1" role="menuitem" onClick={() => setOpen(false)} className={itemClass}>
            <span className="flex h-5 w-5 shrink-0 items-center justify-center text-stone-600">
              <Icon name="plus" className="h-4 w-4" />
            </span>
            Add a business
          </Link>
        </div>
      )}
    </div>
  )
}
