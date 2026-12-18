import type { CollectionConfig } from 'payload'

/**
 * Clients + owner. Payload's built-in auth handles login sessions; password
 * set/reset is done via our own link+code flow (see src/lib/activation.ts and
 * /api/activate). `activated` gates login until the client sets their password.
 */
export const Users: CollectionConfig = {
  slug: 'users',
  admin: {
    useAsTitle: 'email',
    defaultColumns: ['email', 'name', 'isOwner', 'activated'],
  },
  /* Payload's default session is two hours with nothing renewing it, so a
     client who signed in after lunch found their saves refused by the
     evening. A dashboard you work in for an afternoon keeps you signed in for
     a month; five wrong passwords lock the account for fifteen minutes. */
  /* Accounts are made by the owner (createClient, server-side). Without this
     the default let any signed-in client POST /api/users — and, with isOwner
     open on create, make themselves a platform owner. */
  access: {
    create: ({ req }) => Boolean(req.user?.isOwner),
  },
  auth: {
    tokenExpiration: 60 * 60 * 24 * 30,
    maxLoginAttempts: 5,
    lockTime: 15 * 60 * 1000,
  },
  hooks: {
    // Block login until the client has activated (set their password via the
    // emailed link/code). Owners and already-activated users pass through.
    beforeLogin: [
      async ({ user, req }) => {
        if (!user) return
        if (user.isOwner) return
        if (!user.activated) {
          throw new Error('لازم تفعّل حسابك أولًا من الرابط اللي وصل على إيميلك.')
        }
        // Block login if the client's tenant is suspended.
        const tenantIds = (user.tenants ?? [])
          .map((t: { tenant?: number | { id: number } }) =>
            typeof t.tenant === 'object' ? t.tenant?.id : t.tenant,
          )
          .filter(Boolean)
        if (tenantIds.length) {
          const res = await req.payload.find({
            collection: 'tenants',
            where: { and: [{ id: { in: tenantIds } }, { suspended: { equals: true } }] },
            limit: 1,
            overrideAccess: true,
          })
          if (res.docs.length) throw new Error('حسابك موقوف حاليًا. تواصل مع الإدارة.')
        }
      },
    ],
  },
  fields: [
    { name: 'name', type: 'text' },
    {
      name: 'isOwner',
      type: 'checkbox',
      defaultValue: false,
      label: 'Platform owner',
      admin: {
        description: 'Owner can manage every tenant. Regular clients are scoped to their own tenant.',
      },
      access: {
        create: ({ req }) => Boolean(req.user?.isOwner),
        update: ({ req }) => Boolean(req.user?.isOwner),
      },
    },
    // Whether the client has set their password / confirmed their email.
    {
      name: 'activated',
      type: 'checkbox',
      defaultValue: false,
      admin: { hidden: true },
    },
    // One-time set-password token + 6-digit code (+ expiry). Hidden + not exposed.
    { name: 'resetToken', type: 'text', admin: { hidden: true }, access: { read: () => false } },
    { name: 'resetCode', type: 'text', admin: { hidden: true }, access: { read: () => false } },
    { name: 'resetExp', type: 'number', admin: { hidden: true }, access: { read: () => false } },
    // Wrong guesses at the current code. Five, and the code is spent.
    { name: 'resetAttempts', type: 'number', admin: { hidden: true }, access: { read: () => false } },
  ],
}
