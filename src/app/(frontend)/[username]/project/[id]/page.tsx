import StudioShell from '@/components/studio/StudioShell'
import { buildStudioData } from '@/lib/studio-data'
import Analytics from '@/components/portfolio/Analytics'
import React from 'react'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import { getPayload } from 'payload'
import config from '@payload-config'
import { getPortfolio, mediaUrl } from '@/lib/portfolio'
import { altOf } from '@/lib/project-types'
import { cleanHtml } from '@/lib/clean-html'
import { isEmbeddablePage, recoverEscapedHtml, splitHtmlDocument } from '@/lib/html-embed'
import { alternatesFor, absoluteUrl, creativeWorkJsonLd, langQuery, pageLocale, plainText, jsonLdScript } from '@/lib/seo'
import ProjectView, { type Mod, type SerializedProject } from '@/components/project/ProjectView'
import TrackVisit from '@/components/portfolio/TrackVisit'
import { resolveVideoUrl } from '@/lib/video'

type Params = {
  params: Promise<{ username: string; id: string }>
  searchParams?: Promise<{ lang?: string }>
}

/**
 * A video project's player for its own page: the same link the portfolio's
 * project window plays, framed to the cover's shape (a reel's cover is tall).
 * Only http(s) links are played — never a javascript: or data: URL in a frame.
 */
function videoOf(project: { mediaType?: string | null; videoUrl?: string | null; videoKind?: string | null; cover?: unknown }): SerializedProject['video'] {
  if (project.mediaType !== 'video') return null
  const v = resolveVideoUrl(project.videoUrl)
  if (!v || !/^https?:\/\//i.test(v.url)) return null
  const c = project.cover as { width?: number | null; height?: number | null } | null
  const ratio = c?.width && c?.height ? c.width / c.height : project.videoKind === 'reel' ? 9 / 16 : 16 / 9
  return { kind: v.kind, url: v.url, ratio }
}

function serializeModules(modules: unknown[]): Mod[] {
  if (!Array.isArray(modules)) return []
  const out: Mod[] = []
  for (const m of modules as Record<string, unknown>[]) {
    switch (m.blockType) {
      case 'text': {
        const textType = ((m.textType as string) === 'h1' || (m.textType as string) === 'h2'
          ? (m.textType as 'h1' | 'h2')
          : 'p')
        /* Un-escaped first, then cleaned, then handed over finished: the view
           does no more decoding, so nothing the cleaner took out can be
           decoded back in. A whole pasted page is split here too, and only
           its markup cleaned — its stylesheet is scoped by the view. */
        const raw = recoverEscapedHtml(String(m.value ?? ''))
        if (isEmbeddablePage(raw)) {
          const { html, css, dir } = splitHtmlDocument(raw)
          out.push({ type: 'text', textType, value: '', embed: { html: cleanHtml(html), css, dir } })
        } else {
          out.push({
            type: 'text',
            textType,
            value: cleanHtml(/<[a-z][\s\S]*>/i.test(raw) ? raw : raw.replace(/\n/g, '<br />')),
          })
        }
        break
      }
      case 'image': {
        const src = m.src as { width?: number | null; height?: number | null } | null
        out.push({ type: 'image', src: mediaUrl(m.src as never), w: src?.width ?? null, h: src?.height ?? null, alt: altOf(m.src) })
        break
      }
      case 'grid':
        out.push({
          type: 'grid',
          mobileCols: Math.min(3, Math.max(1, Number(m.mobileCols) || 1)),
          items: ((m.items as { src: unknown }[]) || [])
            .map((it) => {
              const src = mediaUrl(it.src as never)
              const s = it.src as { width?: number | null; height?: number | null } | null
              const ar = s && s.width && s.height ? s.width / s.height : 1
              return src ? { src, ar, w: s?.width ?? null, h: s?.height ?? null, alt: altOf(it.src) } : null
            })
            .filter(
              (x): x is { src: string; ar: number; w: number | null; h: number | null; alt: string } => !!x,
            ),
        })
        break
      case 'carousel': {
        const items = (m.items as { src: unknown }[]) || []
        // The frame's shape comes from the stored dimensions, not from
        // measuring the picture once it arrives in the browser: on a phone
        // the slider was still drawing its 4:3 default around 4:5 artwork.
        const firstSrc = items[0]?.src as { width?: number; height?: number } | undefined
        const w = firstSrc?.width
        const h = firstSrc?.height
        out.push({
          type: 'carousel',
          items: items.map((it) => mediaUrl(it.src as never)).filter((u): u is string => !!u),
          ratio: w && h ? w / h : null,
        })
        break
      }
      case 'video':
        out.push({
          type: 'video',
          embedUrl: String(m.embedUrl ?? ''),
          poster: mediaUrl(m.poster as never, 'card'),
        })
        break
      case 'beforeafter':
        out.push({
          type: 'beforeafter',
          before: mediaUrl(m.before as never),
          after: mediaUrl(m.after as never),
          labelBefore: (m.labelBefore as string) ?? null,
          labelAfter: (m.labelAfter as string) ?? null,
        })
        break
      case 'separator':
        out.push({ type: 'separator', spacing: (m.spacing as 'compact' | 'normal' | 'large') || 'normal' })
        break
    }
  }
  return out
}

/** One address per project, so www and the bare domain don't count as two. */
/**
 * The project's own words, for a meta description, when the description field
 * was left empty.
 *
 * A finished case study can run to a thousand words in the page builder and
 * still leave that one field blank — and the page then went to Google with no
 * description at all, indistinguishable from a project that is a picture and a
 * title. The paragraphs are what a reader would call the description; the
 * headings above them ("Deliverables", "The idea") describe the page's
 * furniture, not the work, so they are only used when there are no paragraphs.
 */
/**
 * A project told only in pictures, said in one sentence.
 *
 * With no description and no text module, the page gave search results and
 * AI assistants a title and nothing else to read — which is how a portfolio
 * of finished work came back as "I can't see any projects".
 */
function saidInPictures(title: string, category: string | null | undefined, owner: string, locale: 'ar' | 'en') {
  return locale === 'en'
    ? `${title}${category ? ` — a ${category} project` : ''} by ${owner}. See the full project in pictures.`
    : `${title}${category ? ` — مشروع ${category}` : ''} من أعمال ${owner}. شوف المشروع كامل بالصور.`
}

function textFromModules(modules: unknown): string | undefined {
  if (!Array.isArray(modules)) return undefined
  const said = (only?: string) =>
    (modules as Record<string, unknown>[])
      .filter((m) => m.blockType === 'text' && (!only || m.textType === only))
      .map((m) => String(m.value ?? '').trim())
      .filter(Boolean)
      .join(' ')
  return said('p') || said() || undefined
}

/**
 * Every project page used to carry only a canonical, so all of them fell back
 * to the app's own title and description — the same two lines on every project
 * on the platform, and no image when one was shared.
 */
export async function generateMetadata({ params, searchParams }: Params): Promise<Metadata> {
  const { username, id } = await params
  const { lang } = (await searchParams) ?? {}
  const locale = await pageLocale(lang)
  const alternates = await alternatesFor(`/${username}/project/${id}`, {
    tenantSlug: username,
    locale,
  })

  try {
    const payload = await getPayload({ config })
    const tenants = await payload.find({
      collection: 'tenants',
      where: { slug: { equals: username } },
      limit: 1,
      depth: 0,
    })
    const tenant = tenants.docs[0]
    if (!tenant || (tenant as { suspended?: boolean }).suspended) return { alternates }

    const project = await payload.findByID({
      collection: 'projects',
      id,
      depth: 1,
      locale,
      fallbackLocale: locale === 'ar' ? 'en' : 'ar',
    })
    if (!project || (project.tenant as { id?: number } | number) === undefined) return { alternates }
    const ownerId =
      typeof project.tenant === 'object' ? (project.tenant as { id?: number })?.id : project.tenant
    if (ownerId !== tenant.id) return { alternates }

    const seo = (project as {
      seo?: { title?: string | null; description?: string | null; noindex?: boolean | null; nofollow?: boolean | null }
    }).seo
    const title = seo?.title || `${project.title} — ${tenant.name}`
    const category = (project as { category?: string | null }).category
    const description =
      seo?.description ||
      plainText(project.description) ||
      plainText(textFromModules(project.modules)) ||
      saidInPictures(project.title, category, tenant.name, locale)
    const cover = mediaUrl(project.cover as never, 'card')

    return {
      title,
      description,
      alternates,
      robots: { index: !seo?.noindex, follow: !seo?.nofollow },
      openGraph: {
        title,
        description,
        images: cover ? [cover] : undefined,
        type: 'article',
      },
      twitter: { card: 'summary_large_image', title, description, images: cover ? [cover] : undefined },
    }
  } catch {
    return { alternates }
  }
}

export default async function ProjectDetailPage({ params, searchParams }: Params) {
  const { username, id } = await params
  // Same rule as the portfolio page: ?lang decides, and without it the
  // portfolio's own language does. The page used to read Arabic no matter
  // what, so opening a project from an English site switched language
  // underneath the visitor.
  const { lang } = (await searchParams) ?? {}
  const locale = await pageLocale(lang)
  const payload = await getPayload({ config })

  const tenants = await payload.find({
    collection: 'tenants',
    where: { slug: { equals: username } },
    limit: 1,
    depth: 0,
  })
  const tenant = tenants.docs[0]
  // A suspended client's whole site is off, not just its home page.
  if (!tenant || (tenant as { suspended?: boolean }).suspended) notFound()

  let project
  try {
    project = await payload.findByID({
      collection: 'projects',
      id,
      depth: 2,
      locale,
      fallbackLocale: locale === 'ar' ? 'en' : 'ar',
    })
  } catch {
    notFound()
  }
  // Ensure the project belongs to this tenant and isn't a hidden draft.
  const projTenant = typeof project.tenant === 'object' ? project.tenant?.id : project.tenant
  if (!project || projTenant !== tenant.id) notFound()
  if (project.published === false) notFound()

  const settingsRes = await payload.find({
    collection: 'site-settings',
    where: { tenant: { equals: tenant.id } },
    limit: 1,
    // depth 1, not 0: the navbar's logo is an upload relation, and at depth 0
    // it arrives as a bare id — mediaUrl returns null and the bar silently
    // falls back to the first letter of the name. That is why the navbar
    // looked different here from the one on the portfolio itself.
    depth: 1,
    locale,
    fallbackLocale: locale === 'ar' ? 'en' : 'ar',
  })

  const serialized: SerializedProject = {
    title: project.title,
    category: project.category,
    description: project.description
      ? cleanHtml(/<[a-z][\s\S]*>/i.test(project.description) ? project.description : project.description.replace(/\n/g, '<br />'))
      : project.description,
    projectType: (project.projectType as SerializedProject['projectType']) || 'grid',
    cover: mediaUrl(project.cover),
    images: (project.images || [])
      .map((im) => {
        const src = mediaUrl(im.image)
        const m = im.image as { width?: number | null; height?: number | null } | null
        return src ? { src, w: m?.width ?? null, h: m?.height ?? null, alt: altOf(im.image) } : null
      })
      .filter((p): p is { src: string; w: number | null; h: number | null; alt: string } => !!p),
    modules: serializeModules(project.modules as unknown[]),
    imageWord: locale === 'en' ? 'image' : 'صورة',
    video: videoOf(project),
  }

  const settings = settingsRes.docs[0] ?? null

  const q = await langQuery(locale)

  const portfolio = await getPortfolio(username, locale)
  if (!portfolio) notFound()
  const d = buildStudioData(portfolio, locale, q)

  return (
    <StudioShell d={d} base={d.homeHref} langHref={`?lang=${locale === 'en' ? 'ar' : 'en'}`}>
      <Analytics id={settings?.seoTools?.analyticsId} />
      {/* Opening a project was never recorded, so "most viewed projects" had
          nothing to count and sat empty however much traffic came through. */}
      <TrackVisit tenant={tenant.id} page="project" project={project.id} />

      {/* eslint-disable-next-line react/no-danger */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: jsonLdScript(
            creativeWorkJsonLd({
              name: String(project.title ?? ''),
              description:
                plainText(project.description, 400) ||
                plainText(textFromModules(project.modules), 400) ||
                saidInPictures(
                  String(project.title ?? ''),
                  (project as { category?: string | null }).category,
                  tenant.name,
                  locale,
                ),
              image: mediaUrl(project.cover as never, 'card'),
              url: await absoluteUrl(`/${tenant.slug}/project/${id}`, tenant.slug),
              authorName: tenant.name,
              authorUrl: await absoluteUrl(`/${tenant.slug}`, tenant.slug),
              datePublished: (project as { createdAt?: string }).createdAt ?? null,
              genre: (project as { category?: string | null }).category ?? null,
            }),
          ),
        }}
      />
      <ProjectView project={serialized} backHref={d.workHref} backLabel={d.ui.backWork} />
    </StudioShell>
  )
}
