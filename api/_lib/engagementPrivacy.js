import { getEngagementSpec } from '../../shared/engagementTypes.js'

// Public listings and card responses may show Orbit and normal social actions,
// but not raw views, Discovery counts, Explorer scores or internal rank scores.
// A signed-in Hat owner may access only their own raw view total and private
// Engagement Type fields via Hat APIs.
export function redactHatEngagement(hat,{own=false}={}){
  if(!hat)return hat
  const {views,view_count,discovery_count,discover_count,discoverer_count,discoveries,
    discoverers,found_by,explorer_score,rank_score,...safe}=hat
  if (!own && safe.engagement_fields && typeof safe.engagement_fields === 'object') {
    const spec = getEngagementSpec(safe.engagement_status, safe.engagement_type)
    const publicFields = {}
    for (const item of spec.fields) {
      if (item.visibility === 'public' && safe.engagement_fields[item.key]) {
        publicFields[item.key] = safe.engagement_fields[item.key]
      }
    }
    safe.engagement_fields = publicFields
  }
  return own&&views!==undefined?{...safe,views}:safe
}
export function publicOrbitSummary(orbit){
  if(!orbit)return orbit
  return {score:orbit.score,max:orbit.max??null,
    byRole:publicRoleOrbit(orbit.byRole),
    disclaimer:orbit.disclaimer}
}
export function publicRoleOrbit(roles){
  return Object.fromEntries(Object.entries(roles||{}).map(([role,detail])=>[role,{score:detail.score,max:detail.max??null}]))
}
