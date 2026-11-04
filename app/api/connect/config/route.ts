import { NextResponse, type NextRequest } from 'next/server'
import { squareSetup } from '@/lib/connectors/server'

// Tells the Data page which connections can be offered. Says only yes or no; no keys or ids.
export async function GET(request: NextRequest) {
  return NextResponse.json({ square: squareSetup(request.nextUrl.origin) !== null })
}
