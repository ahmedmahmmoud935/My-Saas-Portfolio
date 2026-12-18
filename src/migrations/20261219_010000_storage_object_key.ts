import { MigrateUpArgs, MigrateDownArgs, sql } from '@payloadcms/db-postgres'

/*
 * Payload 3.97's S3 storage plugin keeps each upload's object key in a hidden
 * _objectKey field. 20261219_000000_payload_3_97 missed it: the schema diff
 * behind it ran without R2 configured, so the storage plugin (and its field)
 * was not loaded. In production every media read failed with "column
 * media._objectkey does not exist" until this ran.
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(
    sql.raw(
      [
        'ALTER TABLE "media" ADD COLUMN IF NOT EXISTS "_objectkey" varchar;',
        'ALTER TABLE "attachments" ADD COLUMN IF NOT EXISTS "_objectkey" varchar;',
      ].join('\n'),
    ),
  )
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(
    sql.raw(
      [
        'ALTER TABLE "media" DROP COLUMN IF EXISTS "_objectkey";',
        'ALTER TABLE "attachments" DROP COLUMN IF EXISTS "_objectkey";',
      ].join('\n'),
    ),
  )
}
