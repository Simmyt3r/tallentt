import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import pg from 'pg'

const { Pool } = pg

let initPromise = null

function createPgPool(timeoutMs) {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
    max: 1,
    ...(timeoutMs ? { connectionTimeoutMillis: timeoutMs } : {}),
  })
  pool.on('error', (err) => {
    console.warn('[AI Studio] PostgreSQL pool error:', err?.code || err?.message || err)
  })
  return pool
}

function isPlaceholderDatabaseUrl(raw) {
  const value = String(raw || '').trim()
  if (!value) return true
  if (/USER:PASSWORD@HOST/i.test(value)) return true
  try {
    const parsed = new URL(value)
    const host = (parsed.hostname || '').toLowerCase()
    if (!host || host === 'host' || host === 'your-host' || host.endsWith('.example.com') || host.endsWith('.invalid')) {
      return true
    }
  } catch {
    return true
  }
  return false
}

async function initDefaultPool() {
  const dbUrl = String(process.env.DATABASE_URL || '').trim()
  if (dbUrl && (process.env.VERCEL || process.env.VERCEL_ENV || !isPlaceholderDatabaseUrl(dbUrl))) {
    if (process.env.VERCEL || process.env.VERCEL_ENV) {
      const pgPool = createPgPool()
      global.__tworldPool = pgPool
      return pgPool
    }
    const pgPool = createPgPool(2500)
    try {
      await pgPool.query('SELECT 1')
      global.__tworldPool = pgPool
      return pgPool
    } catch (err) {
      console.warn(`[AI Studio] External DATABASE_URL unreachable (${err.code || err.message}) — falling back to embedded in-memory PostgreSQL (PGlite).`)
      await pgPool.end().catch(() => {})
    }
  }
  return createEmbeddedPool()
}

async function createEmbeddedPool() {
  console.warn('[AI Studio] Starting embedded in-memory PostgreSQL (PGlite). Data resets on container sleep.')
  const { PGlite } = await import('@electric-sql/pglite')
  const { pgcrypto } = await import('@electric-sql/pglite/contrib/pgcrypto')
  const db = new PGlite({ extensions: { pgcrypto } })

  let tail = Promise.resolve()
  const pool = {
    async connect() {
      const previous = tail
      let release
      tail = new Promise((resolve) => { release = resolve })
      await previous
      return {
        query: async (sql, params) => {
          if (!params && sql.includes(';')) {
            const results = await db.exec(sql)
            return results.at(-1) || { rows: [] }
          }
          const result = await db.query(sql, params)
          return { ...result, rowCount: result.affectedRows }
        },
        release,
      }
    },
    async query(sql, params) {
      const client = await pool.connect()
      try {
        return await client.query(sql, params)
      } finally {
        client.release()
      }
    },
    async end() {
      await db.close()
    },
  }

  global.__tworldPool = pool

  const schemaSql = readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8')
  await db.exec(schemaSql)

  const liveSupportUrl = new URL('../../db/live-support.sql', import.meta.url)
  const liveSupportSql = readFileSync(liveSupportUrl, 'utf8')
  await db.exec(liveSupportSql)

  await db.exec(`CREATE TABLE IF NOT EXISTS chombutar_schema_migrations (
    migration_id TEXT PRIMARY KEY,
    checksum TEXT NOT NULL,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    applied_by UUID REFERENCES users(id) ON DELETE SET NULL
  )`)

  const sha256 = (s) => createHash('sha256').update(s).digest('hex')
  await db.query(
    `INSERT INTO chombutar_schema_migrations (migration_id, checksum) VALUES ($1, $2) ON CONFLICT (migration_id) DO NOTHING`,
    ['live-support-2026-10', sha256(liveSupportSql)],
  )

  const { MIGRATION_CATALOG } = await import('./adminMigrations.js')
  const excluded = new Set(['test-completed-commissions-2026-11', 'live-support-2026-10'])
  const legacyMigrations = MIGRATION_CATALOG.filter((m) => !m.id.endsWith('-2026-12') && !excluded.has(m.id)).reverse()
  const dec2026Migrations = MIGRATION_CATALOG.filter((m) => m.id.endsWith('-2026-12') && !excluded.has(m.id))
  const ordered = [...legacyMigrations, ...dec2026Migrations]

  for (const migration of ordered) {
    try {
      const sql = readFileSync(migration.path, 'utf8')
      await db.exec(sql)
      await db.query(
        `INSERT INTO chombutar_schema_migrations (migration_id, checksum) VALUES ($1, $2) ON CONFLICT (migration_id) DO NOTHING`,
        [migration.id, sha256(sql)],
      )
    } catch (err) {
      await db.exec('ROLLBACK;').catch(() => {})
      console.warn(`[AI Studio] Skipped optional migration ${migration.id}:`, err.message)
    }
  }

  return pool
}

export async function getPool() {
  if (global.__tworldPool) return global.__tworldPool
  if (!initPromise) {
    initPromise = initDefaultPool().catch((err) => {
      initPromise = null
      throw err
    })
  }
  return initPromise
}

export async function query(text, params) {
  const pool = await getPool()
  return pool.query(text, params)
}

export async function getClient() {
  const pool = await getPool()
  return pool.connect()
}