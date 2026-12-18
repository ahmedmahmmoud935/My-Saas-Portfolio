'use server'

import type { PayloadRequest } from 'payload'
import { randomBytes } from 'node:crypto'
import { getDashboardContext } from './dashboard'
import { sendActivation } from './activation'
import { recordSlugRedirect } from './record-redirect'
import { cleanSlug, slugProblem } from './slug-rules'
import { seedStarter } from './starter'
import { applyTemplateDesign, restoreDesignBackup } from './design-clone'
import { isStarterField, type StarterField } from './starter-fields'

/**
 * What an action says when it declines. Returned rather than thrown: a
 * production build replaces a thrown error's message with a generic one before
 * it reaches the browser, so a coded throw arrived as "something went wrong"
 * and the dashboard could never say which thing it was.
 */
export type Refusal = { ok: false; code: string }

async function ownerCtx() {
  const ctx = await getDashboardContext()
  if (!ctx || !ctx.user.isOwner) throw new Error('forbidden')
  return ctx
}

export async function createClient(input: {
  name: string
  slug: string
  email: string
  storageLimitMb: number
  /** Which starting texts the portfolio is given. */
  field?: StarterField
}) {
  const ctx = await ownerCtx()
  const email = input.email.trim().toLowerCase()

  /* Checked before anything is made: a tenant created for an email that turns
     out to be taken was left behind with nobody to own it — a live address
     with no account. */
  const [slugTaken, emailTaken] = await Promise.all([
    ctx.payload.find({ collection: 'tenants', where: { slug: { equals: input.slug } }, limit: 1, depth: 0 }),
    ctx.payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1, depth: 0 }),
  ])
  if (slugTaken.docs.length) return { ok: false as const, code: 'slug-taken' }
  if (emailTaken.docs.length) return { ok: false as const, code: 'email-taken' }

  const tenant = await ctx.payload.create({
    collection: 'tenants',
    data: { name: input.name, slug: input.slug, storageLimitMb: input.storageLimitMb },
  })
  let user
  try {
    user = await ctx.payload.create({
      collection: 'users',
      data: {
        email,
        // Unusable random password — the client sets their own via the emailed link/code.
        password: `${randomBytes(18).toString('base64url')}A9!`,
        name: input.name,
        activated: false,
        tenants: [{ tenant: tenant.id }],
      },
    })
  } catch (e) {
    // All or nothing: no portfolio without the account that owns it.
    await ctx.payload.delete({ collection: 'tenants', id: tenant.id }).catch(() => {})
    console.error('[createClient] user failed, tenant removed:', e)
    return { ok: false as const, code: 'failed' }
  }
  /* A portfolio that opens with something in it: texts for their line of
     work, in both languages, ready to rewrite. Never fatal — a client with an
     empty page is still a client. */
  try {
    // Clone the owner's own portfolio design (ctx.tenantId) into the new client.
    await seedStarter(ctx.payload, tenant.id, isStarterField(input.field) ? input.field : 'general', input.name, ctx.tenantId)
  } catch (e) {
    console.error('[createClient] starter content failed:', e)
  }
  // Email the client a set-password link + 6-digit code (proves email ownership).
  const emailed = await sendActivation(ctx.payload, { id: user.id, email })
  return { ok: true as const, id: tenant.id, emailed }
}

/** Re-send the set-password link + code to an existing client. */
export async function resendActivation(email: string) {
  const ctx = await ownerCtx()
  const res = await ctx.payload.find({ collection: 'users', where: { email: { equals: email } }, limit: 1 })
  const u = res.docs[0]
  if (!u) return { ok: false as const, code: 'missing' }
  const emailed = await sendActivation(ctx.payload, { id: u.id, email: u.email })
  return emailed ? { ok: true as const } : { ok: false as const, code: 'email-failed' }
}

export async function updateTenant(
  id: number,
  data: { storageLimitMb?: number; domain?: string | null; slug?: string },
): Promise<{ ok: true } | Refusal> {
  const ctx = await ownerCtx()
  const { slug, ...rest } = data

  /* A username is the address people were given. Changing it is allowed —
     a client who signed up as "kamal" may want "kamal-semeta" — but the old
     one has to keep working, so the rename is recorded as a redirect and the
     middleware sends every path under it to the new name. */
  if (slug !== undefined) {
    const next = cleanSlug(slug)
    const problem = slugProblem(next)
    if (problem) return { ok: false, code: problem }

    const before = await ctx.payload.findByID({ collection: 'tenants', id, depth: 0 })
    if (before.slug !== next) {
      const taken = await ctx.payload.find({
        collection: 'tenants',
        where: { slug: { equals: next } },
        limit: 1,
        depth: 0,
      })
      if (taken.docs.length) return { ok: false, code: 'taken' }

      await ctx.payload.update({ collection: 'tenants', id, data: { slug: next } })
      await recordSlugRedirect({
        // The action has no request of its own; the helper only ever reaches
        // for `payload` on it.
        req: { payload: ctx.payload } as unknown as PayloadRequest,
        from: `/${before.slug}`,
        to: `/${next}`,
      })
    }
  }

  /* A domain is stored the one way the router reads it — bare host, lower
     case — so two spellings of the same domain cannot both be saved and fight
     over which portfolio it opens. */
  if (rest.domain !== undefined) {
    const host = normalizeDomain(rest.domain)
    if (rest.domain && !host) return { ok: false, code: 'domain-invalid' }
    if (host) {
      const clash = await ctx.payload.find({
        collection: 'tenants',
        where: { and: [{ domain: { equals: host } }, { id: { not_equals: id } }] },
        limit: 1,
        depth: 0,
      })
      if (clash.docs.length) return { ok: false, code: 'domain-taken' }
    }
    rest.domain = host
  }

  if (Object.keys(rest).length) await ctx.payload.update({ collection: 'tenants', id, data: rest })
  return { ok: true }
}

/** "https://WWW.Example.com/path" → "www.example.com"; empty or unusable → null. */
function normalizeDomain(v: string | null | undefined): string | null {
  const host = (v ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/[/?#].*$/, '')
    .replace(/:\d+$/, '')
    .replace(/\.$/, '')
  return /^(?=.{1,253}$)([a-z0-9-]+\.)+[a-z]{2,}$/.test(host) ? host : null
}

/** Suspend or re-enable a client (blocks login + hides their public site). */
export async function setSuspended(tenantId: number, suspended: boolean) {
  const ctx = await ownerCtx()
  await ctx.payload.update({ collection: 'tenants', id: tenantId, data: { suspended } })
  return { ok: true }
}

/** Permanently delete a client: all their content, media, users, then the tenant. */
export async function deleteClient(tenantId: number) {
  const ctx = await ownerCtx()
  const scoped = [
    'projects',
    'logos',
    'achievements',
    'testimonials',
    'team',
    'products',
    'articles',
    'visits',
    'site-settings',
    'media',
  ] as const
  for (const collection of scoped) {
    try {
      await ctx.payload.delete({ collection, where: { tenant: { equals: tenantId } } })
    } catch (e) {
      console.error(`[deleteClient] ${collection}`, e)
    }
  }
  // Users linked to this tenant.
  try {
    await ctx.payload.delete({ collection: 'users', where: { 'tenants.tenant': { equals: tenantId } } })
  } catch (e) {
    console.error('[deleteClient] users', e)
  }
  await ctx.payload.delete({ collection: 'tenants', id: tenantId })
  return { ok: true }
}

/**
 * Give a client the owner's page design — colours, fonts, layouts, shapes,
 * backgrounds and the section order — keeping all their words, images and
 * projects, and which sections they show or hide. Their previous design is
 * saved first; restoreClientDesign puts it back.
 */
export async function applyOwnerDesign(tenantId: number) {
  const ctx = await ownerCtx()
  try {
    return await applyTemplateDesign(ctx.payload, ctx.tenantId, tenantId)
  } catch (e) {
    console.error('[applyOwnerDesign]', e)
    return { ok: false as const, code: 'failed' as const }
  }
}

/** Put back the design a client had before the last applyOwnerDesign. */
export async function restoreClientDesign(tenantId: number) {
  const ctx = await ownerCtx()
  try {
    return await restoreDesignBackup(ctx.payload, tenantId)
  } catch (e) {
    console.error('[restoreClientDesign]', e)
    return { ok: false as const, code: 'failed' as const }
  }
}

export async function setClientPassword(userId: number, password: string) {
  const ctx = await ownerCtx()
  await ctx.payload.update({ collection: 'users', id: userId, data: { password } })
  return { ok: true }
}

/**
 * A client's login address, changed from the admin.
 *
 * The address is how they sign in, so the new one is checked before anything
 * is written: shaped like an email, and not already someone else's — Payload
 * would refuse a duplicate anyway, but with an error nobody could act on.
 *
 * A client's, or the owner's own — the owner's portfolio is a row in this list
 * like any other, and its login is theirs to change. Another owner's is not:
 * that is someone else's way in.
 */
export async function setClientEmail(
  userId: number,
  email: string,
): Promise<{ ok: true; changed: boolean; self: boolean } | Refusal> {
  const ctx = await ownerCtx()
  const next = email.trim().toLowerCase()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(next)) return { ok: false, code: 'invalid' }

  const user = await ctx.payload.findByID({ collection: 'users', id: userId, depth: 0 }).catch(() => null)
  if (!user) return { ok: false, code: 'missing' }
  const self = user.id === ctx.user.id
  if (user.isOwner && !self) return { ok: false, code: 'owner' }
  if ((user.email ?? '').toLowerCase() === next) return { ok: true, changed: false, self }

  const taken = await ctx.payload.find({
    collection: 'users',
    where: { email: { equals: next } },
    limit: 1,
    depth: 0,
  })
  if (taken.docs.length) return { ok: false, code: 'taken' }

  await ctx.payload.update({ collection: 'users', id: userId, data: { email: next } })
  return { ok: true, changed: true, self }
}
