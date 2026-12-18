import { getPayload } from 'payload'
import config from '@payload-config'
import { randomUUID } from 'crypto'
import { allow, clientIp } from '@/lib/rate-limit'

export const dynamic = 'force-dynamic'

function deviceFromUA(ua: string): 'mobile' | 'tablet' | 'desktop' {
  if (/iPad|Tablet/i.test(ua)) return 'tablet'
  if (/Mobi|Android|iPhone/i.test(ua)) return 'mobile'
  return 'desktop'
}

// Public, fire-and-forget visit tracking. Body: { tenant, page, project? }
export async function POST(req: Request) {
  /* Anyone can post here, and every call was a new row: one script could fill
     the database and every client's statistics with made-up visits. A person
     browsing opens a page every few seconds at most. Over the limit the visit
     is simply not counted — the page never waits on this. */
  if (!allow(`track:${clientIp(req)}`, 120, 10 * 60 * 1000)) return Response.json({ ok: false }, { status: 200 })
  try {
    const body = (await req.json()) as { tenant?: number; page?: string; project?: number }
    if (!body.tenant) return Response.json({ ok: false }, { status: 400 })

    const ua = req.headers.get('user-agent') || ''
    const country =
      req.headers.get('cf-ipcountry') || req.headers.get('x-vercel-ip-country') || null
    const referrer = req.headers.get('referer') || null

    // Stable visitor id via cookie.
    const cookie = req.headers.get('cookie') || ''
    let vid = /(?:^|;\s*)vid=([A-Za-z0-9-]{8,64})(?:;|$)/.exec(cookie)?.[1]
    let setCookie = false
    if (!vid) {
      vid = randomUUID()
      setCookie = true
    }

    const payload = await getPayload({ config })
    await payload.create({
      collection: 'visits',
      data: {
        tenant: body.tenant,
        page: String(body.page || 'home').slice(0, 100),
        project: body.project ?? null,
        device: deviceFromUA(ua),
        country: country && country !== 'XX' ? country : null,
        referrer: referrer ? referrer.slice(0, 500) : null,
        visitorId: vid,
      },
      overrideAccess: true,
    })

    const headers = new Headers({ 'content-type': 'application/json' })
    if (setCookie) {
      headers.append(
        'set-cookie',
        `vid=${vid}; Path=/; Max-Age=31536000; SameSite=Lax`,
      )
    }
    return new Response(JSON.stringify({ ok: true }), { headers })
  } catch {
    return Response.json({ ok: false }, { status: 200 })
  }
}
