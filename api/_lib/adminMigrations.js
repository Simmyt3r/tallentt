// In-app, allowlisted database migrations for the authenticated Admin screen.
// SQL is loaded ONLY from known files bundled with the deployment. Never
// accept SQL text, file paths or migration URLs from a browser request.
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { query, getClient } from './db.js'

const bad = (status, message) => Object.assign(new Error(message), { status })

export const MIGRATION_CATALOG = Object.freeze([
  {id:'hat-engagement-types-2026-12',title:'BentoCard Section 2 Engagement Types',
   description:'Adds Engagement Status (Talent/Client), Engagement Type (11 categories), niche, and category-specific structured fields to Hats.',
   path:new URL('../../db/patch-hat-engagement-types-2026-12.sql',import.meta.url)},
  {id:'deal-read-status-2026-12',title:'Unified My Deals persistent read status',
   description:'Adds per-subscriber read timestamps for bookings and applications so My Deals Unread filter and read badges persist across sessions.',
   path:new URL('../../db/patch-deal-read-status-2026-12.sql',import.meta.url)},
  {id:'paystack-webhooks-2026-12',title:'Paystack webhook event log & duplicate protection',
   description:'Adds durable Paystack webhook delivery tracking, duplicate event suppression, and transfer reversal/failure audit records.',
   path:new URL('../../db/patch-paystack-webhooks-2026-12.sql',import.meta.url)},
  {id:'live-chat-2026-12',title:'Live real-time broadcast chat messages',
   description:'Adds persistent real-time live chat messages for active broadcast streams.',
   path:new URL('../../db/patch-live-chat-2026-12.sql',import.meta.url)},
  {id:'live-interactions-2026-12',title:'Live private inquiries, reactions & shares',
   description:'Adds private Live share counters, private emoji reactions, and private 1-to-1 Inquire messages (no public chat).',
   path:new URL('../../db/patch-live-interactions-2026-12.sql',import.meta.url)},
  {id:'live-moderation-2026-12',title:'Live moderation escalation, appeals & global unblock tracking',
   description:'Adds admin-reviewed Live reports, 1st/2nd/3rd strike escalation, 48h SLA appeals, and blocked_by ownership for global private unblock without touching sealed deals.',
   path:new URL('../../db/patch-live-moderation-2026-12.sql',import.meta.url)},
  {id:'live-monetization-2026-12',title:'Live tip fees, >30s qualified Discovery & Live Book surcharge',
   description:'Extends verified Discovery sessions for >30s visible Live watching and tracks Live-originated bookings for once-per-milestone 5% + 0.5% service charge.',
   path:new URL('../../db/patch-live-monetization-2026-12.sql',import.meta.url)},
  {id:'live-retention-ads-2026-12',title:'Live 7-day replay retention, external export, 60s Bento clips & Live ads',
   description:'Adds 7-day replay expiry and retention cleanup, external storage export tracking, permanent <=60s Bento clips, and max 1 <=15s skippable Live advert per session with rotation and temporary removal.',
   path:new URL('../../db/patch-live-retention-ads-2026-12.sql',import.meta.url)},
  {id:'stage-physical-2026-12',title:'Physical Stage invitations, multi-camera, judges & 70/30 scoring',
   description:'Adds Physical Stage invitations, multi-camera feeds, participant focus, 3 eligible judges or admin oversight, and 70% judge + 30% verified viewer scoring without public chat.',
   path:new URL('../../db/patch-stage-physical-2026-12.sql',import.meta.url)},
  {id:'stage-games-2026-12',title:'Stage Game Challenges (Chess, Draughts & licensed catalog)',
   description:'Adds authoritative Chess and Draughts matches, structured scopes for Ludo/Word Games/Ayo, disconnect forfeit handling, and verified licensing gates before third-party game activation.',
   path:new URL('../../db/patch-stage-games-2026-12.sql',import.meta.url)},
  {id:'stage-vault-2026-12',title:'Lifetime Work Pass achievements, 3D My Vault & Hall of Fame',
   description:'Adds immutable lifetime Work Pass achievements, private-by-control 3D Vault privacy controls, and 90-day inactivity pruning for Hall of Fame rankings.',
   path:new URL('../../db/patch-stage-vault-2026-12.sql',import.meta.url)},
  {id:'stage-sponsored-2026-12',title:'Sponsored Challenges (20/24/56 split & owner approval policies)',
   description:'Adds sponsor-funded 20% platform, 24% onlooker, 56% participant distribution, multi-participant acceptance gates, and owner-approval blocks for onlooker & walkover decisions.',
   path:new URL('../../db/patch-stage-sponsored-2026-12.sql',import.meta.url)},
  {id:'attendance-cancellation-2026-12',title:'Attendance timestamps, 10m check-in, no-show & cancellation policies',
   description:'Adds scheduled session attendance timestamps, page-open & camera checks, 10-minute check-in window, no-show admin review, 1 reschedule limit, 48h both-silent auto-cancel, and policy-gated sponsor refunds/strikes.',
   path:new URL('../../db/patch-attendance-cancellation-2026-12.sql',import.meta.url)},
  {id:'ecosystem-2026-12',title:'Consolidated Ecosystem (EOMS, Programmes, Calendar, Ratings, ODMS, HoF & Governance)',
   description:'Adds Stages 1–5 tables: verified multi-roles, external organisers, EOMS 4 record types, programmes, global calendar, ODP, 11-type weighted reciprocal ratings, ODMS, notification settings, 6-category Hall of Fame, independent governance/appeals, and sets My Vault default visibility to open.',
   path:new URL('../../db/patch-ecosystem-2026-12.sql',import.meta.url)},
  {id:'ad-settlement-simulation-2026-11',title:'Advertising settlement simulation audit (inactive)',
   description:'After advertising A, B, C. Immutable test-only snapshots, exact candidate allocations and review holds. Preview-only write flag; no wallet, revenue or real payout changes.',
   path:new URL('../../db/patch-ad-settlement-simulation-2026-11.sql',import.meta.url)},
  {id:'ad-sponsored-slots-2026-11',title:'Sponsor banner slots and Talent detachment (inactive)',
   description:'After Release B. Adds explicit Talent ad-policy acceptance, bounded placements and detach auditing; serving disabled by default and no wallet writes.',
   path:new URL('../../db/patch-ad-sponsored-slots-2026-11.sql',import.meta.url)},
  {id:'ad-campaign-management-2026-11',title:'Advertiser and campaign editorial review (inactive)',
   description:'Requires Advertising Financial Foundation. Adds draft idempotency, creative metadata and review audit history; no billing or automatic campaign activation.',
   path:new URL('../../db/patch-ad-campaign-management-2026-11.sql',import.meta.url)},
  {id:'ad-finance-foundation-2026-11',title:'Advertising campaign financial foundation (inactive)',
   description:'Adds isolated advertiser, campaign, immutable pricing-term, evidence, liability and allocation tables. No existing wallet/deal data changes and no payouts or campaign activation.',
   path:new URL('../../db/patch-ad-finance-foundation-2026-11.sql',import.meta.url)},
  {id:'orbit-explorer-proof-2026-11',title:'Explorer rewards and evidence-backed Discovery actions',
   description:'After Verified Orbit. Adds first-pair Explorer +1, durable Save actions, shared link proof, and second approved media evidence for genuine Discovery. No historical awards or funds.',
   path:new URL('../../db/patch-orbit-explorer-proof-2026-11.sql',import.meta.url)},
  {id:'orbit-verified-2026-11',title:'Qualified Discovery, verifiable Seals and Hat capacity',description:'After Orbit KeepUp, applies forward-only verified events, active-stay Discovery fraud holds and appeals, two-party source-verified commercial Seals, and grandfathered server-authoritative Hat quotas. No wallet changes.',path:new URL('../../db/patch-orbit-verified-2026-11.sql',import.meta.url)},
  {id:'orbit-milestones-2026-11',title:'KeepUp Orbit milestone audit ledger',description:'Apply after Associates. Begins forward-only, first-pair KeepUp point and three future-Hat unlock credits. Unfollow reverses points; repeat follows never mint unlock credits. No historical backfill.',path:new URL('../../db/patch-orbit-milestones-2026-11.sql',import.meta.url)},
  {id:'test-completed-commissions-2026-11',title:'TEST DATA: deduct commission on two completed deals',description:'User-authorized test adjustment only: Software developer ₦500,000 → ₦25,000 commission; Music ₦58,000 → ₦2,900 commission. Total ₦27,900 from the talent test wallets. Restricted to these exact completed deal IDs, checks prior payouts and balances, records receipts, and cannot deduct twice.',path:new URL('../../db/patch-test-completed-commissions-2026-11.sql',import.meta.url)},
  {id:'wallet-peer-transfers-2026-11',title:'ChombuTar wallet-to-wallet transfers',description:'Paired atomic wallet ledgers and idempotent transfer requests between registered subscribers. Apply before enabling transfers.',path:new URL('../../db/patch-wallet-peer-transfers-2026-11.sql',import.meta.url)},
  {id:'live-support-2026-10',title:'Live rooms, gifts and viewer activity',description:'Base Live schema: rooms, likes, viewer heartbeats, gift catalogue and wallet support. Apply before Cloudinary Live and Stage competitions.',path:new URL('../../db/live-support.sql',import.meta.url)},
  {id:'cloudinary-live-2026-10',title:'Cloudinary Live RTMP broadcasting',description:'Requires Live Support schema. Adds provider stream IDs, playback URLs and status synchronization for RTMP/HLS live broadcasts without storing publish keys.',path:new URL('../../db/patch-cloudinary-live-2026-10.sql',import.meta.url)},
  {id:'deal-cancellation-records-2026-10',title:'Deal cancellation audit records',description:'Record the actor and reason when either party cancels an unfunded deal; paid deals must use dispute resolution.',path:new URL('../../db/patch-deal-cancellation-records-2026-10.sql',import.meta.url)},
  {id:'subscriber-content-privacy-2026-10',title:'Showroom & Vibes privacy controls',description:'Independent subscriber-level restrictions on new Showroom hiring inquiries and Vibes comments. Existing jobs, chats and comments remain intact.',path:new URL('../../db/patch-subscriber-content-privacy-2026-10.sql',import.meta.url)},
  {id:'inbox-hidden-threads-2026-10',title:'Inbox private conversation hiding',description:'Enables per-subscriber hide for Associate and employment conversations. Work, payment and chat records are preserved; new activity reopens a hidden conversation.',path:new URL('../../db/patch-inbox-hidden-threads-2026-10.sql',import.meta.url)},
  {id:'vibes-shares-2026-10',title:'Vibes share counters',description:'Apply after Hits & Vibes. Tracks completed native-share or copied-link actions once per person per post per day, so engagement counts are based on activity rather than estimates.',path:new URL('../../db/patch-vibes-shares-2026-10.sql',import.meta.url)},
  {id:'vibes-threads-2026-10',title:'Vibes threaded comments & liker lists',description:'Apply after Hits & Vibes social feed. Adds parent-child comment hierarchy and indexes without changing old comments. People who liked a visible Vibe can be viewed through the existing likes table.',path:new URL('../../db/patch-vibes-threads-2026-10.sql',import.meta.url)},
  {id:'dual-role-billing-2026-10',title:'Dual-sided monthly salary fees and seal-time commissions',description:'Apply AFTER Employment and Monetization migrations. Configures fixed fees for each method, client/talent monthly receipts, and commission/refund adjustments.',path:new URL('../../db/patch-dual-role-billing-2026-10.sql',import.meta.url)},
  {id:'monetization-2026-10',title:'Marketplace commissions, salary tracking & subscriptions',description:'Grandfathers earlier deals; adds 5% commission receipts, salary tracking charges, subscription price setup, and manual-review business verification. Apply before using billing.',path:new URL('../../db/patch-monetization-2026-10.sql',import.meta.url)},
  {id:'reputation-2026-10',title:'Lifetime reputation and completed-work reviews',description:'Apply after employment. Starts future-event scoring; no historical points are invented.',path:new URL('../../db/patch-reputation-2026-10.sql',import.meta.url)},
  {
    id: 'employment-2026-10',
    title: 'Full-time agreements and salary confirmation',
    description: 'Adds private employment terms, salary reports, confirmation history and inbox conversations. No fees or reputation changes.',
    path: new URL('../../db/patch-employment-2026-10.sql', import.meta.url),
  },
  {
    id: 'talent-card-2026-10',
    title: 'Talent Card preferences and featured portfolio',
    description: 'Adds main talent, work preferences and private salary expectations. Apply before deploying Talent Card editing.',
    path: new URL('../../db/patch-talent-card-2026-10.sql', import.meta.url),
  },
  {
    id: 'messaging-2026-10',
    title: 'Unified messaging replies and read receipts',
    description: 'Apply after General subscriber chats. Adds quoted replies and Associate read receipts before deploying the unified inbox.',
    path: new URL('../../db/patch-messaging-2026-10.sql', import.meta.url),
  },
  {
    id: 'associates-2026-10',
    title: 'Associates and Subscribers',
    description: 'Mutual professional Associates, vouches, one-way subscribers, and request privacy.',
    path: new URL('../../db/patch-associates-2026-10.sql', import.meta.url),
  },
  {
    id: 'notification-priorities-2026-10',
    title: 'Notification priorities and daily digests',
    description: 'Protected Bento/Money alerts, Associate controls, and idempotent Fame digest delivery.',
    path: new URL('../../db/patch-notification-priorities-2026-10.sql', import.meta.url),
  },
  {
    id: 'push-defaults-2026-10',
    title: 'All push categories selected by default',
    description: 'Sets the future marketing preference column default to true; preserves every existing subscriber choice.',
    path: new URL('../../db/patch-push-defaults-2026-10.sql', import.meta.url),
  },
  {
    id: 'bento-inbox-2026-10',
    title: 'Bento fliers and inbox management',
    description: 'Bento card artwork, private notification deletion and chat visibility.',
    path: new URL('../../db/patch-bento-inbox-2026-10.sql', import.meta.url),
  },
  {
    id: 'bento-no-accent-2026-10',
    title: 'No-accent Bento option',
    description: 'Apply after Bento fliers. Allow neutral colour bands during card customization.',
    path: new URL('../../db/patch-bento-no-accent-2026-10.sql', import.meta.url),
  },
  {
    id: 'vibes-2026-10',
    title: 'Hits & Vibes social feed',
    description: 'Community posts, likes, replies, reports and signed media permits.',
    path: new URL('../../db/patch-vibes-2026-10.sql', import.meta.url),
  },
  {
    id: 'showroom-owner-removal-2026-10',
    title: 'Showroom owner removal',
    description: 'Owners may hide or restore Showroom entries without deleting Hats and deals.',
    path: new URL('../../db/patch-showroom-owner-removal-2026-10.sql', import.meta.url),
  },
  {
    id: 'showroom-gallery-2026-10',
    title: 'Independent Showroom gallery',
    description: 'Non-commercial photo and video posts, moderation, owner deletion and engagement.',
    path: new URL('../../db/patch-showroom-gallery-2026-10.sql', import.meta.url),
  },
  {
    id: 'live-stage-competitions-2026-10',
    title: 'Live Stage competitions',
    description: 'Stage competition rooms, video entrants, viewer voting and lifecycle management.',
    path: new URL('../../db/patch-live-stage-competitions-2026-10.sql', import.meta.url),
  },
  {
    id: 'community-chats-2026-10',
    title: 'General subscriber chats',
    description: 'Consent-based messaging inbox distinct from deal negotiation and payment conversations.',
    path: new URL('../../db/patch-community-chats-2026-10.sql',import.meta.url),
  },
  {
    id: 'deal-calls-2026-10',
    title: 'Deals Chat audio and video calls',
    description: 'Encrypted peer-to-peer call signaling for funded, active deals.',
    path: new URL('../../db/patch-deal-calls-2026-10.sql', import.meta.url),
  },
  {
    id: 'orbit-review-2026-10',
    title: 'Orbit Score and Hat data review',
    description: 'Admin-configured activity weights, audit-ready Hat data review and improvement notes.',
    path: new URL('../../db/patch-orbit-review-2026-10.sql', import.meta.url),
  },
  {
    id: 'admin-user-erasure-2026-10',
    title: 'Admin account deletion & media cleanup',
    description: 'Enable safeguarded subscriber erasure, minimal audit records and retryable Cloudinary cleanup.',
    path: new URL('../../db/patch-admin-user-erasure-2026-10.sql', import.meta.url),
  },
  {
    id:'vibes-report-resolution-2026-10',
    title:'Vibes report resolution audit',
    description:'Keep subscriber reports and administrator case outcomes instead of deleting evidence.',
    path:new URL('../../db/patch-vibes-report-resolution-2026-10.sql',import.meta.url),
  },
  {
    id:'vibes-media-capacity-2026-10',
    title:'Vibes flexible media galleries',
    description:'Up to ten signed media attachments per post, subject to aggregate byte and rate limits.',
    path:new URL('../../db/patch-vibes-media-capacity-2026-10.sql',import.meta.url),
  },
  {
    id:'vibes-video-2026-10',
    title:'Vibes automatically screened video media',
    description:'Signed videos up to 20MB; cleared uploads publish automatically and suspicious media enters review.',
    path:new URL('../../db/patch-vibes-video-2026-10.sql',import.meta.url),
  },
  {
    id:'online-presence-2026-10',
    title:'Online presence indicator',
    description:'Adds recent heartbeat online presence with an optional visibility preference.',
    path:new URL('../../db/patch-online-presence-2026-10.sql',import.meta.url),
  },
  {
    id:'vibes-editor-2026-10',
    title:'Vibes longer posts and editing',
    description:'Adds 10,000-character post/reply capacity and edit history timestamps.',
    path:new URL('../../db/patch-vibes-editor-2026-10.sql',import.meta.url),
  },
  {
    id: 'card-detail-2026-10',
    title: 'Card profile statement and Hat requirements',
    description: 'Adds long-form professional profile statements and per-Hat requirements without changing tagline data.',
    path: new URL('../../db/patch-card-detail-2026-10.sql', import.meta.url),
  },
  {
    id: 'work-pass-2026-10',
    title: 'Work Pass identity, proof & robot registry',
    description: 'Customer-approved completed-job photos, robot ownership and vetted issuer/endorsement tables. QR signing requires separate server configuration.',
    path: new URL('../../db/patch-work-pass-2026-10.sql', import.meta.url),
  },
  {
    id: 'work-pass-signing-2026-10',
    title: 'Work Pass signing key storage',
    description: 'Server-side encrypted signing key storage and safe key rotation. Admin can activate signing without uploading secrets.',
    path: new URL('../../db/patch-work-pass-signing-2026-10.sql', import.meta.url),
  },
  {
    id: 'password-recovery-2026-10',
    title: 'Password recovery',
    description: 'One-use expiring reset tokens and request throttling.',
    path: new URL('../../db/patch-password-recovery-2026-10.sql', import.meta.url),
  },
])

const checksum = sql => createHash('sha256').update(sql).digest('hex')
const publicDetails = migration => ({
  id: migration.id, title: migration.title, description: migration.description,
})

async function bundledSql(migration) {
  try {
    const sql = await readFile(migration.path, 'utf8')
    // Current allowlisted patches wrap the contents in BEGIN / COMMIT.
    // Strip these and let our single connection own the transaction,
    // lock, migration history and Admin audit atomically.
    if (!/^\s*(?:--[^\n]*\n\s*)*BEGIN\s*;/i.test(sql) || !/COMMIT\s*;\s*$/i.test(sql)) {
      throw bad(503, 'The bundled migration has an unsupported transaction format.')
    }
    const statements = sql.replace(/\bBEGIN\s*;/i, '').replace(/COMMIT\s*;\s*$/i, '').trim()
    if (!statements) throw bad(503, 'The bundled migration is empty.')
    return { sql: statements, checksum: checksum(sql) }
  } catch (error) {
    if (error.status) throw error
    console.error('Migration asset unavailable:', migration.id, error.code || error.message)
    throw bad(503, 'This deployment does not include the selected migration. Redeploy the application.')
  }
}

async function storedMigrations() {
  const { rows: installed } = await query("SELECT to_regclass('chombutar_schema_migrations') AS registry")
  if (!installed[0]?.registry) return new Map()
  const { rows } = await query('SELECT migration_id, checksum, applied_at, applied_by FROM chombutar_schema_migrations')
  return new Map(rows.map(item => [item.migration_id, item]))
}

export async function adminMigrationStatus() {
  const [stored, files, database] = await Promise.all([
    storedMigrations(), Promise.all(MIGRATION_CATALOG.map(bundledSql)),
    query('SELECT current_database() AS name'),
  ])
  const migrations = MIGRATION_CATALOG.map((item, index) => {
    const previous = stored.get(item.id)
    const hash = files[index].checksum
    return {
      ...publicDetails(item), checksum: hash,
      status: previous ? previous.checksum === hash ? 'applied' : 'changed' : 'pending',
      appliedAt: previous?.applied_at || null,
      appliedBy: previous?.applied_by || null,
    }
  })
  return { databaseName: database.rows[0]?.name || '', migrations,
    pendingCount: migrations.filter(x => x.status === 'pending').length }
}

export async function applyAdminMigration(adminId, { migrationId, confirm, checksum: expectedChecksum } = {}) {
  const migration = MIGRATION_CATALOG.find(x => x.id === migrationId)
  if (!migration) throw bad(400, 'Select a migration listed in the Admin panel.')
  if (confirm !== `APPLY ${migrationId}`) throw bad(400, 'Confirm the exact migration before applying it.')
  const file = await bundledSql(migration)
  if (expectedChecksum !== file.checksum) throw bad(409, 'The migration changed since you reviewed it. Refresh the list.')

  const client = await getClient()
  let began = false
  let released = false
  try {
    await client.query('BEGIN')
    began = true
    // Avoid accidentally blocking the database for a long period, or holding
    // a Vercel function open indefinitely. The lock is released on commit.
    await client.query("SET LOCAL lock_timeout = '2500ms'")
    await client.query("SET LOCAL statement_timeout = '25000ms'")
    const { rows: lock } = await client.query(
      'SELECT pg_try_advisory_xact_lock(154715, 202610) AS acquired',
    )
    if (!lock[0]?.acquired) throw bad(409, 'Another database migration is already running.')
    await client.query(`CREATE TABLE IF NOT EXISTS chombutar_schema_migrations (
      migration_id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      applied_by UUID REFERENCES users(id) ON DELETE SET NULL
    )`)
    const { rows: tracked } = await client.query(
      'SELECT checksum FROM chombutar_schema_migrations WHERE migration_id=$1 FOR UPDATE',
      [migration.id],
    )
    if (tracked.length) {
      if (tracked[0].checksum !== file.checksum)
        throw bad(409, 'This migration was already recorded with different SQL. Investigate before proceeding.')
      await client.query('COMMIT')
      began = false
      return { status: 'already_applied', migrationId: migration.id }
    }

    const started = Date.now()
    // A single trusted SQL batch runs inside the SAME transaction as audit
    // and history, ensuring failed patches cannot become marked "applied".
    await client.query(file.sql)
    await client.query(`INSERT INTO chombutar_schema_migrations
      (migration_id, checksum, applied_by) VALUES ($1,$2,$3)`,
      [migration.id, file.checksum, adminId])
    await client.query(`INSERT INTO admin_audit_logs
      (admin_id, action, target_type, metadata)
      VALUES ($1,'apply_db_migration','db_migration',$2::jsonb)`,
      [adminId, JSON.stringify({migrationId: migration.id, checksum: file.checksum})])
    await client.query('COMMIT')
    began = false
    return { status: 'applied', migrationId: migration.id, durationMs: Date.now() - started }
  } catch(error) {
    if (began) await client.query('ROLLBACK').catch(() => {})
    // The production pool has one connection. Release the rolled-back client
    // before writing a separate failure audit, otherwise that write waits on itself.
    began = false
    client.release()
    released = true
    // Failed attempts are noted separately after rollback; successful
    // migration-history entries and their audits are always atomic.
    await query(`INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
      VALUES ($1,'apply_db_migration_failed','db_migration',$2::jsonb)`,
      [adminId, JSON.stringify({migrationId: migration.id, reason: error.status ? 'rejected' : 'sql_error'})]
    ).catch(auditError => console.error('Migration failure audit unavailable:', auditError.code || auditError.message))
    // These are reviewed application validation messages from the scoped test batch.
    const testMessages=new Set([
      'The reviewed test deals are absent; no deductions applied.',
      'Reviewed test deal changed; no deductions applied.',
      'Test deal funding evidence is missing.',
      'Full fee-free test payout could not be verified.',
      'Insufficient test wallet balance; entire batch rolled back.',
      'Test wallet changed; entire batch rolled back.',
    ])
    if(migration.id==='test-completed-commissions-2026-11'&&error.code==='P0001'&&[...testMessages].some(message=>error.message===message||error.message.startsWith(message+' Deal ')))
      throw bad(409,error.message)
    if(migration.id==='test-completed-commissions-2026-11'&&error.code){
      console.error('Test commission batch failed:',error.code,error.constraint||'')
      throw bad(409,`Test deduction batch rolled back (${error.code}${error.constraint?', '+error.constraint:''}). No balances changed.`)
    }
    // Do not expose raw SQL/database errors to the browser.
    if (!error.status) {
      console.error('Admin migration failed:', migration.id, error.code || error.message)
      throw bad(500, 'Migration failed and was rolled back. Review server logs and database permissions.')
    }
    throw error
  } finally {
    if(!released)client.release()
  }
}
