'use client'

import React, { useState } from 'react'
import { tenantUrl } from '@/lib/tenant-url'
import { cleanSlug, slugProblem, slugProblemText } from '@/lib/slug-rules'
import { useRouter } from 'next/navigation'
import PageHeader from './PageHeader'
import { createClient, updateTenant, resendActivation, setSuspended, deleteClient, setClientEmail, applyOwnerDesign, restoreClientDesign } from '@/lib/owner-actions'
import { useDashLang } from './DashLang'
import { DEFAULT_STORAGE_MB } from '@/lib/quota'
import { STARTER_FIELDS, type StarterField } from '@/lib/starter-fields'

type Client = {
  id: number
  name: string
  slug: string
  domain: string
  storageLimitMb: number
  storageUsedMb: number
  suspended: boolean
  userId: number | null
  email: string
  /** This row's login is the signed-in owner's own. */
  self?: boolean
}

export default function UsersManager({ clients }: { clients: Client[] }) {
  const router = useRouter()
  const { t } = useDashLang()
  const [busy, setBusy] = useState(false)
  const [creating, setCreating] = useState(false)
  const [nc, setNc] = useState({ name: '', slug: '', email: '', storageLimitMb: DEFAULT_STORAGE_MB, field: 'designer' as StarterField })

  async function create() {
    if (!nc.name || !nc.slug || !nc.email) {
      alert(t('املأ كل الحقول', 'Fill in all fields'))
      return
    }
    const problem = slugProblem(nc.slug)
    if (problem) {
      alert(slugProblemText(problem, t('ar', 'en') === 'ar'))
      return
    }
    setBusy(true)
    try {
      const r = await createClient(nc)
      if (!r.ok) {
        alert(
          r.code === 'slug-taken'
            ? t('اسم المستخدم ده مستخدم مع عميل تاني.', 'Another client already has that username.')
            : r.code === 'email-taken'
              ? t('الإيميل ده مستخدم في حساب تاني.', 'Another account already uses that email.')
              : t('فشل الإنشاء — جرّب تاني.', 'Creation failed — try again.'),
        )
        return
      }
      setCreating(false)
      setNc({ name: '', slug: '', email: '', storageLimitMb: DEFAULT_STORAGE_MB, field: 'designer' })
      alert(
        r.emailed
          ? t('تم الإنشاء ✓ اتبعت للعميل رابط لتعيين كلمة السر', 'Created ✓ a set-password link was emailed to the client')
          : t(
              'العميل اتعمل ✓ بس إيميل كلمة السر ماوصلش. ابعته تاني من زرار «إرسال الرابط» جنب العميل.',
              'Client created ✓ but the password email did not go out. Send it again with the “Send link” button.',
            ),
      )
      router.refresh()
    } catch {
      alert(t('فشل الإنشاء (تأكد إن الـ slug/الإيميل غير مكرّرين)', 'Creation failed (check the slug/email are not duplicated)'))
    } finally {
      setBusy(false)
    }
  }

  async function saveQuota(c: Client, storageLimitMb: number, domain: string, slug: string, email: string) {
    const next = cleanSlug(slug)
    const problem = slugProblem(next)
    if (problem) {
      alert(slugProblemText(problem, t('ar', 'en') === 'ar'))
      return
    }
    const mail = email.trim().toLowerCase()
    const mailChanged = !!c.userId && mail !== (c.email ?? '').toLowerCase()
    if (mailChanged && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(mail)) {
      alert(t('الإيميل ده مش مكتوب صح', 'That email address is not well formed'))
      return
    }
    /* The email is how the client signs in, so changing it changes what they
       type at the login page tomorrow — worth a question, and worth saying. */
    if (mailChanged && c.self) {
      const ok = confirm(
        t(
          `ده الإيميل اللي انت بتدخل بيه اللوحة.\nتغييره من\n${c.email}\nإلى\n${mail}؟\n\nمن المرة الجاية هتدخل بالإيميل الجديد ونفس كلمة السر — اتأكد إنه مكتوب صح.`,
          `This is the email you sign in to the admin with.\nChange it from\n${c.email}\nto\n${mail}?\n\nNext time you sign in with the new one and the same password — make sure it is right.`,
        ),
      )
      if (!ok) return
    } else if (mailChanged) {
      const ok = confirm(
        t(
          `تغيير إيميل «${c.name}» من\n${c.email}\nإلى\n${mail}؟\n\nالعميل هيدخل بالإيميل الجديد من دلوقتي، وكلمة السر زي ما هي.`,
          `Change «${c.name}»'s email from\n${c.email}\nto\n${mail}?\n\nThey sign in with the new one from now on; the password stays the same.`,
        ),
      )
      if (!ok) return
    }
    /* Renaming is the one change here that alters an address people already
       have, so it is the one that asks first — and says what happens to the
       old one, which is not obvious. */
    if (next !== c.slug) {
      const ok = confirm(
        t(
          `تغيير اسم المستخدم من «${c.slug}» إلى «${next}»؟\nالرابط القديم هيفضل شغال وهيحوّل على الجديد تلقائيًا.`,
          `Rename «${c.slug}» to «${next}»?\nThe old address keeps working and redirects to the new one.`,
        ),
      )
      if (!ok) return
    }
    /* Refusals come back as values: a thrown message is replaced with a
       generic one in production, and the owner was told "unexpected error"
       for a name that was simply taken. */
    const saved = await updateTenant(c.id, { storageLimitMb, domain: domain || null, slug: next }).catch(() => null)
    if (!saved || !saved.ok) {
      const code = saved && !saved.ok ? saved.code : ''
      alert(
        code === 'taken'
          ? t('الاسم ده مستخدم مع عميل تاني', 'Another client already has that name')
          : code === 'domain-taken'
            ? t('الدومين ده مربوط بعميل تاني', 'Another client already has that domain')
            : code === 'domain-invalid'
              ? t('الدومين مش مكتوب صح — اكتبه زي example.com', 'That domain is not valid — write it like example.com')
              : code
            ? slugProblemText(code as Parameters<typeof slugProblemText>[0], t('ar', 'en') === 'ar')
            : t('مش قادر أحفظ — جرّب تاني', 'Could not save — try again'),
      )
      return
    }
    if (mailChanged && c.userId) {
      const res = await setClientEmail(c.userId, mail).catch(() => null)
      if (!res || !res.ok) {
        /* Say which reason it was: the one message for all of them left the
           owner looking at "it didn't change" with no idea why. */
        const code = res && !res.ok ? res.code : ''
        const why =
          code === 'taken'
            ? t('الإيميل ده مستخدم في حساب تاني.', 'Another account already uses that email.')
            : code === 'invalid'
              ? t('الإيميل ده مش مكتوب صح.', 'That email address is not well formed.')
              : code === 'owner'
                ? t('ده حساب مالك تاني — إيميله مش بيتغيّر من هنا.', 'That is another owner’s account — its email is not changed from here.')
                : code === 'missing'
                  ? t('الحساب ده مش موجود.', 'That account no longer exists.')
                  : t('حصل خطأ غير متوقّع — جرّب تاني.', 'Something unexpected went wrong — try again.')
        alert(`${t('الباقي اتحفظ، بس الإيميل متغيّرش:', 'Everything else saved, but the email did not change:')}\n${why}`)
        router.refresh()
        return
      }
      const self = res.self
      /* Your own login: you already have a password, so there is no link to
         send — only the address to use next time. */
      if (self) {
        alert(
          t(
            `إيميلك اتغيّر ✓\nمن دلوقتي بتدخل بـ ${mail} ونفس كلمة السر.`,
            `Your email changed ✓\nFrom now on you sign in with ${mail} and the same password.`,
          ),
        )
        router.refresh()
        return
      }
      /* A new address nobody has used yet: offer the link there, so the
         client learns about the change from the change itself. */
      if (
        confirm(
          t(
            `الإيميل اتغيّر ✓\nتبعت رابط تعيين كلمة السر على ${mail}؟`,
            `Email changed ✓\nSend a set-password link to ${mail}?`,
          ),
        )
      ) {
        const sent = await resendActivation(mail).catch(() => null)
        alert(sent?.ok ? t('تم إرسال الرابط ✓', 'Link sent ✓') : t('الإيميل ماتبعتش — جرّب تاني بعد شوية.', 'The email did not go out — try again shortly.'))
      }
    }
    router.refresh()
  }
  async function resendLink(c: Client) {
    if (!confirm(`${t('إرسال رابط تعيين كلمة السر إلى', 'Send a set-password link to')} ${c.email}؟`)) return
    const sent = await resendActivation(c.email).catch(() => null)
    alert(sent?.ok ? t('تم إرسال الرابط ✓', 'Link sent ✓') : t('الإيميل ماتبعتش — جرّب تاني بعد شوية.', 'The email did not go out — try again shortly.'))
  }
  async function toggleSuspend(c: Client) {
    const on = !c.suspended
    if (!confirm(on ? t('تعطيل حساب هذا العميل؟ مش هيقدر يدخل وموقعه هيتخفي.', 'Suspend this client? They cannot log in and their site is hidden.') : t('إعادة تفعيل الحساب؟', 'Re-enable this account?'))) return
    await setSuspended(c.id, on)
    router.refresh()
  }
  async function giveMyDesign(c: Client) {
    if (
      !confirm(
        `${t('تطبيق تصميم صفحتك على', 'Give your page design to')} «${c.name}»؟\n${t(
          'الألوان والخطوط والأشكال والخلفيات وترتيب الأقسام هتبقى زي صفحتك. كلامه وصوره ومشاريعه، والأقسام اللي مظهرها أو مخفيها، هتفضل زي ما هي. تصميمه الحالي هيتحفظ وتقدر ترجّعه.',
          'Colours, fonts, shapes, backgrounds and the section order will match your page. Their words, images and projects, and which sections they show or hide, stay as they are. Their current design is saved and can be put back.',
        )}`,
      )
    )
      return
    const r = await applyOwnerDesign(c.id).catch(() => null)
    alert(r?.ok ? t('تم تطبيق تصميمك ✓', 'Your design is applied ✓') : t('ماتطبقش — جرّب تاني.', 'It was not applied — try again.'))
    router.refresh()
  }
  async function undoMyDesign(c: Client) {
    if (!confirm(`${t('ترجيع تصميم', 'Put back the previous design of')} «${c.name}» ${t('اللي كان قبل آخر تطبيق؟', 'from before the last apply?')}`)) return
    const r = await restoreClientDesign(c.id).catch(() => null)
    alert(
      r?.ok
        ? t('رجع تصميمه القديم ✓', 'Their previous design is back ✓')
        : r && r.code === 'no-backup'
          ? t('مفيش تصميم قديم محفوظ للعميل ده.', 'There is no saved design for this client.')
          : t('ماترجعش — جرّب تاني.', 'It was not put back — try again.'),
    )
    router.refresh()
  }
  async function removeClient(c: Client) {
    if (!confirm(`${t('حذف العميل نهائيًا', 'Permanently delete')} «${c.name}»؟\n${t('هيتحذف كل مشاريعه وصوره وحسابه — مفيش رجوع.', 'All their projects, media and account will be deleted — irreversible.')}`)) return
    if (prompt(t('اكتب اسم المستخدم للتأكيد:', 'Type the username to confirm:')) !== c.slug) {
      alert(t('الاسم غير مطابق — اتلغى الحذف.', 'Username did not match — delete cancelled.'))
      return
    }
    await deleteClient(c.id)
    alert(t('تم الحذف ✓', 'Deleted ✓'))
    router.refresh()
  }

  return (
    <div>
      <PageHeader
        icon="👤"
        title={t('المستخدمون / العملاء', 'Users / clients')}
        subtitle={t('إنشاء عملاء، الحصص، والدومينات', 'Create clients, quotas and domains')}
        actions={<button className="btn btn-primary" onClick={() => setCreating(true)}>+ {t('عميل جديد', 'New client')}</button>}
      />

      <div className="proj-manage-grid" style={{ gridTemplateColumns: '1fr' }}>
        {clients.map((c) => (
          <ClientRow key={c.id} c={c} onSaveQuota={saveQuota} onPassword={() => resendLink(c)} onSuspend={() => toggleSuspend(c)} onDelete={() => removeClient(c)} onGiveDesign={() => giveMyDesign(c)} onUndoDesign={() => undoMyDesign(c)} />
        ))}
      </div>

      {creating && (
        <div className="modal-overlay" onClick={() => setCreating(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <button className="icon-btn" onClick={() => setCreating(false)}>✕</button>
              <strong>{t('عميل جديد', 'New client')}</strong>
            </div>
            <div className="modal-body">
              <label className="lbl">{t('الاسم', 'Name')}</label>
              <input className="field" value={nc.name} onChange={(e) => setNc({ ...nc, name: e.target.value })} />
              <label className="lbl">{t('اسم المستخدم (URL)', 'Username (URL)')}</label>
              <input className="field" dir="ltr" value={nc.slug} onChange={(e) => setNc({ ...nc, slug: cleanSlug(e.target.value) })} style={{ textAlign: 'start' }} />
              <p className="lbl" style={{ color: 'var(--sub)', marginTop: 4 }}>
                {t(
                  'حروف إنجليزي وأرقام وشرطة. كلمة واحدة زي kamal أو اتنين زي kamal-semeta. يتغيّر بعدين عادي والرابط القديم بيفضل شغال.',
                  'Latin letters, digits and hyphens. One word like kamal, or two like kamal-semeta. It can be changed later; the old address keeps working.',
                )}
              </p>
              <label className="lbl">{t('الإيميل', 'Email')}</label>
              <input className="field" dir="ltr" value={nc.email} onChange={(e) => setNc({ ...nc, email: e.target.value })} style={{ textAlign: 'start' }} />
              <p className="lbl" style={{ color: 'var(--sub)', marginTop: 4 }}>
                {t('هيوصل للعميل رابط على إيميله لتعيين كلمة السر بنفسه.', 'The client gets an email link to set their own password.')}
              </p>
              <label className="lbl">{t('مجاله (للقالب)', 'Their field (for the starter)')}</label>
              <div className="opt-opts" style={{ marginBottom: 4 }}>
                {STARTER_FIELDS.map((f) => (
                  <button key={f.id} type="button" className={`pill ${nc.field === f.id ? 'active' : ''}`} onClick={() => setNc({ ...nc, field: f.id })}>
                    {t(f.ar, f.en)}
                  </button>
                ))}
              </div>
              <p className="lbl" style={{ color: 'var(--sub)', marginTop: 4 }}>
                {t(
                  'موقعه هيفتح بتصميم صفحتك، ونصوص جاهزة لمجاله (عربي وإنجليزي)، ومشاريع وصور وآراء تجريبية واضح إنها مؤقتة — وهو يعدّلها أو يمسحها.',
                  'Their site opens in your page design, with ready texts for their field in both languages and clearly placeholder projects, images and reviews — for them to rewrite or remove.',
                )}
              </p>
              <label className="lbl">{t('حد التخزين (MB)', 'Storage limit (MB)')}</label>
              <input className="field" type="number" value={nc.storageLimitMb} onChange={(e) => setNc({ ...nc, storageLimitMb: Number(e.target.value) })} />
            </div>
            <div className="modal-foot">
              <button className="btn btn-ghost" onClick={() => setCreating(false)}>{t('إلغاء', 'Cancel')}</button>
              <button className="btn btn-primary" onClick={create} disabled={busy}>{busy ? '…' : t('إنشاء', 'Create')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function ClientRow({
  c,
  onSaveQuota,
  onPassword,
  onSuspend,
  onDelete,
  onGiveDesign,
  onUndoDesign,
}: {
  c: Client
  onSaveQuota: (c: Client, limit: number, domain: string, slug: string, email: string) => void
  onPassword: () => void
  onSuspend: () => void
  onDelete: () => void
  onGiveDesign: () => void
  onUndoDesign: () => void
}) {
  const [limit, setLimit] = useState(c.storageLimitMb)
  const { t } = useDashLang()
  const [domain, setDomain] = useState(c.domain)
  const [slug, setSlug] = useState(c.slug)
  const [email, setEmail] = useState(c.email)
  const pct = Math.min(100, Math.round((c.storageUsedMb / Math.max(1, limit)) * 100))
  return (
    <div className="panel" style={c.suspended ? { opacity: 0.7, borderColor: 'var(--danger)' } : undefined}>
      <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, alignItems: 'center' }}>
        <div style={{ textAlign: 'end' }}>
          <strong>{c.name}</strong> <span style={{ color: 'var(--sub)' }}>/{c.slug}</span>
          {c.suspended && <span className="pill" style={{ marginInlineStart: 8, color: 'var(--danger)', borderColor: 'var(--danger)' }}>{t('موقوف', 'Suspended')}</span>}
          <div style={{ color: 'var(--sub)', fontSize: 12 }} dir="ltr">{c.email}</div>
        </div>
        <a className="pill" href={tenantUrl(c.slug, c.domain)} target="_blank" rel="noreferrer">{t('عرض', 'View')}</a>
      </div>
      <div className="storage-bar" style={{ margin: '10px 0' }}><span style={{ width: `${pct}%` }} /></div>
      <div style={{ color: 'var(--sub)', fontSize: 12, textAlign: 'end', marginBottom: 8 }}>{c.storageUsedMb.toFixed(1)} / {limit} MB</div>
      <div className="grid-2">
        <div>
          <label className="lbl">{t('اسم المستخدم (الرابط)', 'Username (the address)')}</label>
          <input
            className="field"
            dir="ltr"
            value={slug}
            onChange={(e) => setSlug(cleanSlug(e.target.value))}
            style={{ textAlign: 'start' }}
          />
          <div className="lbl" style={{ color: 'var(--sub)', marginTop: 4 }} dir="ltr">
            viralpx.com/{slug || '…'}
          </div>
        </div>
        <div>
          <label className="lbl">{t('دومين مخصّص', 'Custom domain')}</label>
          <input className="field" dir="ltr" value={domain} onChange={(e) => setDomain(e.target.value)} style={{ textAlign: 'start' }} />
        </div>
      </div>
      <div className="grid-2" style={{ marginTop: 10 }}>
        <div>
          <label className="lbl">{t('الإيميل (بيدخل بيه)', 'Email (their login)')}</label>
          <input
            className="field"
            type="email"
            dir="ltr"
            value={email}
            disabled={!c.userId}
            onChange={(e) => setEmail(e.target.value)}
            style={{ textAlign: 'start' }}
          />
        </div>
        <div>
          <label className="lbl">{t('حد التخزين (MB)', 'Storage limit (MB)')}</label>
          <input className="field" type="number" value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10, justifyContent: 'flex-start', flexWrap: 'wrap' }}>
        <button className="btn btn-primary" onClick={() => onSaveQuota(c, limit, domain, slug, email)}>{t('💾 حفظ', '💾 Save')}</button>
        <button className="btn btn-ghost" onClick={onPassword} disabled={!c.userId}>{t('📧 إرسال رابط كلمة السر', '📧 Send password link')}</button>
        {!c.self && (
          <>
            <button className="btn btn-ghost" onClick={onGiveDesign}>{t('🎨 طبّق تصميمي', '🎨 Give my design')}</button>
            <button className="btn btn-ghost" onClick={onUndoDesign}>{t('↩ رجّع تصميمه القديم', '↩ Put back their design')}</button>
          </>
        )}
        <button className="btn btn-ghost" onClick={onSuspend}>{c.suspended ? t('▶ تفعيل', '▶ Enable') : t('⏸ تعطيل', '⏸ Suspend')}</button>
        <button className="btn btn-danger" onClick={onDelete} style={{ marginInlineStart: 'auto' }}>{t('🗑 حذف', '🗑 Delete')}</button>
      </div>
    </div>
  )
}
