import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/*
 * Payload 3.85.2 → 3.97.0 (security update). The new version reads a
 * reset_password_requested_at column on users — without it every user query,
 * login included, fails — and expects an index on each localized table's
 * _parent_id. Worked out by diffing what each version would push onto a
 * database built from these migrations; nothing else changed between them.
 * IF NOT EXISTS so a database that already has any of it is left alone.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  const statements = [
    'ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "reset_password_requested_at" timestamp(3) with time zone;',
    'CREATE INDEX IF NOT EXISTS "projects_blocks_beforeafter_locales_parent_id_idx" ON "projects_blocks_beforeafter_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "testimonials_locales_parent_id_idx" ON "testimonials_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "projects_blocks_text_locales_parent_id_idx" ON "projects_blocks_text_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "media_locales_parent_id_idx" ON "media_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "achievements_locales_parent_id_idx" ON "achievements_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "site_settings_navbar_links_locales_parent_id_idx" ON "site_settings_navbar_links_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "articles_locales_parent_id_idx" ON "articles_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "site_settings_sections_locales_parent_id_idx" ON "site_settings_sections_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "site_settings_mobile_bar_buttons_locales_parent_id_idx" ON "site_settings_mobile_bar_buttons_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "site_settings_content_expertise_items_locales_parent_id_idx" ON "site_settings_content_expertise_items_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "site_settings_highlights_locales_parent_id_idx" ON "site_settings_highlights_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "site_settings_content_experience_items_locales_parent_id_idx" ON "site_settings_content_experience_items_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "site_settings_content_education_items_locales_parent_id_idx" ON "site_settings_content_education_items_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "landing_locales_parent_id_idx" ON "landing_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "projects_locales_parent_id_idx" ON "projects_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "team_locales_parent_id_idx" ON "team_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "posts_locales_parent_id_idx" ON "posts_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "site_settings_locales_parent_id_idx" ON "site_settings_locales" USING btree ("_parent_id");',
    'CREATE INDEX IF NOT EXISTS "products_locales_parent_id_idx" ON "products_locales" USING btree ("_parent_id");',
  ]
  await db.execute(sql.raw(statements.join('\n')))
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  const statements = [
    'DROP INDEX IF EXISTS "projects_blocks_beforeafter_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "testimonials_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "projects_blocks_text_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "media_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "achievements_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "site_settings_navbar_links_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "articles_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "site_settings_sections_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "site_settings_mobile_bar_buttons_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "site_settings_content_expertise_items_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "site_settings_highlights_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "site_settings_content_experience_items_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "site_settings_content_education_items_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "landing_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "projects_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "team_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "posts_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "site_settings_locales_parent_id_idx";',
    'DROP INDEX IF EXISTS "products_locales_parent_id_idx";',
    'ALTER TABLE "users" DROP COLUMN IF EXISTS "reset_password_requested_at";',
  ]
  await db.execute(sql.raw(statements.join('\n')))
}
