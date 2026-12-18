/**
 * A small limit on how often one visitor can use a public form.
 *
 * The public endpoints — a review, a contact message, a password reset — take
 * requests from anyone, and nothing stopped one script from sending thousands:
 * filling a client's inbox, their storage, or guessing at a reset code. Kept
 * in memory: the site runs as one process, and a limit that forgets on a
 * restart still turns thousands of tries into a handful.
 */

const hits = new Map<string, number[]>()
let lastSweep = 0

/** True when this key may go ahead; records the attempt when it may. */
export function allow(key: string, max: number, windowMs: number): boolean {
  const now = Date.now()
  if (now - lastSweep > 10 * 60 * 1000) {
    lastSweep = now
    for (const [k, times] of hits) if (!times.some((t) => now - t < windowMs)) hits.delete(k)
  }
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs)
  if (recent.length >= max) {
    hits.set(key, recent)
    return false
  }
  recent.push(now)
  hits.set(key, recent)
  return true
}

/* Cloudflare's published edge ranges (https://www.cloudflare.com/ips-v4,
   2026-12-19). The origin has IPv4 addresses only, so Cloudflare always reaches
   it over IPv4. */
const CLOUDFLARE_V4 = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
].map((cidr) => {
  const [ip, bits] = cidr.split('/')
  const mask = Number(bits) === 0 ? 0 : (~0 << (32 - Number(bits))) >>> 0
  return { net: (ipv4ToInt(ip)! & mask) >>> 0, mask }
})

function ipv4ToInt(ip: string): number | null {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/)
  if (!m) return null
  const p = m.slice(1).map(Number)
  if (p.some((n) => n > 255)) return null
  return ((p[0] << 24) | (p[1] << 16) | (p[2] << 8) | p[3]) >>> 0
}

function isCloudflare(ip: string): boolean {
  const n = ipv4ToInt(ip.replace(/^::ffff:/, ''))
  return n !== null && CLOUDFLARE_V4.some((r) => ((n & r.mask) >>> 0) === r.net)
}

/**
 * The visitor's address.
 *
 * Traefik trusts no forwarding header a visitor sends: it drops them and
 * writes the address that actually connected into X-Real-Ip. That address is
 * Cloudflare's edge for the proxied hosts — and then Cloudflare's own
 * CF-Connecting-IP names the visitor — or the visitor themselves for a host
 * that is not proxied, or for anyone who skips Cloudflare and connects to the
 * server's IP directly. Taking CF-Connecting-IP from anyone else let a script
 * pick a new "address" for every request and walk straight past the limits.
 */
export function clientIp(req: Request): string {
  const peer = req.headers.get('x-real-ip')?.trim() || req.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || ''
  if (peer && isCloudflare(peer)) return req.headers.get('cf-connecting-ip')?.trim() || peer
  return peer || 'unknown'
}

export const tooMany = () =>
  Response.json({ ok: false, error: 'too-many' }, { status: 429, headers: { 'retry-after': '600' } })
