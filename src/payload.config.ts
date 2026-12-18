import { postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { s3Storage } from '@payloadcms/storage-s3'
import { multiTenantPlugin } from '@payloadcms/plugin-multi-tenant'
import path from 'path'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'
import sharp from 'sharp'

import { resendEmailAdapter } from './lib/email'
import { Users } from './collections/Users'
import { Tenants } from './collections/Tenants'
import { Media } from './collections/Media'
import { Projects } from './collections/Projects'
import { Articles } from './collections/Articles'
import { Redirects } from './collections/Redirects'
import { Posts } from './collections/Posts'
import { Logos } from './collections/Logos'
import { Testimonials } from './collections/Testimonials'
import { Team } from './collections/Team'
import { Products } from './collections/Products'
import { Achievements } from './collections/Achievements'
import { Visits } from './collections/Visits'
import { Imports } from './collections/Imports'
import { Notices } from './collections/Notices'
import { Feedback } from './collections/Feedback'
import { Attachments } from './collections/Attachments'
import { SiteSettings } from './globals/SiteSettings'
import { purgesPortfolio } from './lib/cdn-purge'
import { Landing } from './globals/Landing'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

// Only enable R2 when its env vars are present; otherwise media falls back to
// local disk so the admin can boot without cloud storage configured.
const hasR2 = Boolean(
  process.env.R2_BUCKET && process.env.R2_ENDPOINT && process.env.R2_ACCESS_KEY_ID,
)

// Bucket key prefix for uploads, and the public CDN in front of the bucket.
// Without R2_PUBLIC_URL, media keeps being served by this app (the old path).
const MEDIA_PREFIX = 'media'
const cdnBase = process.env.R2_PUBLIC_URL?.trim().replace(/\/+$/, '') || undefined

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: { baseDir: path.resolve(dirname) },
    meta: {
      titleSuffix: '— ViralPX',
    },
  },
  email: resendEmailAdapter,
  // Everything a portfolio page is built from purges that portfolio's pages
  // from Cloudflare when it changes (see cdn-purge). Visits are written by
  // the pages themselves, so they stay out of it.
  collections: [
    Users,
    purgesPortfolio(Tenants, (doc) => doc.id as number),
    purgesPortfolio(Media),
    purgesPortfolio(Projects),
    purgesPortfolio(Articles),
    Posts,
    purgesPortfolio(Redirects),
    purgesPortfolio(Logos),
    purgesPortfolio(Testimonials),
    purgesPortfolio(Team),
    purgesPortfolio(Products),
    purgesPortfolio(Achievements),
    Visits,
    Imports,
    purgesPortfolio(SiteSettings),
    Notices,
    Feedback,
    Attachments,
  ],
  globals: [Landing],
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    pool: { connectionString: process.env.DATABASE_URI || '' },
  }),
  // Bilingual everywhere: Arabic (RTL) + English. Default to Arabic.
  localization: {
    locales: [
      { label: 'العربية', code: 'ar', rtl: true },
      { label: 'English', code: 'en' },
    ],
    defaultLocale: 'ar',
    fallback: true,
  },
  sharp,
  plugins: [
    // Tenant isolation. More collections (projects, articles, logos,
    // testimonials, achievements, visits, site-settings) get added here in Phase 1.
    multiTenantPlugin({
      collections: {
        media: {},
        projects: {},
        articles: {},
        redirects: {},
        logos: {},
        testimonials: {},
        team: {},
        products: {},
        achievements: {},
        visits: {},
        // One settings document per tenant (behaves like a global).
        'site-settings': { isGlobal: true },
      },
      tenantsSlug: 'tenants',
      /* Which portfolios an account belongs to is the owner's to set. Left
         open, a client could PATCH their own user and add any other client's
         tenant — and with it read and write that client's whole site. */
      tenantsArrayField: {
        arrayFieldAccess: {
          create: ({ req }) => Boolean(req.user?.isOwner),
          update: ({ req }) => Boolean(req.user?.isOwner),
        },
      },
      // Owners can operate across every tenant.
      userHasAccessToAllTenants: (user) => Boolean(user?.isOwner),
    }),
    ...(hasR2
      ? [
          s3Storage({
            collections: {
              // Suggestion files: same bucket, their own folder, public
              // addresses under random names.
              attachments: {
                prefix: 'attachments',
                ...(cdnBase
                  ? {
                      generateFileURL: ({ filename, prefix }) =>
                        `${cdnBase}/${prefix ?? 'attachments'}/${encodeURIComponent(filename)}`,
                    }
                  : {}),
              },
              media: {
                prefix: MEDIA_PREFIX,
                // With a public CDN in front of the bucket, hand out its URLs
                // directly instead of streaming every image and video through
                // this server. `afterRead` rewrites the stored url on the way
                // out, so existing rows are corrected without a migration.
                //
                // Deliberately NOT setting `disablePayloadAccessControl`: that
                // would also unregister the /api/media/file/* handler, and old
                // links already in the wild point at it. Keeping it costs
                // nothing and leaves a fallback if the CDN is ever unreachable.
                ...(cdnBase
                  ? {
                      // Encode the filename like Payload's own S3 URL builder:
                      // plenty of uploads have spaces and Arabic in their names.
                      generateFileURL: ({ filename, prefix }) =>
                        `${cdnBase}/${prefix ?? MEDIA_PREFIX}/${encodeURIComponent(filename)}`,
                    }
                  : {}),
              },
            },
            bucket: process.env.R2_BUCKET as string,
            config: {
              endpoint: process.env.R2_ENDPOINT,
              region: 'auto',
              forcePathStyle: true,
              // R2 doesn't support the AWS SDK's default integrity checksums
              // (added in newer SDKs) — leaving them on makes uploads hang/fail.
              requestChecksumCalculation: 'WHEN_REQUIRED',
              responseChecksumValidation: 'WHEN_REQUIRED',
              credentials: {
                accessKeyId: process.env.R2_ACCESS_KEY_ID as string,
                secretAccessKey: process.env.R2_SECRET_ACCESS_KEY as string,
              },
            },
          }),
        ]
      : []),
  ],
})
