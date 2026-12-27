// Path: api/admin/index.js
import { query, getClient } from '../_lib/db.js'
import { DEAL_WORK_STATUS_SQL } from '../../shared/dealWorkStatus.js'
import {pendingVibesVideos,reviewVibesVideo} from '../_lib/vibesReview.js'
import {reconcileCommissionLedger} from '../_lib/commissionLedger.js'
import {financeSummary,financeAudit,financeLiabilityAudit} from '../_lib/financeReporting.js'
import {financeIntegritySnapshot,reconcileFullLedger} from '../_lib/financeIntegrity.js'
import {financePaystackReferenceReview} from '../_lib/financePaystackReview.js'
import { adminBillingStatus, adminPlanPrice, adminReviewBusiness } from '../_lib/billing.js'
import { adminSalaryPrice } from '../_lib/salaryTrackingFees.js'
import {adminAdvertisingQueue,adminAdvertisingReview} from '../_lib/adCampaigns.js'
import {adminAdvertisingSettlementOverview,adminAdvertisingSettlementPreview} from '../_lib/adSettlementPreview.js'
import {adminAdvertisingPilotReadiness} from '../_lib/adPilotReadiness.js'
import {adminAdSimulationList,adminAdSimulationDetail,createAdminAdSimulation,reviewAdminAdSimulation} from '../_lib/adSimulation.js'
import {resolveBroadcastAvailability} from '../_lib/liveTransport.js'
import {getUserErasurePreview,eraseSubscriber,mediaErasureStatus,processErasureMediaQueue} from '../_lib/adminUserErasure.js'
import {orbitAdminStatus,saveOrbitWeights,newHatReviewQueue,reviewHatData} from '../_lib/accountOrbit.js'
import {adminDiscoveryQueue,adminDiscoveryDecision,revokeVerifiedAward} from '../_lib/qualifiedDiscovery.js'
import { adminGalleryQueue, adminGalleryDecision } from '../_lib/showroomGallery.js'
import { adminMigrationStatus, applyAdminMigration } from '../_lib/adminMigrations.js'
import { adminSigningStatus, adminActivateSigning } from '../_lib/workPassSigning.js'
import { getSessionUser } from '../_lib/auth.js'
import { json, methodNotAllowed, readBody } from '../_lib/http.js'
import { bookingLifecycle, listDisputes, getDispute } from '../_lib/bookingLifecycle.js'
import {
  notifyApplicationStatus,
  notifyEscrowCancelled,
  notifyHatModeration,
  notifyWithdrawalStatusByTransaction,
} from '../_lib/notifications.js'
import { resolveDispute as resolveLiveDispute } from '../_lib/live.js'
import { adminLiveModerationQueue, moderationSchemaInstalled, resolveLiveReport, resolveModerationAppeal } from '../_lib/liveModeration.js'
import { listAdminLiveAds, upsertLiveAdUnit, toggleLiveAdRemoval, runLiveRetentionCleanup } from '../_lib/liveRetentionAds.js'
import { adminStageOversight } from '../_lib/stageCompetitions.js'
import { adminGameLicensingAction } from '../_lib/stageGames.js'
import { adminAwardAchievement, pruneInactiveHallOfFame } from '../_lib/stageVault.js'
import { adminConfigureSponsorPolicy } from '../_lib/stageSponsored.js'
import { getStakingSafetySpec, dryRunStakingEligibilityCheck } from '../_lib/stakingSafety.js'
import {
  adminNoShowQueue,
  adminReviewNoShow,
  runAutoCancellationSweep,
  adminConfigureAttendancePolicy,
  applySponsorRefundOrStrike,
} from '../_lib/attendanceCancellation.js'
import { getShowroomReviewQueue, resolveShowroomReport } from '../_lib/showroomReports.js'
import { showroomAppealsQueue, resolveShowroomAppeal } from '../_lib/showroomAppeals.js'
import { mediaScreeningReviewQueue, decideMediaScreening, screenQueuedMedia } from '../_lib/showroomMediaScreening.js'
import { screeningOperationalStatus, retryHeldScreening } from '../_lib/showroomScreeningOps.js'
import { testVisionConnection } from '../_lib/showroomVisionHealth.js'
import { getShowroomDeploymentPreflight, testCloudinaryAdminConnection } from '../_lib/showroomPreflight.js'
import { adminScreeningStatus, saveAdminScreeningConfig, newGeneratedWorkerSecret } from '../_lib/showroomScreeningConfig.js'
import {
  generateAdminVapidConfig,
  getAdminVapidStatus,
  updateAdminVapidSubject,
} from '../_lib/pushNotifications.js'
import {
  getAdminEmailOverview,
  sendOnboardingEmail,
  sendPlatformUpdateBroadcast,
  sendTestEmail,
  verifySmtpConnection,
} from '../_lib/emailService.js'

const DASHBOARD_LIMIT = 50
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const APP_STATUSES = new Set(['pending', 'accepted', 'rejected', 'withdrawn'])
const WITHDRAWAL_STATUSES = new Set(['pending', 'success', 'failed'])

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  const admin = await requireAdmin(req, res)
  if (!admin) return

  if (req.method === 'GET') {
    try {
      const params = new URL(req.url, `http://${req.headers.host}`).searchParams
      if (params.get('action') === 'finance_liability_audit')
        return json(res,200,await financeLiabilityAudit({kind:params.get('kind')||'escrow',cursor:params.get('cursor')}))
      if (params.get('action') === 'ad_pilot_readiness')return json(res,200,await adminAdvertisingPilotReadiness())
      if (params.get('action') === 'ad_review_queue')return json(res,200,await adminAdvertisingQueue())
      if (params.get('action') === 'ad_settlement_overview')return json(res,200,await adminAdvertisingSettlementOverview())
      if (params.get('action') === 'ad_settlement_preview')return json(res,200,await adminAdvertisingSettlementPreview(params.get('campaign_id')))
      if (params.get('action') === 'ad_simulation_list')return json(res,200,await adminAdSimulationList(params.get('campaign_id')))
      if (params.get('action') === 'ad_simulation_detail')return json(res,200,await adminAdSimulationDetail(params.get('simulation_id')))
      if (params.get('action') === 'billing_admin') return json(res,200,await adminBillingStatus())
      if (params.get('action') === 'finance_summary') return json(res,200,await financeSummary())
      if (params.get('action') === 'finance_integrity') return json(res,200,await financeIntegritySnapshot())
      if (params.get('action') === 'finance_reconciliation') return json(res,200,await reconcileFullLedger())
      if (params.get('action') === 'finance_audit')
        return json(res,200,await financeAudit({stream:params.get('stream')||'live_support',cursor:params.get('cursor')}))
      if (params.get('action') === 'vibes_video_review') return json(res,200,await pendingVibesVideos())
      if (params.get('action') === 'user_search'){
        const search=String(params.get('q')||'').trim()
        if(search.length<2||search.length>80)return json(res,400,{error:'Search must contain 2–80 characters.'})
        const {rows}=await query(`SELECT u.id,u.full_name,u.username,u.email,u.role,u.is_admin,
          u.country,u.lga,u.created_at,
          (SELECT COUNT(*)::int FROM hats h WHERE h.user_id=u.id) AS hats_count,
          COALESCE((SELECT w.balance FROM wallets w WHERE w.user_id=u.id),0) AS wallet_balance
          FROM users u
          WHERE u.username ILIKE $1 OR u.full_name ILIKE $1 OR u.email ILIKE $1
          ORDER BY u.created_at DESC LIMIT 30`,['%'+search+'%'])
        return json(res,200,{users:rows})
      }
      if (params.get('action') === 'user_erasure_preview') return json(res,200,await getUserErasurePreview(admin.id,params.get('user_id')))
      if (params.get('action') === 'user_erasure_media') return json(res,200,await mediaErasureStatus())
      if (params.get('action') === 'orbit_config') return json(res,200,await orbitAdminStatus())
      if (params.get('action') === 'milestone_discovery_queue') return json(res,200,await adminDiscoveryQueue())
      if (params.get('action') === 'hat_data_reviews') return json(res,200,await newHatReviewQueue())
      if (params.get('action') === 'db_migrations') return json(res, 200, await adminMigrationStatus())
      if (params.get('action') === 'work_pass_signing') return json(res,200,await adminSigningStatus())
      if (params.get('action') === 'push_config') return json(res, 200, await getAdminVapidStatus())
      if (params.get('action') === 'email_config') return json(res, 200, await getAdminEmailOverview())
      if (params.get('action') === 'gallery_review') return json(res,200,await adminGalleryQueue())
      if (params.get('action') === 'showroom_reports') return json(res, 200, await getShowroomReviewQueue())
      if (params.get('action') === 'showroom_appeals') return json(res, 200, await showroomAppealsQueue())
      if (params.get('action') === 'showroom_media') return json(res, 200, await mediaScreeningReviewQueue())
      if (params.get('action') === 'showroom_screening_config') return json(res, 200, await adminScreeningStatus())
      if (params.get('action') === 'showroom_screening_ops') return json(res, 200, await screeningOperationalStatus())
      if (params.get('action') === 'showroom_preflight') return json(res, 200, await getShowroomDeploymentPreflight())
      if (params.get('action') === 'live_moderation_queue') return json(res, 200, await adminLiveModerationQueue())
      if (params.get('action') === 'live_ads_retention') return json(res, 200, await listAdminLiveAds())
      if (params.get('action') === 'staking_safety_spec') return json(res, 200, getStakingSafetySpec())
      if (params.get('action') === 'attendance_queue') return json(res, 200, await adminNoShowQueue())
      if (params.get('action') === 'disputes') return json(res, 200, await listDisputes(params.get('status') || 'open', params.get('before')))
      if (params.get('action') === 'dispute') return json(res, 200, await getDispute(params.get('escrow_id'), params.get('before'), params.get('events_before')))
      if (params.get('action') === 'live_disputes') {
        const { rows } = await query(
          `SELECT lr.id, lr.title, lr.game, lr.stake, lr.dispute_reason, lr.created_at,
                  h.username as host_username
           FROM live_rooms lr JOIN users h ON h.id = lr.host_id
           WHERE lr.status = 'disputed' ORDER BY lr.created_at ASC`,
        )
        return json(res, 200, { disputes: rows })
      }
      const dashboard = await getDashboard()
      return json(res, 200, { admin: { id: admin.id, username: admin.username }, ...dashboard })
    } catch (err) {
      if (!err.status) console.error('admin dashboard error:', err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Failed to load admin dashboard.' })
    }
  }

  if (req.method === 'POST') {
    let body
    try {
      body = await readBody(req)
    } catch (err) {
      return json(res, err.status || 400, { error: err.message || 'Invalid request body.' })
    }

    try {
      if(body?.action==='ad_review')return json(res,200,await adminAdvertisingReview(admin.id,body))
      if(body?.action==='ad_simulation_create')return json(res,200,await createAdminAdSimulation(admin.id,body.campaign_id,body.confirmation))
      if(body?.action==='ad_simulation_review')return json(res,200,await reviewAdminAdSimulation(admin.id,body.simulation_id,body.decision,body.note))
      const result = await handleAdminAction(admin, body)
      return json(res, 200, result)
    } catch (err) {
      if (!err.status) console.error('admin action error:', err)
      return json(res, err.status || 500, { error: err.message || 'Admin action failed.' })
    }
  }

  return methodNotAllowed(res, ['GET', 'POST'])
}

async function requireAdmin(req, res) {
  const session = getSessionUser(req)
  if (!session?.sub) {
    json(res, 401, { error: 'Unauthorized' })
    return null
  }

  const { rows } = await query(
    `SELECT id, username, email, is_admin FROM users WHERE id = $1`,
    [session.sub],
  )
  const admin = rows[0]
  if (!admin) {
    json(res, 401, { error: 'Unauthorized' })
    return null
  }
  if (!admin.is_admin) {
    json(res, 403, { error: 'Admin access required.' })
    return null
  }
  return admin
}

async function getDashboard() {
  const pushStatusPromise = getAdminVapidStatus()
  const mediaStatusPromise=resolveBroadcastAvailability()
  const [
    metrics,
    applicationStatuses,
    escrowStatuses,
    workStatuses,
    walletSummary,
    users,
    hats,
    applications,
    escrows,
    walletTransactions,
    auditLogs,
  ] = await Promise.all([
    query(`
      SELECT
        (SELECT COUNT(*)::int FROM users) as users,
        (SELECT COUNT(*)::int FROM users WHERE is_admin = true) as admins,
        (SELECT COUNT(*)::int FROM users WHERE role IN ('talent','dual')) as talent_users,
        (SELECT COUNT(*)::int FROM users WHERE role IN ('client','dual')) as client_users,
        (SELECT COUNT(*)::int FROM hats) as hats,
        (SELECT COUNT(*)::int FROM hats WHERE active = true) as active_hats,
        (SELECT COUNT(*)::int FROM hats WHERE role = 'talent') as talent_hats,
        (SELECT COUNT(*)::int FROM hats WHERE role = 'client') as client_hats,
        (SELECT COUNT(*)::int FROM applications) as applications,
        (SELECT COUNT(*)::int FROM escrows) as escrows,
        (SELECT COUNT(*)::int FROM escrows WHERE status = 'secured') as active_deals,
        (SELECT COALESCE(SUM(amount), 0)::int FROM escrows WHERE status = 'secured') as active_deal_value,
        (SELECT COUNT(*)::int FROM escrows WHERE status = 'released') as completed_deals,
        (SELECT COALESCE(SUM(amount), 0)::int FROM escrows WHERE status = 'released') as completed_deal_value,
        (SELECT COUNT(*)::int FROM wallet_transactions WHERE type = 'withdrawal' AND status = 'pending') as pending_withdrawals,
        (SELECT COALESCE(SUM(amount), 0)::int FROM wallet_transactions WHERE type = 'withdrawal' AND status = 'pending') as pending_withdrawal_value,
        (SELECT COUNT(*)::int FROM booking_disputes WHERE status = 'open') as open_disputes,
        (SELECT COALESCE(SUM(balance), 0)::int FROM wallets) as wallet_liability,
        (SELECT COALESCE(SUM(GREATEST(amount::bigint -
           COALESCE(start_released_amount,0)::bigint,0)),0)::text
           FROM escrows WHERE status='secured') AS escrow_liability
    `),
    query(`SELECT status, COUNT(*)::int as count FROM applications GROUP BY status ORDER BY status`),
    query(`
      SELECT status, COUNT(*)::int as count, COALESCE(SUM(amount), 0)::int as amount
      FROM escrows GROUP BY status ORDER BY status
    `),
    query(`
      SELECT ${DEAL_WORK_STATUS_SQL} as status, COUNT(*)::int as count, COALESCE(SUM(amount), 0)::int as amount
      FROM escrows
      GROUP BY 1
      ORDER BY 1
    `),
    query(`
      SELECT type, status, COUNT(*)::int as count, COALESCE(SUM(amount), 0)::int as amount
      FROM wallet_transactions GROUP BY type, status ORDER BY type, status
    `),
    query(
      `SELECT u.id, u.username, u.full_name, u.company_suffix, u.email, u.role, u.country, u.lga, u.is_admin, u.created_at,
              COALESCE(w.balance, 0)::int as wallet_balance,
              COUNT(h.id)::int as hats_count
       FROM users u
       LEFT JOIN wallets w ON w.user_id = u.id
       LEFT JOIN hats h ON h.user_id = u.id
       GROUP BY u.id, w.balance
       ORDER BY u.created_at DESC
       LIMIT $1`,
      [DASHBOARD_LIMIT],
    ),
    query(
      `SELECT h.id, h.hat_title, h.username, h.role, h.category, h.active, h.is_verified,
              h.likes, h.views, h.bookings, h.orbit_score, h.created_at,
              u.full_name as owner_full_name, u.role as owner_role, u.company_suffix as owner_company_suffix,
              COUNT(m.id)::int as media_count
       FROM hats h
       LEFT JOIN hat_media m ON m.hat_id = h.id
       LEFT JOIN users u ON u.id = h.user_id
       GROUP BY h.id, u.id
       ORDER BY h.created_at DESC
       LIMIT $1`,
      [DASHBOARD_LIMIT],
    ),
    query(
      `SELECT a.id, a.status, a.message, a.created_at, a.updated_at,
              h.id as hat_id, h.hat_title, h.username as hat_owner_username,
              applicant.username as applicant_username, applicant.full_name as applicant_full_name,
              applicant.role as applicant_role, applicant.company_suffix as applicant_company_suffix,
              owner.full_name as hat_owner_full_name, owner.role as hat_owner_role,
              owner.company_suffix as hat_owner_company_suffix
       FROM applications a
       JOIN hats h ON h.id = a.hat_id
       JOIN users applicant ON applicant.id = a.applicant_id
       LEFT JOIN users owner ON owner.id = h.user_id
       ORDER BY a.created_at DESC
       LIMIT $1`,
      [DASHBOARD_LIMIT],
    ),
    query(
      `SELECT e.id, e.hat_id, e.amount, e.status, e.work_status, e.start_released_amount,
              e.work_started_at, e.refunded_at, e.request_kind, e.currency, e.pay_unit, e.contacts_unlocked,
              e.payment_reference, e.checkout_locked_at, e.agreed_at, e.application_id,
              e.created_at, e.funded_at, e.released_at,
              h.hat_title, h.price_type, h.price_negotiable,
              a.status as application_status,
              (SELECT COUNT(*)::int FROM booking_messages bm
               WHERE bm.escrow_id = e.id AND bm.offer_status = 'pending') as pending_offers_count,
              client.username as client_username, client.full_name as client_full_name,
              client.role as client_role, client.company_suffix as client_company_suffix,
              talent.username as talent_username, talent.full_name as talent_full_name,
              talent.role as talent_role, talent.company_suffix as talent_company_suffix
       FROM escrows e
       LEFT JOIN hats h ON h.id = e.hat_id
       LEFT JOIN applications a ON a.id = e.application_id
       LEFT JOIN users client ON client.id = e.client_id
       LEFT JOIN users talent ON talent.id = e.talent_id
       ORDER BY e.created_at DESC
       LIMIT $1`,
      [DASHBOARD_LIMIT],
    ),
    query(
      `SELECT wt.id, wt.user_id, u.username, u.full_name as user_full_name, u.role as user_role,
              u.company_suffix as user_company_suffix, wt.type, wt.amount, wt.balance_after,
              wt.status, wt.reference, wt.escrow_id, wt.created_at
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       ORDER BY wt.created_at DESC
       LIMIT $1`,
      [DASHBOARD_LIMIT],
    ),
    query(
      `SELECT l.id, l.action, l.target_type, l.target_id, l.metadata, l.created_at,
              u.username as admin_username, u.full_name as admin_full_name, u.role as admin_role,
              u.company_suffix as admin_company_suffix
       FROM admin_audit_logs l
       LEFT JOIN users u ON u.id = l.admin_id
       ORDER BY l.created_at DESC
       LIMIT $1`,
      [DASHBOARD_LIMIT],
    ),
  ])

  const pushStatus = await pushStatusPromise
  const mediaStatus=await mediaStatusPromise
  let liveModerationCounts = { pending_live_reports: 0, pending_live_appeals: 0 }
  if (await moderationSchemaInstalled()) {
    const { rows: modCounts } = await query(`
      SELECT
        (SELECT COUNT(*)::int FROM live_reports WHERE status = 'pending') AS pending_live_reports,
        (SELECT COUNT(*)::int FROM live_moderation_appeals WHERE status = 'pending') AS pending_live_appeals
    `)
    liveModerationCounts = modCounts[0] || liveModerationCounts
  }

  return {
    metrics: { ...metrics.rows[0], ...liveModerationCounts },
    services: {
      database: Boolean(process.env.DATABASE_URL),
      paystack: Boolean(process.env.PAYSTACK_SECRET_KEY),
      cloudinary: Boolean(process.env.CLOUDINARY_URL || (process.env.CLOUDINARY_CLOUD_NAME && process.env.CLOUDINARY_API_KEY && process.env.CLOUDINARY_API_SECRET)),
      live_media: mediaStatus.ready,
      live_media_mode: mediaStatus.mode,
      live_media_reason: mediaStatus.reason || null,
      live_realtime: Boolean(process.env.LIVE_REALTIME_PUBLISH_URL && process.env.LIVE_REALTIME_SECRET),
      push: Boolean(pushStatus.configured),
    },
    statusCounts: {
      applications: applicationStatuses.rows,
      escrows: escrowStatuses.rows,
      work: workStatuses.rows,
      wallet: walletSummary.rows,
    },
    lists: {
      users: users.rows,
      hats: hats.rows,
      applications: applications.rows,
      escrows: escrows.rows,
      walletTransactions: walletTransactions.rows,
      auditLogs: auditLogs.rows,
    },
  }
}

async function handleAdminAction(admin, body) {
  if(body?.action==='finance_paystack_reference')return financePaystackReferenceReview(body.reference)
  if(body?.action==='milestone_discovery_decision')return adminDiscoveryDecision(admin.id,body)
  if(body?.action==='milestone_revoke_award')return revokeVerifiedAward(admin.id,body)
  if(body?.action==='reconcile_commissions')return reconcileCommissionLedger(admin.id)
  if(body?.action==='salary_tracking_price')return adminSalaryPrice(admin.id,body)
  if(body?.action==='billing_plan_price')return adminPlanPrice(admin.id,body)
  if(body?.action==='billing_review_business')return adminReviewBusiness(admin.id,body)
  if (body?.action === 'vibes_video_decision') return reviewVibesVideo(admin.id,body)
  if (body?.action === 'erase_subscriber') return eraseSubscriber(admin.id,body)
  if (body?.action === 'retry_user_media_erasure') return processErasureMediaQueue({limit:8})
  if (body?.action === 'configure_orbit') return saveOrbitWeights(admin.id,body.weights)
  if (body?.action === 'review_hat_data') return reviewHatData(admin.id,body)
  if (body?.action === 'review_gallery') return adminGalleryDecision(admin.id,body)

  const action = body?.action
  if (!action) throw httpError(400, 'Action is required.')
  if (['resolve_release', 'resolve_refund'].includes(action)) {
    return bookingLifecycle(admin.id, body.escrow_id, action, body, true)
  }

  if (action === 'apply_db_migration') return applyAdminMigration(admin.id, body)
  if (action === 'activate_work_pass_signing') return adminActivateSigning(admin.id)
  if (action === 'rotate_work_pass_signing') return adminActivateSigning(admin.id,{rotate:true,confirmation:body.confirmation})

  if (action === 'generate_vapid') {
    const result = await generateAdminVapidConfig(admin.id, body.subject)
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'generate_vapid', 'push_config', $2::jsonb)`,
      [admin.id, JSON.stringify({ subject: result.subject, public_key_prefix: result.publicKey.slice(0, 16) })],
    )
    return result
  }

  if (action === 'update_vapid_subject') {
    const result = await updateAdminVapidSubject(admin.id, body.subject)
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'update_vapid_subject', 'push_config', $2::jsonb)`,
      [admin.id, JSON.stringify({ subject: result.subject })],
    )
    return result
  }

  if (action === 'verify_smtp') {
    const result = await verifySmtpConnection()
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'verify_smtp', 'email_config', $2::jsonb)`,
      [admin.id, JSON.stringify({ ok: result.ok, host: result.status?.host || null })],
    ).catch(() => {})
    return result
  }

  if (action === 'send_test_email') {
    const destination = String(body?.to || admin.email || '').trim()
    const result = await sendTestEmail({ to: destination, requestedBy: admin.id })
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'send_test_email', 'email_config', $2::jsonb)`,
      [admin.id, JSON.stringify({ ok: result.ok })],
    ).catch(() => {})
    return result
  }

  if (action === 'send_onboarding_test_email') {
    const destination = String(body?.to || admin.email || '').trim()
    const result = await sendOnboardingEmail({
      to: destination,
      fullName: body?.fullName || admin.username || '',
      username: admin.username || '',
      role: body?.role || 'talent',
      isTest: true,
      requestedBy: admin.id,
    })
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'send_onboarding_test_email', 'email_config', $2::jsonb)`,
      [admin.id, JSON.stringify({ ok: result.ok, role: result.role })],
    ).catch(() => {})
    return result
  }

  if (action === 'send_email_update') {
    const result = await sendPlatformUpdateBroadcast({
      adminId: admin.id,
      subject: body?.subject,
      headline: body?.headline,
      body: body?.body,
      linkUrl: body?.linkUrl,
      audience: body?.audience,
    })
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'send_email_update', 'email_broadcast', $2::jsonb)`,
      [admin.id, JSON.stringify({
        audience: result.broadcast?.audience,
        recipients: result.recipientsCount,
        sent: result.sentCount,
        failed: result.failedCount,
      })],
    ).catch(() => {})
    return result
  }

  if (action === 'resolve_showroom_report') {
    const result = await resolveShowroomReport(admin.id, body.hatId, body.decision)
    if (body.decision === 'restrict') {
      const { rows } = await query('SELECT user_id, hat_title FROM hats WHERE id = $1', [body.hatId])
      if (rows[0]) await notifyHatModeration({
        userId: rows[0].user_id, hatId: body.hatId,
        hatTitle: rows[0].hat_title, active: false,
      })
    }
    return result
  }

  if (action === 'save_showroom_screening_config') return saveAdminScreeningConfig(admin.id, body.settings)
  if (action === 'generate_showroom_worker_secret') {
    const secret = newGeneratedWorkerSecret()
    const status = await saveAdminScreeningConfig(admin.id, { workerSecret: secret })
    return { ...status, workerSecretOnce: secret }
  }
  if (action === 'test_showroom_vision') return testVisionConnection()
  if (action === 'test_showroom_cloudinary') return testCloudinaryAdminConnection()
  if (action === 'run_showroom_screening') return screenQueuedMedia({source:'admin', triggeredBy:admin.id, maxItems:4})
  if (action === 'retry_showroom_media') return retryHeldScreening(admin.id, body.mediaId)
  if (action === 'resolve_showroom_media') return decideMediaScreening(admin.id, body.mediaId, body.decision)

  if (action === 'resolve_showroom_appeal') {
    const result = await resolveShowroomAppeal(admin.id, body.appealId, body.decision, body.note)
    if (body.decision === 'approve') await notifyHatModeration({
      userId: result.userId, hatId: result.hatId, hatTitle: result.hatTitle, active: true,
    })
    return result
  }

  if (action === 'resolve_live_report') {
    return resolveLiveReport(admin.id, body)
  }

  if (action === 'resolve_live_moderation_appeal') {
    return resolveModerationAppeal(admin.id, body)
  }

  if (action === 'resolve_live_dispute') {
    return resolveLiveDispute(admin.id, body)
  }

  if (action === 'stage_admin_oversight') {
    return adminStageOversight(admin.id, body)
  }

  if (action === 'stage_game_licensing') {
    return adminGameLicensingAction(admin.id, body)
  }

  if (action === 'admin_award_achievement') {
    return adminAwardAchievement(admin.id, body)
  }

  if (action === 'prune_hall_of_fame') {
    return pruneInactiveHallOfFame()
  }

  if (action === 'stage_sponsor_policy') {
    return adminConfigureSponsorPolicy(admin.id, body)
  }

  if (action === 'staking_safety_dry_run') {
    return dryRunStakingEligibilityCheck(body)
  }

  if (action === 'attendance_review_no_show') {
    return adminReviewNoShow(admin.id, body)
  }

  if (action === 'attendance_auto_cancel_sweep') {
    return runAutoCancellationSweep(body)
  }

  if (action === 'attendance_policy_config') {
    return adminConfigureAttendancePolicy(admin.id, body)
  }

  if (action === 'attendance_refund_or_strike') {
    return applySponsorRefundOrStrike(admin.id, body)
  }

  if (action === 'upsert_live_ad') {
    return upsertLiveAdUnit(admin.id, body)
  }

  if (action === 'toggle_live_ad_removal') {
    return toggleLiveAdRemoval(admin.id, body)
  }

  if (action === 'run_live_retention_cleanup') {
    const result = await runLiveRetentionCleanup()
    await query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'run_live_retention_cleanup', 'live_retention', $2::jsonb)`,
      [admin.id, JSON.stringify({ purged_count: result.purged_count })],
    )
    return result
  }

  if (action === 'set_hat_active') {
    const hatId = requireUuid(body.hatId, 'hatId')
    if (typeof body.active !== 'boolean') throw httpError(400, 'active must be true or false.')
    const active = body.active
    if (active) {
      const { rows: s } = await query("SELECT status FROM showroom_review_state WHERE hat_id = $1", [hatId])
      if (s[0]?.status === 'restricted') throw httpError(409, 'Resolve the Showroom restriction before reactivating this listing.')
    }
    const client = await getClient()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(
        `UPDATE hats SET active = $1 WHERE id = $2 RETURNING id, user_id, hat_title, active`,
        [active, hatId],
      )
      if (!rows[0]) throw httpError(404, 'Hat not found.')
      await logAdminAction(client, admin.id, action, 'hat', hatId, { active })
      const hat = rows[0]
      await client.query('COMMIT')
      await notifyHatModeration({ userId: hat.user_id, hatId: hat.id, hatTitle: hat.hat_title, active: hat.active })
      return { ok: true, hat }
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }

  if (action === 'set_application_status') {
    const applicationId = requireUuid(body.applicationId, 'applicationId')
    const status = String(body.status || '')
    if (!APP_STATUSES.has(status)) throw httpError(400, 'Invalid application status.')
    const client = await getClient()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(
        `UPDATE applications SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [status, applicationId],
      )
      if (!rows[0]) throw httpError(404, 'Application not found.')
      await logAdminAction(client, admin.id, action, 'application', applicationId, { status })
      const application = rows[0]
      await client.query('COMMIT')
      await notifyApplicationStatus({ applicationId: application.id, status, actor: 'admin' })
      return { ok: true, application }
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }

  if (action === 'cancel_unfunded_escrow') {
    const escrowId = requireUuid(body.escrowId, 'escrowId')
    const client = await getClient()
    let escrow
    try {
      await client.query('BEGIN')
      const { rows } = await client.query(
        `UPDATE escrows SET status = 'cancelled'
         WHERE id = $1 AND status = 'not_funded' AND checkout_locked_at IS NULL
         RETURNING *`,
        [escrowId],
      )
      if (!rows[0]) throw httpError(409, 'Only unfunded bookings without a started checkout can be cancelled here. Reconcile outstanding payments first.')
      await logAdminAction(client, admin.id, action, 'escrow', escrowId, {})
      escrow = rows[0]
      await client.query('COMMIT')
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
    await notifyEscrowCancelled(escrow.id)
    return { ok: true, escrow }
  }

  if (action === 'set_withdrawal_status') {
    const transactionId = requireUuid(body.transactionId, 'transactionId')
    const status = String(body.status || '')
    if (!WITHDRAWAL_STATUSES.has(status)) throw httpError(400, 'Invalid withdrawal status.')
    const client = await getClient()
    try {
      await client.query('BEGIN')
      const { rows: existingRows } = await client.query(
        `SELECT * FROM wallet_transactions WHERE id = $1 AND type = 'withdrawal' FOR UPDATE`,
        [transactionId],
      )
      const current = existingRows[0]
      if (!current) throw httpError(404, 'Withdrawal transaction not found.')
      if (current.status === 'failed' && status !== 'failed' && current.reference) {
        const { rows: refunded } = await client.query(
          `SELECT 1 FROM wallet_transactions WHERE reference = $1 AND type = 'refund'`,
          [`${current.reference}_refund`],
        )
        if (refunded.length) {
          throw httpError(409, 'This failed withdrawal has already been refunded to the wallet.')
        }
      }
      const { rows } = await client.query(
        `UPDATE wallet_transactions SET status = $1
         WHERE id = $2 AND type = 'withdrawal'
         RETURNING *`,
        [status, transactionId],
      )
      await logAdminAction(client, admin.id, action, 'wallet_transaction', transactionId, { previous_status: current.status, status })
      const transaction = rows[0]
      await client.query('COMMIT')
      await notifyWithdrawalStatusByTransaction({ transactionId: transaction.id, status })
      return { ok: true, transaction }
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    } finally {
      client.release()
    }
  }

  throw httpError(400, 'Unknown admin action.')
}

async function logAdminAction(client, adminId, action, targetType, targetId, metadata) {
  await client.query(
    `INSERT INTO admin_audit_logs (admin_id, action, target_type, target_id, metadata)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [adminId, action, targetType, targetId, JSON.stringify(metadata || {})],
  )
}

function requireUuid(value, name) {
  const clean = String(value || '').trim()
  if (!UUID_RE.test(clean)) throw httpError(400, `${name} must be a valid UUID.`)
  return clean
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status })
}
