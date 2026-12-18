import type { Payload } from 'payload'
import { SECTION_ORDER } from './dashboard-nav'

/*
 * Giving an existing client the owner's page design, without touching their
 * work.
 *
 * Kept out of the 'use server' file on purpose: every export there is an
 * endpoint a browser can call, and these take a Payload instance and tenant
 * ids from whoever calls them. owner-actions wraps them behind the owner check.
 *
 * What moves: colours, fonts and layouts, component shapes, theme overrides,
 * the hero-cover and about-photo controls, grid columns, footer layout, the
 * page and per-section backgrounds, project-tab icons, and the section order.
 *
 * What stays the client's: every word and image, projects, categories, social
 * handles and which icons show, the navbar, the mobile bar, which sections are
 * shown or hidden, and how their own pictures are framed (posX/posY). Images
 * the client put behind their page or a section stay where they were.
 *
 * Every apply first saves the client's previous design (see BACKUP_PREFIX), so
 * restoreDesignBackup can put it back.
 */

type AnyRec = Record<string, unknown>

const rec = (v: unknown): AnyRec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as AnyRec) : {})
const rows = (v: unknown): AnyRec[] => (Array.isArray(v) ? (v as AnyRec[]) : [])
const has = (v: unknown) => v !== undefined && v !== null && v !== ''

/*
 * Backups live in the private `imports` collection (no access for anyone; read
 * only with overrideAccess) under a token of their own, so no migration is
 * needed. The bookmarklet only ever looks rows up by its own random token and
 * never sweeps the table, so these are never deleted by it.
 */
const BACKUP_PREFIX = 'design-backup:'
const backupToken = (tenantId: number) => `${BACKUP_PREFIX}${tenantId}:${Date.now()}`

/** The fields an apply writes, as they stand — what a restore puts back. */
const DESIGN_KEYS = [
  'colors',
  'style',
  'themeConfig',
  'themeOverrides',
  'footer',
  'gridCols',
  'heroCover',
  'aboutPhoto',
  'background',
  'backgroundLight',
  'sectionBg',
  'sections',
] as const

/** A relationship read at depth 0 is an id; at depth > 0 a doc. Either way, the id. */
function relId(v: unknown): number | null {
  if (typeof v === 'number') return v
  if (v && typeof v === 'object' && 'id' in v && typeof (v as { id: unknown }).id === 'number') return (v as { id: number }).id
  return null
}

async function settingsOf(payload: Payload, tenantId: number, locale: 'ar' | 'en') {
  const res = await payload.find({
    collection: 'site-settings',
    where: { tenant: { equals: tenantId } },
    limit: 1,
    depth: 0,
    locale,
    overrideAccess: true,
  })
  return (res.docs[0] as unknown as AnyRec | undefined) ?? null
}

/** Groups copied whole except the keys the client keeps. */
function groupWith(owner: unknown, client: unknown, keep: string[]): AnyRec {
  const out: AnyRec = { ...rec(owner) }
  delete out.id
  const c = rec(client)
  for (const k of keep) out[k] = c[k] ?? null
  return out
}

/** A page background: the owner's look, the client's own picture if they have one. */
function background(owner: unknown, client: unknown): AnyRec {
  const o = rec(owner)
  const c = rec(client)
  const image = relId(c.image)
  const type = o.type === 'image' && !image ? 'solid' : o.type
  return {
    type,
    color1: o.color1 ?? null,
    color2: o.color2 ?? null,
    color3: o.color3 ?? null,
    image,
    imageFixed: o.imageFixed ?? null,
    dim: o.dim ?? null,
  }
}

/**
 * Per-section backgrounds: the owner's rows, carrying over the picture or
 * video the client had behind that same section (and its framing). A row that
 * asks for a picture the client does not have falls back to its colour.
 */
function sectionBg(owner: unknown, client: unknown): AnyRec[] {
  const mine = new Map<string, AnyRec>()
  for (const r of rows(client)) mine.set(`${r.theme ?? 'dark'}:${r.section}`, r)
  return rows(owner)
    .filter((r) => r.section)
    .map((r) => {
      const c = mine.get(`${r.theme ?? 'dark'}:${r.section}`)
      const image = c ? relId(c.image) : null
      const videoUrl = c && has(c.videoUrl) ? String(c.videoUrl) : null
      let mode = r.mode
      if (mode === 'image' && !image) mode = 'color'
      if (mode === 'video' && !videoUrl) mode = 'color'
      const keepFrame = c && (image || videoUrl)
      return {
        theme: r.theme ?? 'dark',
        section: r.section,
        mode,
        color: r.color ?? null,
        colorLight: r.colorLight ?? null,
        image,
        videoUrl,
        fixed: r.fixed ?? null,
        dim: r.dim ?? null,
        posX: keepFrame ? (c.posX ?? null) : (r.posX ?? null),
        posY: keepFrame ? (c.posY ?? null) : (r.posY ?? null),
      }
    })
}

/**
 * The owner's section order with the client's own shown/hidden choice on each.
 * A section the client never saved a choice for keeps showing, as it does
 * now; one the client has and the owner does not goes on the end.
 */
function sections(owner: unknown, client: unknown): AnyRec[] {
  const ownerIds = [...rows(owner)]
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
    .map((r) => String(r.sectionId ?? ''))
    .filter(Boolean)
  const order = ownerIds.length ? ownerIds : [...SECTION_ORDER]
  const clientRows = [...rows(client)].sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0))
  const visible = new Map(clientRows.map((r) => [String(r.sectionId), r.visible !== false]))
  for (const r of clientRows) {
    const id = String(r.sectionId ?? '')
    if (id && !order.includes(id)) order.push(id)
  }
  const seen = new Set<string>()
  return order
    .filter((id) => (seen.has(id) ? false : (seen.add(id), true)))
    .map((id, i) => ({ sectionId: id, visible: visible.get(id) ?? true, order: i }))
}

/** The non-localized design fields to write, built from the owner's and the client's. */
function mergedDesign(owner: AnyRec, client: AnyRec): AnyRec {
  const tc = rec(owner.themeConfig)
  return {
    colors: groupWith(owner.colors, client.colors, []),
    style: groupWith(owner.style, client.style, []),
    themeConfig: { components: groupWith(tc.components, undefined, []), tokens: tc.tokens ?? null },
    themeOverrides: owner.themeOverrides ?? null,
    footer: groupWith(owner.footer, client.footer, []),
    gridCols: groupWith(owner.gridCols, client.gridCols, []),
    // Their own pictures stay framed the way they framed them.
    heroCover: groupWith(owner.heroCover, client.heroCover, ['posX', 'posY']),
    aboutPhoto: groupWith(owner.aboutPhoto, client.aboutPhoto, ['posX', 'posY']),
    background: background(owner.background, client.background),
    backgroundLight: background(owner.backgroundLight, client.backgroundLight),
    sectionBg: sectionBg(owner.sectionBg, client.sectionBg),
    sections: sections(owner.sections, client.sections),
  }
}

/** A stored design (backup) made writable again: drop row ids, keep relations as ids. */
function writable(saved: AnyRec): AnyRec {
  const out: AnyRec = {}
  for (const k of DESIGN_KEYS) {
    const v = saved[k]
    if (v === undefined) continue
    if (k === 'sectionBg') {
      out[k] = rows(v).map((r) => {
        const { id: _id, ...rest } = r
        return { ...rest, image: relId(r.image) }
      })
    } else if (k === 'sections') {
      out[k] = rows(v).map((r) => ({ sectionId: r.sectionId, visible: r.visible !== false, order: r.order ?? 0 }))
    } else if (k === 'background' || k === 'backgroundLight') {
      out[k] = { ...rec(v), image: relId(rec(v).image) }
    } else {
      out[k] = v
    }
  }
  return out
}

/** Project tabs: the owner's icons, each locale's label and the shown flag kept. */
async function applyTabIcons(payload: Payload, settingsId: number, ownerTabs: unknown, client: Record<'ar' | 'en', AnyRec>) {
  const o = rec(ownerTabs)
  for (const locale of ['ar', 'en'] as const) {
    const c = rec(client[locale].projTabs)
    const tab = (k: string) => {
      const ct = rec(c[k])
      return { visible: ct.visible ?? true, label: ct.label ?? null, icon: rec(o[k]).icon ?? ct.icon ?? null }
    }
    await payload.update({
      collection: 'site-settings',
      id: settingsId,
      locale,
      overrideAccess: true,
      data: { projTabs: { designs: tab('designs'), reels: tab('reels'), videos: tab('videos') } } as never,
    })
  }
}

export type DesignCloneResult = { ok: true } | { ok: false; code: 'same-tenant' | 'no-template' | 'no-settings' | 'no-backup' }

/** Give a client the template's (the owner's) design, saving theirs first. */
export async function applyTemplateDesign(
  payload: Payload,
  templateTenantId: number,
  clientTenantId: number,
): Promise<DesignCloneResult> {
  if (templateTenantId === clientTenantId) return { ok: false, code: 'same-tenant' }
  const owner = await settingsOf(payload, templateTenantId, 'ar')
  if (!owner) return { ok: false, code: 'no-template' }
  const clientAr = await settingsOf(payload, clientTenantId, 'ar')
  const clientEn = await settingsOf(payload, clientTenantId, 'en')
  if (!clientAr || !clientEn) return { ok: false, code: 'no-settings' }
  const settingsId = clientAr.id as number

  // The backup first: nothing is changed unless it is saved.
  const saved: AnyRec = {}
  for (const k of DESIGN_KEYS) saved[k] = clientAr[k] ?? null
  await payload.create({
    collection: 'imports',
    overrideAccess: true,
    data: {
      token: backupToken(clientTenantId),
      data: { design: saved, projTabs: { ar: clientAr.projTabs ?? null, en: clientEn.projTabs ?? null } },
      expiresAt: null,
    } as never,
  })

  await payload.update({
    collection: 'site-settings',
    id: settingsId,
    overrideAccess: true,
    data: mergedDesign(owner, clientAr) as never,
  })
  await applyTabIcons(payload, settingsId, owner.projTabs, { ar: clientAr, en: clientEn })
  return { ok: true }
}

/** Put back the design saved by the latest apply, and drop that backup. */
export async function restoreDesignBackup(payload: Payload, clientTenantId: number): Promise<DesignCloneResult> {
  const found = await payload.find({
    collection: 'imports',
    where: { token: { like: `${BACKUP_PREFIX}${clientTenantId}:` } },
    sort: '-createdAt',
    limit: 20,
    depth: 0,
    overrideAccess: true,
  })
  // `like` matches anywhere; keep the rows that are this client's.
  const row = found.docs.find((d) => String((d as unknown as AnyRec).token ?? '').startsWith(`${BACKUP_PREFIX}${clientTenantId}:`)) as unknown as AnyRec | undefined
  if (!row) return { ok: false, code: 'no-backup' }
  const clientAr = await settingsOf(payload, clientTenantId, 'ar')
  if (!clientAr) return { ok: false, code: 'no-settings' }
  const settingsId = clientAr.id as number

  const data = rec(row.data)
  await payload.update({
    collection: 'site-settings',
    id: settingsId,
    overrideAccess: true,
    data: writable(rec(data.design)) as never,
  })
  const tabs = rec(data.projTabs)
  for (const locale of ['ar', 'en'] as const) {
    const t = rec(tabs[locale])
    if (!Object.keys(t).length) continue
    const tab = (k: string) => {
      const x = rec(t[k])
      return { visible: x.visible ?? true, label: x.label ?? null, icon: x.icon ?? null }
    }
    await payload.update({
      collection: 'site-settings',
      id: settingsId,
      locale,
      overrideAccess: true,
      data: { projTabs: { designs: tab('designs'), reels: tab('reels'), videos: tab('videos') } } as never,
    })
  }
  await payload.delete({ collection: 'imports', id: row.id as number, overrideAccess: true })
  return { ok: true }
}
