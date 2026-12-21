/**
 * Configurable Home discovery ranking parameters.
 * Per Section 23 of the ChombuTar v1.0 specification, exact production weights
 * and freshness duration remain configurable without changing feed queries.
 */
export const HOME_RANKING_CONFIG = Object.freeze({
  freshnessHours: 48,
  freshnessBoost: 1000,
  weights: Object.freeze({
    orbit: 0.45,
    paidVisibility: 0.30,
    nicheLocation: 0.25,
  }),
  orbitCap: 200,
  paidVisibilityBonus: 100,
  locationScores: Object.freeze({
    exactLga: 100,
    sameCountry: 45,
    nicheMatch: 35,
  }),
})

export function computeHomeRankScore(
  item,
  viewer = {},
  config = HOME_RANKING_CONFIG,
  nowMs = Date.now(),
) {
  const createdMs = Date.parse(item?.created_at || '') || 0
  const ageHours = createdMs > 0 ? Math.max(0, (nowMs - createdMs) / 3600000) : Infinity
  const isFresh = ageHours <= config.freshnessHours

  const orbitNorm = Math.min(config.orbitCap, Math.max(0, Number(item?.orbit_score || 0))) / config.orbitCap
  const paidNorm = item?.paid_visibility ? 1 : 0

  let locRaw = 0
  const viewerLga = String(viewer?.lga || '').trim().toLowerCase()
  const viewerCountry = String(viewer?.country || '').trim().toLowerCase()
  const itemLga = String(item?.lga || '').trim().toLowerCase()
  const itemCountry = String(item?.country || '').trim().toLowerCase()
  if (viewerLga && itemLga && viewerLga === itemLga) locRaw += config.locationScores.exactLga
  else if (viewerCountry && itemCountry && viewerCountry === itemCountry) locRaw += config.locationScores.sameCountry

  if (viewer?.niche && item?.category && String(item.category).toLowerCase().includes(String(viewer.niche).toLowerCase())) {
    locRaw += config.locationScores.nicheMatch
  }
  const locNorm = Math.min(1, locRaw / config.locationScores.exactLga)

  const blended =
    100 *
    (config.weights.orbit * orbitNorm +
      config.weights.paidVisibility * paidNorm +
      config.weights.nicheLocation * locNorm)

  // Fresh posts appear near the top with slight decay across the freshness window;
  // once past the window, dynamic ranking is driven by the blended 3-factor score.
  const freshnessTerm = isFresh
    ? config.freshnessBoost * (1 - (ageHours / Math.max(1, config.freshnessHours)) * 0.2)
    : 0

  return {
    isFresh,
    score: Number((freshnessTerm + blended).toFixed(4)),
    breakdown: {
      orbit: Number((config.weights.orbit * orbitNorm * 100).toFixed(2)),
      paidVisibility: Number((config.weights.paidVisibility * paidNorm * 100).toFixed(2)),
      nicheLocation: Number((config.weights.nicheLocation * locNorm * 100).toFixed(2)),
      freshness: Number(freshnessTerm.toFixed(2)),
    },
  }
}
