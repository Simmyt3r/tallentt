// Single consolidated serverless handler for ChombuTar Ecosystem (Stages 1–5).
// Keeps Vercel serverless function count lean while reusing existing DB, auth & notifications.
import { getSessionUser } from '../_lib/auth.js'
import { json, methodNotAllowed, readBody } from '../_lib/http.js'
import {
  adminAssignOrganiserPermission,
  adminUpdateOrganiser,
  adminVerifyUserRole,
  createOpportunity,
  createOrganiserAccount,
  editOpportunity,
  getOpportunityDetail,
  getVerifiedRoles,
  listOpportunities,
  listOrganiserAccounts,
  manageParticipant,
  recordParticipationAction,
  reportOpportunity,
  updateOpportunityStatus,
} from '../_lib/ecosystemEoms.js'
import { query } from '../_lib/db.js'
import {
  addExternalCalendarEvent,
  createOdpInitiative,
  createPaidMatchingRequest,
  createProgramme,
  listGlobalCalendarEvents,
  listOdpInitiatives,
  listPaidMatchingRequests,
  listProgrammes,
  updateProgrammeWithHistory,
} from '../_lib/ecosystemProgrammes.js'
import {
  adminResolveRatingAppeal,
  getUserRatingSummary,
  submitEngagementRating,
  submitRatingAppeal,
} from '../_lib/ecosystemRatings.js'
import {
  dispatchDeadlineReminders,
  getContextualRecommendations,
  getMatchingPreferences,
  getMyMatches,
  getNotificationSettings,
  recordMatchFeedback,
  runMatchingForUser,
  saveMatchingPreferences,
  saveNotificationSettings,
} from '../_lib/ecosystemOdms.js'
import {
  adminIssueHallOfFameAward,
  createGovernanceCase,
  decideGovernanceAppeal,
  getDataIntelligenceDashboards,
  listConfigVersions,
  listGovernanceOverview,
  listHallOfFameByCategories,
  saveConfigVersion,
  secondOfficerReviewCase,
  submitGovernanceAppeal,
} from '../_lib/ecosystemGovernance.js'

export default async function handler(req, res) {
  const session = getSessionUser(req)
  const userId = session?.sub || null

  if (req.method === 'GET') {
    try {
      const action = String(req.query?.action || '').trim()

      // Public / Guest-readable discovery endpoints (Part V §17.2)
      if (action === 'opportunities') {
        return json(res, 200, await listOpportunities(userId, req.query))
      }
      if (action === 'opportunity_detail') {
        return json(res, 200, await getOpportunityDetail(userId, req.query.id))
      }
      if (action === 'programmes') {
        return json(res, 200, await listProgrammes(req.query))
      }
      if (action === 'calendar') {
        return json(res, 200, await listGlobalCalendarEvents(req.query))
      }
      if (action === 'hall_of_fame') {
        return json(res, 200, await listHallOfFameByCategories(req.query.category || null))
      }
      if (action === 'ratings_summary') {
        const subjectId = req.query.user_id || userId
        if (!subjectId) return json(res, 400, { error: 'user_id is required.' })
        return json(res, 200, await getUserRatingSummary(subjectId, userId))
      }

      // Authenticated endpoints below
      if (!userId) return json(res, 401, { error: 'Sign in required.' })

      if (action === 'my_roles') {
        return json(res, 200, { roles: await getVerifiedRoles({ query }, userId) })
      }
      if (action === 'my_organisers') {
        return json(res, 200, await listOrganiserAccounts(userId, { mine: true }))
      }
      if (action === 'admin_organisers') {
        return json(res, 200, await listOrganiserAccounts(userId, { mine: false }))
      }
      if (action === 'my_matches') {
        return json(res, 200, await getMyMatches(userId, req.query))
      }
      if (action === 'contextual_matches') {
        return json(res, 200, await getContextualRecommendations(userId, req.query.surface || 'showroom'))
      }
      if (action === 'matching_preferences') {
        return json(res, 200, await getMatchingPreferences(userId))
      }
      if (action === 'notification_settings') {
        return json(res, 200, await getNotificationSettings(userId))
      }
      if (action === 'paid_matching_requests') {
        return json(res, 200, await listPaidMatchingRequests(userId))
      }
      if (action === 'odp_initiatives') {
        return json(res, 200, await listOdpInitiatives(userId))
      }
      if (action === 'governance_overview') {
        return json(res, 200, await listGovernanceOverview(userId))
      }
      if (action === 'config_versions') {
        return json(res, 200, await listConfigVersions(userId))
      }
      if (action === 'intelligence') {
        return json(res, 200, await getDataIntelligenceDashboards(userId, { scope: req.query.scope || 'personal' }))
      }

      return json(res, 400, { error: 'Unknown ecosystem GET action.' })
    } catch (err) {
      return json(res, err.status || 500, { error: err.message || 'Server error.' })
    }
  }

  if (req.method === 'POST') {
    try {
      if (!userId) return json(res, 401, { error: 'Sign in required.' })
      const body = await readBody(req)
      const action = String(body?.action || '').trim()

      // Stage 1: EOMS & Roles & External Organisers
      if (action === 'opportunity_create') {
        const resData = await createOpportunity(userId, body)
        if (resData.opportunity?.status === 'published') {
          await runMatchingForUser(userId).catch(() => {})
        }
        return json(res, 201, resData)
      }
      if (action === 'opportunity_status') return json(res, 200, await updateOpportunityStatus(userId, body))
      if (action === 'opportunity_edit') return json(res, 200, await editOpportunity(userId, body))
      if (['save', 'express_interest', 'apply', 'withdraw', 'accept_invitation', 'decline_invitation'].includes(action)) {
        return json(res, 200, await recordParticipationAction(userId, body))
      }
      if (action === 'participant_manage') return json(res, 200, await manageParticipant(userId, body))
      if (action === 'opportunity_report') return json(res, 201, await reportOpportunity(userId, body))
      if (action === 'organiser_create') return json(res, 201, await createOrganiserAccount(userId, body))
      if (action === 'admin_organiser_update') return json(res, 200, await adminUpdateOrganiser(userId, body))
      if (action === 'admin_organiser_permission') return json(res, 200, await adminAssignOrganiserPermission(userId, body))
      if (action === 'admin_verify_role') return json(res, 200, await adminVerifyUserRole(userId, body))

      // Stage 2: Programmes, Global Calendar, ODP & Paid Matching
      if (action === 'programme_create') return json(res, 201, await createProgramme(userId, body))
      if (action === 'programme_update') return json(res, 200, await updateProgrammeWithHistory(userId, body))
      if (action === 'calendar_add_external') return json(res, 201, await addExternalCalendarEvent(userId, body))
      if (action === 'odp_create') return json(res, 201, await createOdpInitiative(userId, body))
      if (action === 'paid_matching_request') return json(res, 201, await createPaidMatchingRequest(userId, body))

      // Stage 3: 11-Type Ratings & Rating Appeals
      if (action === 'rating_submit') return json(res, 201, await submitEngagementRating(userId, body))
      if (action === 'rating_appeal_submit') return json(res, 201, await submitRatingAppeal(userId, body))
      if (action === 'admin_rating_appeal_resolve') return json(res, 200, await adminResolveRatingAppeal(userId, body))

      // Stage 4: ODMS Preferences, Refresh, Feedback & Notifications
      if (action === 'matching_refresh') return json(res, 200, await runMatchingForUser(userId))
      if (action === 'matching_preferences_save') return json(res, 200, await saveMatchingPreferences(userId, body))
      if (action === 'match_feedback') return json(res, 200, await recordMatchFeedback(userId, body))
      if (action === 'notification_settings_save') return json(res, 200, await saveNotificationSettings(userId, body))
      if (action === 'dispatch_deadline_reminders') return json(res, 200, await dispatchDeadlineReminders())

      // Stage 5: Hall of Fame Awards, Governance, Appeals & Config Versions
      if (action === 'admin_hof_award') return json(res, 201, await adminIssueHallOfFameAward(userId, body))
      if (action === 'governance_case_create') return json(res, 201, await createGovernanceCase(userId, body))
      if (action === 'governance_case_second_review') return json(res, 200, await secondOfficerReviewCase(userId, body))
      if (action === 'governance_appeal_submit') return json(res, 201, await submitGovernanceAppeal(userId, body))
      if (action === 'governance_appeal_decide') return json(res, 200, await decideGovernanceAppeal(userId, body))
      if (action === 'config_version_save') return json(res, 201, await saveConfigVersion(userId, body))

      return json(res, 400, { error: 'Unknown ecosystem POST action.' })
    } catch (err) {
      return json(res, err.status || 500, { error: err.message || 'Server error.' })
    }
  }

  return methodNotAllowed(res, ['GET', 'POST'])
}
