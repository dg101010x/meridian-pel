'use client'

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'

const noopSubscribe = () => () => {}
const canAnimate = () =>
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window

export function Reveal({
  children,
  className = '',
  delay = 0,
}: {
  children: ReactNode
  className?: string
  delay?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const armed = useSyncExternalStore(noopSubscribe, canAnimate, () => false)
  const [shown, setShown] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || !armed) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setShown(true)
          io.disconnect()
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [armed])

  return (
    <div
      ref={ref}
      className={`${className} ${armed ? 'reveal' : ''} ${armed && shown ? 'is-in' : ''}`}
      style={armed ? { transitionDelay: `${delay}ms` } : undefined}
    >
      {children}
    </div>
  )
}
