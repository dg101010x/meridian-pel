import type { Tone } from '@/lib/view'

// Colour roles for the owner view. Colour is never the only signal: every badge also carries text.
// green = measured, amber = quick read or trial, blue = guard, grey (dashed) = benchmark, queued, unavailable,
// red = a real breach only.
export const TONE: Record<Tone, { chip: string; card: string; bar: string }> = {
  green: { chip: 'bg-green-50 text-green-800', card: 'border-green-200 bg-white', bar: 'bg-green-600' },
  amber: { chip: 'bg-amber-50 text-amber-900', card: 'border-amber-200 bg-white', bar: 'bg-amber-500' },
  blue: { chip: 'bg-blue-50 text-blue-800', card: 'border-blue-200 bg-white', bar: 'bg-blue-600' },
  grey: { chip: 'bg-stone-100 text-stone-700', card: 'border-dashed border-stone-300 bg-stone-50', bar: 'bg-stone-400' },
  red: { chip: 'bg-red-50 text-red-800', card: 'border-red-200 bg-white', bar: 'bg-red-600' },
}

export const BADGE_CLASS = 'inline-flex w-fit items-center rounded-full px-2.5 py-1 text-xs font-bold uppercase tracking-wider'
