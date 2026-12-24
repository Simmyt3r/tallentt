import { query } from '../_lib/db.js'
import { getSessionUser } from '../_lib/auth.js'
import { json, methodNotAllowed, readBody } from '../_lib/http.js'
import {
  listMonetizationConfig,
  listDiscoveryProducts,
  getPublicProductDetail,
  createProduct,
  addSeason,
  addEpisode,
  toggleProductPublish,
  respondToCollaboration,
  purchaseProductAccess,
  allocateSubscriptionPool,
  getPlaybackAccess,
  recordViewEvent,
  getCreatorDashboard,
  getViewerLibrary,
  submitCopyrightReport,
  submitCopyrightAppeal,
  getAdminMonetizationDashboard,
  adminUpdateCategoryConfig,
  adminReviewCopyrightReport,
  adminReviewCopyrightAppeal,
  adminRefundPurchase,
} from '../_lib/monetization.js'

async function requireAdmin(req, res) {
  const session = getSessionUser(req)
  if (!session?.sub) {
    json(res, 401, { error: 'Sign in required.' })
    return null
  }
  const { rows } = await query(`SELECT id, is_admin FROM users WHERE id = $1 LIMIT 1`, [session.sub])
  if (!rows[0]?.is_admin) {
    json(res, 403, { error: 'Administrator access required.' })
    return null
  }
  return rows[0]
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')

  if (req.method === 'GET') {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`)
      const action = url.searchParams.get('action') || 'config'
      const session = getSessionUser(req)

      if (action === 'config') {
        return json(res, 200, { categories: await listMonetizationConfig() })
      }
      if (action === 'discovery') {
        const products = await listDiscoveryProducts({
          surface: url.searchParams.get('surface') || 'showroom',
          viewerId: session?.sub || null,
          search: url.searchParams.get('search') || '',
          limit: url.searchParams.get('limit') || 8,
        })
        return json(res, 200, { products })
      }
      if (action === 'product') {
        return json(res, 200, await getPublicProductDetail(url.searchParams.get('id'), session?.sub || null))
      }
      if (action === 'playback') {
        if (!session?.sub) return json(res, 401, { error: 'Sign in to watch premium content.' })
        return json(
          res,
          200,
          await getPlaybackAccess(session.sub, url.searchParams.get('product_id'), url.searchParams.get('episode_id') || null),
        )
      }
      if (action === 'creator_dashboard') {
        if (!session?.sub) return json(res, 401, { error: 'Sign in to open Monetization.' })
        return json(res, 200, await getCreatorDashboard(session.sub))
      }
      if (action === 'library') {
        if (!session?.sub) return json(res, 401, { error: 'Sign in to view your purchased library.' })
        return json(res, 200, await getViewerLibrary(session.sub))
      }
      if (action === 'admin_dashboard') {
        const admin = await requireAdmin(req, res)
        if (!admin) return undefined
        return json(res, 200, await getAdminMonetizationDashboard())
      }
      return json(res, 400, { error: 'Unknown monetization action.' })
    } catch (error) {
      if (!error.status) console.error('Monetization GET error:', error)
      return json(res, error.status || 500, { error: error.status ? error.message : 'Monetization request failed.' })
    }
  }

  if (req.method === 'POST') {
    try {
      const body = await readBody(req)
      const action = String(body?.action || '').trim()
      const session = getSessionUser(req)

      // View events can record anonymized previews or authenticated watch progress.
      if (action === 'view_event') {
        return json(res, 200, await recordViewEvent(session?.sub || null, body))
      }

      if (action.startsWith('admin_')) {
        const admin = await requireAdmin(req, res)
        if (!admin) return undefined
        if (action === 'admin_update_config') return json(res, 200, await adminUpdateCategoryConfig(admin.id, body))
        if (action === 'admin_review_report') return json(res, 200, await adminReviewCopyrightReport(admin.id, body))
        if (action === 'admin_review_appeal') return json(res, 200, await adminReviewCopyrightAppeal(admin.id, body))
        if (action === 'admin_refund_purchase') return json(res, 200, await adminRefundPurchase(admin.id, body))
        if (action === 'admin_allocate_subscriptions') return json(res, 200, await allocateSubscriptionPool(admin.id, body.product_id || null))
        return json(res, 400, { error: 'Unknown admin monetization action.' })
      }

      if (!session?.sub) return json(res, 401, { error: 'Sign in required.' })

      if (action === 'create_product') return json(res, 201, await createProduct(session.sub, body))
      if (action === 'add_season') return json(res, 201, await addSeason(session.sub, body))
      if (action === 'add_episode') return json(res, 201, await addEpisode(session.sub, body))
      if (action === 'toggle_publish') return json(res, 200, await toggleProductPublish(session.sub, body.product_id, body.publish !== false))
      if (action === 'collab_respond') return json(res, 200, await respondToCollaboration(session.sub, body))
      if (action === 'purchase') return json(res, 201, await purchaseProductAccess(session.sub, body))
      if (action === 'copyright_report') return json(res, 201, await submitCopyrightReport(session.sub, body))
      if (action === 'copyright_appeal') return json(res, 201, await submitCopyrightAppeal(session.sub, body))

      return json(res, 400, { error: 'Unknown monetization action.' })
    } catch (error) {
      if (!error.status) console.error('Monetization POST error:', error)
      return json(res, error.status || 500, { error: error.status ? error.message : 'Monetization request failed.' })
    }
  }

  return methodNotAllowed(res, ['GET', 'POST'])
}
