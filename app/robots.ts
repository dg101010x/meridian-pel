import type { MetadataRoute } from 'next'

// Private for now: ask crawlers to stay out entirely.
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', disallow: '/' } }
}
