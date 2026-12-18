import type { Payload } from 'payload'
import sharp from 'sharp'
import type { Loc } from './content-types'

/**
 * The demo work a brand-new portfolio opens with, so it looks like a finished
 * page the client edits rather than an empty shell.
 *
 * Everything here is neutral placeholder material — abstract gradient images
 * (no stock photos, no real faces) and text that reads as a template the
 * client replaces ("Project name", "Client name"). Nothing claims a real
 * employer, a real client or a real review under someone's name.
 */

const L = (ar: string, en: string): Loc => ({ ar, en })

/** Tasteful gradient pairs, in the studio palette's spirit (warm + muted). */
const GRADIENTS: [string, string][] = [
  ['#EDA478', '#B84B24'],
  ['#2B2E2A', '#1F211F'],
  ['#C9A27E', '#6E6B63'],
  ['#8FA68E', '#3C4A3A'],
  ['#D98C6A', '#2B2E2A'],
  ['#BAB8AE', '#44463F'],
]

/** A single diagonal-gradient WebP, rendered from SVG by sharp (prod has it). */
async function gradientWebp(a: string, b: string, w: number, h: number): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/>
    </linearGradient></defs>
    <rect width="${w}" height="${h}" fill="url(#g)"/>
  </svg>`
  return sharp(Buffer.from(svg)).webp({ quality: 82 }).toBuffer()
}

/** Store one generated gradient as a Media row for the tenant; null on failure. */
async function uploadGradient(
  payload: Payload,
  tenantId: number,
  a: string,
  b: string,
  w: number,
  h: number,
): Promise<number | null> {
  try {
    const buf = await gradientWebp(a, b, w, h)
    const rand = Math.random().toString(36).slice(2, 8)
    const media = await payload.create({
      collection: 'media',
      data: { tenant: tenantId, alt: 'placeholder' } as never,
      file: {
        data: buf as Buffer<ArrayBuffer>,
        mimetype: 'image/webp',
        name: `starter-${Date.now()}-${rand}.webp`,
        size: buf.length,
      },
      // A client's starter images don't count against their quota.
      context: { skipQuota: true },
    })
    return media.id as number
  } catch (e) {
    console.error('[starter-demo] gradient upload failed:', e)
    return null
  }
}

/** Placeholder titles for the demo work grid. */
const WORK: Loc[] = [
  L('مشروع تجريبي ١', 'Sample project 1'),
  L('مشروع تجريبي ٢', 'Sample project 2'),
  L('مشروع تجريبي ٣', 'Sample project 3'),
  L('مشروع تجريبي ٤', 'Sample project 4'),
  L('مشروع تجريبي ٥', 'Sample project 5'),
  L('مشروع تجريبي ٦', 'Sample project 6'),
]

export type DemoBrandMedia = { heroCoverId: number | null; aboutPhotoId: number | null }

/**
 * Fill a new tenant with demo work: gradient-covered projects, a couple of
 * placeholder achievements and reviews, and a hero/about image. Returns the
 * ids to point the portfolio's hero cover and about photo at. Every step is
 * best-effort — a failure anywhere leaves the rest in place.
 */
export async function seedDemoAssets(payload: Payload, tenantId: number): Promise<DemoBrandMedia> {
  // Project covers (4:3), one gradient each.
  const covers: number[] = []
  for (const [a, b] of GRADIENTS) {
    const id = await uploadGradient(payload, tenantId, a, b, 1600, 1200)
    if (id) covers.push(id)
  }

  // Demo projects — image/grid, published, newest first. Title is localized so
  // it is written in two passes (Arabic, then English onto the same row).
  for (let i = 0; i < WORK.length; i++) {
    const cover = covers[i % (covers.length || 1)]
    if (!cover) continue
    try {
      const p = await payload.create({
        collection: 'projects',
        locale: 'ar',
        data: {
          tenant: tenantId,
          title: WORK[i].ar,
          mediaType: 'image',
          projectType: 'grid',
          cover,
          published: true,
          sortOrder: i,
        } as never,
      })
      await payload.update({
        collection: 'projects',
        id: p.id,
        locale: 'en',
        data: { title: WORK[i].en } as never,
      })
    } catch (e) {
      console.error('[starter-demo] demo project failed:', e)
    }
  }

  // A few neutral achievements (numbers the client edits — not a claim about
  // anyone else).
  const ACH: { v: string; t: Loc }[] = [
    { v: '+50', t: L('مشروع مكتمل', 'Completed projects') },
    { v: '+30', t: L('عميل سعيد', 'Happy clients') },
    { v: '5', t: L('سنوات خبرة', 'Years of experience') },
  ]
  for (let i = 0; i < ACH.length; i++) {
    try {
      const a = await payload.create({
        collection: 'achievements',
        locale: 'ar',
        data: { tenant: tenantId, value: ACH[i].v, title: ACH[i].t.ar, sortOrder: i } as never,
      })
      await payload.update({
        collection: 'achievements',
        id: a.id,
        locale: 'en',
        data: { title: ACH[i].t.en } as never,
      })
    } catch (e) {
      console.error('[starter-demo] achievement failed:', e)
    }
  }

  // Two clearly-placeholder reviews, approved so they show (the client swaps
  // the name and words for real ones).
  const REV: { name: Loc; role: Loc; body: Loc }[] = [
    {
      name: L('اسم العميل', 'Client name'),
      role: L('المسمى الوظيفي', 'Job title'),
      body: L('رأي العميل في شغلك هيظهر هنا — استبدله برأي حقيقي.', 'A client review of your work will appear here — replace it with a real one.'),
    },
    {
      name: L('اسم العميل', 'Client name'),
      role: L('المسمى الوظيفي', 'Job title'),
      body: L('مكان لرأي عميل آخر عن تجربته معاك.', 'Room for another client to describe working with you.'),
    },
  ]
  for (let i = 0; i < REV.length; i++) {
    try {
      const r = await payload.create({
        collection: 'testimonials',
        locale: 'ar',
        data: {
          tenant: tenantId,
          name: REV[i].name.ar,
          role: REV[i].role.ar,
          content: REV[i].body.ar,
          rating: 5,
          source: 'admin',
          approved: true,
          sortOrder: i,
        } as never,
      })
      await payload.update({
        collection: 'testimonials',
        id: r.id,
        locale: 'en',
        data: { role: REV[i].role.en, content: REV[i].body.en } as never,
      })
    } catch (e) {
      console.error('[starter-demo] testimonial failed:', e)
    }
  }

  // Hero cover (wide) + about photo.
  const heroCoverId = await uploadGradient(payload, tenantId, '#EDA478', '#1F211F', 2000, 1100)
  const aboutPhotoId = covers[0] ?? (await uploadGradient(payload, tenantId, '#C9A27E', '#6E6B63', 1200, 1400))
  return { heroCoverId, aboutPhotoId }
}
