import { getSessionUser } from './auth.js'
import { json, methodNotAllowed, readBody } from './http.js'
import {
  addBusinessTeamMember,
  createBusinessAccount,
  createBusinessCampaign,
  createBusinessMessage,
  getBusinessDashboard,
  getPublicBusinessProfile,
  listAuthorizedTalentDiscovery,
  listSponsoredPlacements,
  listUserBusinesses,
  recordBusinessTransactionIntent,
  recordSponsoredPlacementEvent,
  removeBusinessTeamMember,
  switchBusinessContext,
  updateBusinessCampaignStatus,
  updateBusinessProfile,
  updateBusinessTeamMemberRole,
} from './businessAccounts.js'

export async function handleBusinessRequest(req, res, parsedBody = undefined) {
  const url = new URL(req.url || '/api/ecosystem?domain=business', `http://${req.headers.host || 'localhost'}`)
  const session = getSessionUser(req)

  if (req.method === 'GET') {
    const action = String(req.query?.action || url.searchParams.get('action') || 'mine')
    try {
      if (action === 'sponsored_placements') {
        const surface = req.query?.surface || url.searchParams.get('surface') || 'home'
        const limit = Number(req.query?.limit || url.searchParams.get('limit') || 4)
        const placements = await listSponsoredPlacements(surface, limit)
        return json(res, 200, { placements })
      }
      if (action === 'public_profile') {
        const idOrSlug = req.query?.id || req.query?.slug || url.searchParams.get('id') || url.searchParams.get('slug')
        const data = await getPublicBusinessProfile(idOrSlug)
        return json(res, 200, data)
      }
      if (!session?.sub) return json(res, 401, { error: 'Sign in to access your business workspaces.' })

      if (action === 'mine') {
        const businesses = await listUserBusinesses(session.sub)
        return json(res, 200, { businesses })
      }
      if (action === 'dashboard') {
        const businessId = req.query?.business_id || url.searchParams.get('business_id')
        const data = await getBusinessDashboard(businessId, session.sub)
        return json(res, 200, data)
      }
      if (action === 'talent_discovery') {
        const businessId = req.query?.business_id || url.searchParams.get('business_id')
        const q = req.query?.q || url.searchParams.get('q') || ''
        const limit = Number(req.query?.limit || url.searchParams.get('limit') || 18)
        const talents = await listAuthorizedTalentDiscovery(businessId, session.sub, { q, limit })
        return json(res, 200, { talents })
      }
      return json(res, 400, { error: 'Unknown business action.' })
    } catch (err) {
      if (!err.status) console.error('business GET error:', err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Unable to load business workspace.' })
    }
  }

  if (req.method === 'POST') {
    let body = parsedBody
    if (body === undefined) {
      try {
        body = await readBody(req)
      } catch {
        return json(res, 400, { error: 'Invalid request body.' })
      }
    }
    const action = body?.action || ''

    try {
      if (action === 'sponsored_event') {
        const result = await recordSponsoredPlacementEvent(body.campaign_id, body.event_type)
        return json(res, 200, result)
      }
      if (!session?.sub) return json(res, 401, { error: 'Sign in to manage business accounts.' })

      if (action === 'create') {
        const business = await createBusinessAccount(session.sub, body)
        return json(res, 201, { business })
      }
      if (action === 'switch_context') {
        const data = await switchBusinessContext(body.business_account_id, session.sub)
        return json(res, 200, data)
      }
      if (action === 'update_profile') {
        const business = await updateBusinessProfile(body.business_account_id, session.sub, body)
        return json(res, 200, { business })
      }
      if (action === 'create_campaign') {
        const campaign = await createBusinessCampaign(body.business_account_id, session.sub, body)
        return json(res, 201, { campaign })
      }
      if (action === 'campaign_status') {
        const campaign = await updateBusinessCampaignStatus(
          body.business_account_id,
          session.sub,
          body.campaign_id,
          body.status_action,
        )
        return json(res, 200, { campaign })
      }
      if (action === 'add_member') {
        const member = await addBusinessTeamMember(body.business_account_id, session.sub, body)
        return json(res, 201, { member })
      }
      if (action === 'update_member_role') {
        const member = await updateBusinessTeamMemberRole(
          body.business_account_id,
          session.sub,
          body.user_id,
          body.role,
        )
        return json(res, 200, { member })
      }
      if (action === 'remove_member') {
        const result = await removeBusinessTeamMember(body.business_account_id, session.sub, body.user_id)
        return json(res, 200, result)
      }
      if (action === 'create_message') {
        const message = await createBusinessMessage(body.business_account_id, session.sub, body)
        return json(res, 201, { message })
      }
      if (action === 'create_transaction') {
        const transaction = await recordBusinessTransactionIntent(body.business_account_id, session.sub, body)
        return json(res, 201, { transaction })
      }
      return json(res, 400, { error: 'Unknown business action.' })
    } catch (err) {
      if (!err.status) console.error('business POST error:', err)
      return json(res, err.status || 500, { error: err.status ? err.message : 'Unable to complete business action.' })
    }
  }

  return methodNotAllowed(res, ['GET', 'POST'])
}
