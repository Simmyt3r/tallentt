// Task 15: Sponsored Challenges (20% platform, 24% onlookers, 56% participant pool),
// explicit participant disclosure acceptance for multi-participant starts, and
// configurable onlooker & walkover allocation blocked pending owner approval.
import { createHash } from 'node:crypto'
import { query, getClient } from './db.js'
import { creditWallet, debitWallet } from './wallet.js'
import { computePhysicalStageLeaderboard, physicalStageInstalled } from './physicalStage.js'

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i
const bad = (status, message) => Object.assign(new Error(message), { status })

const VALID_ONLOOKER_RULES = new Set([
  'unresolved_pending_owner',
  'equal_verified_viewers',
  'weighted_engagement',
  'platform_reserve',
])
const VALID_WALKOVER_RULES = new Set([
  'unresolved_pending_owner',
  'award_advancing_participant',
  'refund_sponsor_participant_pool',
  'platform_hold',
])

export async function sponsoredSchemaInstalled(db = { query }) {
  const { rows } = await db.query(`SELECT
    to_regclass('stage_sponsor_policy_config') IS NOT NULL AS cfg,
    to_regclass('stage_sponsored_challenges') IS NOT NULL AS chall,
    to_regclass('stage_sponsored_acceptances') IS NOT NULL AS acc,
    to_regclass('stage_sponsored_ledger') IS NOT NULL AS led`)
  const r = rows[0] || {}
  return Boolean(r.cfg && r.chall && r.acc && r.led)
}

async function assertSponsoredInstalled(db = { query }) {
  if (!(await sponsoredSchemaInstalled(db))) {
    throw bad(503, 'Apply the Sponsored Challenges migration in Admin first.')
  }
}

export function computeSponsoredSplit(totalPoolNaira) {
  const total = Number(totalPoolNaira)
  if (!Number.isInteger(total) || total < 500 || total > 50_000_000) {
    throw bad(400, 'Sponsor pool must be a whole-naira amount between ₦500 and ₦50,000,000.')
  }
  const platformShare = Math.round(total * 0.2)
  const onlookerPool = Math.round(total * 0.24)
  const participantPool = total - platformShare - onlookerPool
  if (platformShare <= 0 || onlookerPool <= 0 || participantPool <= 0) {
    throw bad(400, 'Invalid sponsor split distribution.')
  }
  return {
    total_pool_naira: total,
    platform_share_naira: platformShare,
    onlooker_pool_naira: onlookerPool,
    participant_pool_naira: participantPool,
    percentages: { platform: 20, onlookers: 24, participants: 56 },
  }
}

function normalizeSplitPlan(challengeMode, rawPlan) {
  if (challengeMode === 'one_v_one') {
    return [{ rank: 1, share_bps: 10000, label: 'Winner takes full 56% participant pool' }]
  }
  const plan =
    Array.isArray(rawPlan) && rawPlan.length >= 2
      ? rawPlan
      : [
          { rank: 1, share_bps: 7000, label: '1st place' },
          { rank: 2, share_bps: 3000, label: '2nd place' },
        ]
  let totalBps = 0
  const normalized = plan.map((entry, idx) => {
    const rank = Number(entry?.rank ?? idx + 1)
    const bps = Number(entry?.share_bps)
    if (!Number.isInteger(rank) || rank < 1 || !Number.isInteger(bps) || bps <= 0) {
      throw bad(400, 'Every multi-participant prize tier requires a positive integer rank and share_bps.')
    }
    totalBps += bps
    return {
      rank,
      share_bps: bps,
      label: String(entry?.label || `Rank #${rank}`).trim().slice(0, 60),
    }
  })
  if (totalBps !== 10000) {
    throw bad(400, 'Multi-participant split percentages (share_bps) must sum to 10000 (100% of the participant pool).')
  }
  return normalized.sort((a, b) => a.rank - b.rank)
}

function hashDisclosure(disclosure) {
  return createHash('sha256').update(JSON.stringify(disclosure)).digest('hex')
}

export async function getSponsoredPolicyConfig(db = { query }) {
  if (!(await sponsoredSchemaInstalled(db))) {
    return {
      installed: false,
      onlooker_allocation_rule: 'unresolved_pending_owner',
      onlooker_approval_status: 'pending_owner_approval',
      walkover_allocation_rule: 'unresolved_pending_owner',
      walkover_approval_status: 'pending_owner_approval',
    }
  }
  const { rows } = await db.query('SELECT * FROM stage_sponsor_policy_config WHERE id = 1')
  return { installed: true, ...(rows[0] || {}) }
}

export async function getSponsoredChallengeDetail(viewerId, { competitionId = null, gameMatchId = null, sponsoredId = null } = {}) {
  await assertSponsoredInstalled()
  const where = sponsoredId
    ? 's.id = $1'
    : competitionId
      ? 's.competition_id = $1'
      : 's.game_match_id = $1'
  const param = sponsoredId || competitionId || gameMatchId
  if (!UUID.test(String(param || ''))) throw bad(400, 'Invalid sponsored challenge lookup ID.')

  const { rows } = await query(
    `SELECT s.*, u.username AS sponsor_username
     FROM stage_sponsored_challenges s
     JOIN users u ON u.id = s.sponsor_id
     WHERE ${where}`,
    [param],
  )
  const challenge = rows[0]
  const policy = await getSponsoredPolicyConfig()
  if (!challenge) return { challenge: null, acceptances: [], ledger: [], policy }

  const [{ rows: acceptances }, { rows: ledger }] = await Promise.all([
    query(
      `SELECT a.participant_id, a.accepted_disclosure_hash, a.accepted_at, u.username
       FROM stage_sponsored_acceptances a
       JOIN users u ON u.id = a.participant_id
       WHERE a.sponsored_id = $1
       ORDER BY a.accepted_at ASC`,
      [challenge.id],
    ),
    query(
      `SELECT l.*, u.username AS recipient_username
       FROM stage_sponsored_ledger l
       LEFT JOIN users u ON u.id = l.recipient_id
       WHERE l.sponsored_id = $1
       ORDER BY l.created_at ASC`,
      [challenge.id],
    ),
  ])

  return {
    challenge,
    acceptances,
    viewer_accepted: acceptances.some(
      (a) => a.participant_id === viewerId && a.accepted_disclosure_hash === challenge.disclosure_hash,
    ),
    ledger,
    policy,
  }
}

export async function createSponsoredChallenge(sponsorId, body) {
  await assertSponsoredInstalled()
  const competitionId = body?.competition_id ? String(body.competition_id).trim() : null
  const gameMatchId = body?.game_match_id ? String(body.game_match_id).trim() : null
  if ((!competitionId && !gameMatchId) || (competitionId && gameMatchId)) {
    throw bad(400, 'Provide either competition_id or game_match_id.')
  }
  if (competitionId && !UUID.test(competitionId)) throw bad(400, 'Invalid competition_id.')
  if (gameMatchId && !UUID.test(gameMatchId)) throw bad(400, 'Invalid game_match_id.')

  const challengeMode = String(body?.challenge_mode || '').trim()
  if (!['one_v_one', 'multi_participant'].includes(challengeMode)) {
    throw bad(400, 'challenge_mode must be one_v_one or multi_participant.')
  }

  const split = computeSponsoredSplit(body?.total_pool_naira)
  const splitPlan = normalizeSplitPlan(challengeMode, body?.participant_split_plan)
  const policy = await getSponsoredPolicyConfig()

  const disclosure = {
    challenge_mode: challengeMode,
    total_pool_naira: split.total_pool_naira,
    platform_share_naira: split.platform_share_naira,
    platform_pct: 20,
    onlooker_pool_naira: split.onlooker_pool_naira,
    onlooker_pct: 24,
    participant_pool_naira: split.participant_pool_naira,
    participant_pct: 56,
    participant_split_plan: splitPlan,
    unresolved_policies: {
      onlooker_approval_status: policy.onlooker_approval_status,
      walkover_approval_status: policy.walkover_approval_status,
    },
  }
  const disclosureHash = hashDisclosure(disclosure)

  const client = await getClient()
  try {
    await client.query('BEGIN')
    if (competitionId) {
      const { rows: comps } = await client.query(
        'SELECT id, status FROM stage_competitions WHERE id = $1 FOR UPDATE',
        [competitionId],
      )
      if (!comps[0]) throw bad(404, 'Stage competition not found.')
      if (comps[0].status !== 'registration') {
        throw bad(409, 'Sponsorship must be funded and disclosed before the competition starts.')
      }
    } else {
      const { rows: matches } = await client.query(
        'SELECT id, status, move_count FROM stage_game_matches WHERE id = $1 FOR UPDATE',
        [gameMatchId],
      )
      if (!matches[0]) throw bad(404, 'Game match not found.')
      if (!['waiting', 'active'].includes(matches[0].status) || Number(matches[0].move_count) > 0) {
        throw bad(409, 'Game match sponsorship must be set before the first move is played.')
      }
    }

    const { rows: inserted } = await client.query(
      `INSERT INTO stage_sponsored_challenges
         (competition_id, game_match_id, sponsor_id, challenge_mode,
          total_pool_naira, platform_share_naira, onlooker_pool_naira, participant_pool_naira,
          split_disclosure, disclosure_hash, participant_split_plan, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11::jsonb, 'disclosed')
       RETURNING *`,
      [
        competitionId,
        gameMatchId,
        sponsorId,
        challengeMode,
        split.total_pool_naira,
        split.platform_share_naira,
        split.onlooker_pool_naira,
        split.participant_pool_naira,
        JSON.stringify(disclosure),
        disclosureHash,
        JSON.stringify(splitPlan),
      ],
    )
    const chall = inserted[0]

    await debitWallet(client, {
      userId: sponsorId,
      amount: split.total_pool_naira,
      type: 'sponsor_fund',
      reference: `sponsor_fund_${chall.id}`,
    })

    await client.query('COMMIT')
    return { ok: true, challenge: chall, policy }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    if (err.code === '23505') throw bad(409, 'This Stage challenge already has a sponsor pool.')
    throw err
  } finally {
    client.release()
  }
}

export async function acceptSponsoredSplit(participantId, body) {
  await assertSponsoredInstalled()
  const sponsoredId = String(body?.sponsored_id || '').trim()
  if (!UUID.test(sponsoredId)) throw bad(400, 'Invalid sponsored challenge ID.')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query(
      'SELECT * FROM stage_sponsored_challenges WHERE id = $1 FOR UPDATE',
      [sponsoredId],
    )
    const chall = rows[0]
    if (!chall) throw bad(404, 'Sponsored challenge not found.')
    if (!['disclosed', 'active'].includes(chall.status)) {
      throw bad(409, 'This sponsored challenge is already closed.')
    }

    let isParticipant = false
    if (chall.competition_id) {
      const { rows: ent } = await client.query(
        'SELECT 1 FROM stage_competition_entrants WHERE competition_id = $1 AND talent_id = $2',
        [chall.competition_id, participantId],
      )
      isParticipant = ent.length > 0
    } else if (chall.game_match_id) {
      const { rows: gm } = await client.query(
        'SELECT 1 FROM stage_game_matches WHERE id = $1 AND (white_player_id = $2 OR black_player_id = $2)',
        [chall.game_match_id, participantId],
      )
      isParticipant = gm.length > 0
    }
    if (!isParticipant) {
      throw bad(403, 'Only entered participants of this challenge can accept the disclosed split.')
    }

    await client.query(
      `INSERT INTO stage_sponsored_acceptances (sponsored_id, participant_id, accepted_disclosure_hash)
       VALUES ($1, $2, $3)
       ON CONFLICT (sponsored_id, participant_id) DO UPDATE
         SET accepted_disclosure_hash = EXCLUDED.accepted_disclosure_hash, accepted_at = NOW()`,
      [sponsoredId, participantId, chall.disclosure_hash],
    )
    await client.query('COMMIT')
    return { ok: true, disclosure_hash: chall.disclosure_hash }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function assertSponsoredChallengeReadyToStart(db, { competitionId = null, gameMatchId = null } = {}) {
  if (!(await sponsoredSchemaInstalled(db))) return
  const where = competitionId ? 'competition_id = $1' : 'game_match_id = $1'
  const param = competitionId || gameMatchId
  if (!param) return

  const { rows } = await db.query(`SELECT * FROM stage_sponsored_challenges WHERE ${where} FOR UPDATE`, [param])
  const chall = rows[0]
  if (!chall || chall.status === 'active') return

  if (chall.challenge_mode === 'multi_participant') {
    const participantIds = []
    if (competitionId) {
      const { rows: ent } = await db.query(
        'SELECT talent_id FROM stage_competition_entrants WHERE competition_id = $1',
        [competitionId],
      )
      participantIds.push(...ent.map((e) => e.talent_id))
    } else if (gameMatchId) {
      const { rows: gm } = await db.query(
        'SELECT white_player_id, black_player_id FROM stage_game_matches WHERE id = $1',
        [gameMatchId],
      )
      if (gm[0]?.white_player_id) participantIds.push(gm[0].white_player_id)
      if (gm[0]?.black_player_id) participantIds.push(gm[0].black_player_id)
    }

    const { rows: accRows } = await db.query(
      `SELECT participant_id FROM stage_sponsored_acceptances
       WHERE sponsored_id = $1 AND accepted_disclosure_hash = $2`,
      [chall.id, chall.disclosure_hash],
    )
    const acceptedSet = new Set(accRows.map((a) => a.participant_id))
    const missing = participantIds.filter((pid) => !acceptedSet.has(pid))
    if (missing.length > 0) {
      throw bad(
        409,
        `All participants must accept the disclosed 20/24/56 sponsor split before starting (${missing.length} pending).`,
      )
    }
  }

  await db.query(`UPDATE stage_sponsored_challenges SET status = 'active' WHERE id = $1`, [chall.id])
}

export async function settleSponsoredChallenge(actorId, body) {
  await assertSponsoredInstalled()
  const sponsoredId = String(body?.sponsored_id || '').trim()
  if (!UUID.test(sponsoredId)) throw bad(400, 'Invalid sponsored challenge ID.')

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: challRows } = await client.query(
      'SELECT * FROM stage_sponsored_challenges WHERE id = $1 FOR UPDATE',
      [sponsoredId],
    )
    const chall = challRows[0]
    if (!chall) throw bad(404, 'Sponsored challenge not found.')

    const { rows: actorRows } = await client.query('SELECT is_admin FROM users WHERE id = $1', [actorId])
    const isAdmin = actorRows[0]?.is_admin === true

    const policy = await getSponsoredPolicyConfig(client)

    let rankedWinners = []
    let isWalkover = false
    let verifiedViewers = []
    let authorizedActor = isAdmin || chall.sponsor_id === actorId

    if (chall.competition_id) {
      const { rows: compRows } = await client.query(
        'SELECT * FROM stage_competitions WHERE id = $1 FOR UPDATE',
        [chall.competition_id],
      )
      const comp = compRows[0]
      if (!comp || !['completed', 'cancelled'].includes(comp.status)) {
        throw bad(409, 'Stage competition must be completed or closed before settling sponsor pools.')
      }
      if (comp.host_id === actorId) authorizedActor = true
      if (!authorizedActor) throw bad(403, 'Not authorized to settle this sponsored challenge.')

      const hasPhysical = await physicalStageInstalled(client)
      const { rows: entRows } = await client.query(
        `SELECT e.talent_id, COUNT(DISTINCT v.voter_id)::int AS votes,
                ${hasPhysical ? "COUNT(DISTINCT v.voter_id) FILTER (WHERE v.is_verified_viewer = TRUE)::int" : '0::int'} AS verified_votes
         FROM stage_competition_entrants e
         LEFT JOIN stage_competition_votes v ON v.competition_id = e.competition_id AND v.talent_id = e.talent_id
         WHERE e.competition_id = $1 GROUP BY e.talent_id, e.joined_at ORDER BY votes DESC, e.joined_at ASC`,
        [chall.competition_id],
      )
      if (comp.status === 'cancelled' || entRows.length < 2) {
        isWalkover = true
      }
      if (hasPhysical && (comp.stage_type || 'live') === 'physical') {
        const { rows: scoreRows } = await client.query(
          'SELECT talent_id, judge_id, score FROM stage_judge_scores WHERE competition_id = $1',
          [chall.competition_id],
        )
        const vMap = new Map(entRows.map((e) => [e.talent_id, Number(e.verified_votes || 0)]))
        rankedWinners = computePhysicalStageLeaderboard({
          entrants: entRows,
          judgeScores: scoreRows,
          verifiedVotesByTalent: vMap,
        }).map((e) => e.talent_id)

        const { rows: viewers } = await client.query(
          `SELECT DISTINCT voter_id FROM stage_competition_votes
           WHERE competition_id = $1 AND is_verified_viewer = TRUE`,
          [chall.competition_id],
        )
        verifiedViewers = viewers.map((v) => v.voter_id)
      } else {
        rankedWinners = entRows.map((e) => e.talent_id)
      }
    } else if (chall.game_match_id) {
      const { rows: gmRows } = await client.query(
        'SELECT * FROM stage_game_matches WHERE id = $1 FOR UPDATE',
        [chall.game_match_id],
      )
      const gm = gmRows[0]
      if (!gm || !['completed', 'forfeited', 'draw', 'cancelled'].includes(gm.status)) {
        throw bad(409, 'Game match must finish before settling sponsor pools.')
      }
      if (gm.white_player_id === actorId || gm.black_player_id === actorId) authorizedActor = true
      if (!authorizedActor) throw bad(403, 'Not authorized to settle this sponsored challenge.')

      if (gm.status === 'forfeited' || gm.status === 'cancelled' || !gm.winner_id) {
        isWalkover = gm.status === 'forfeited' || gm.status === 'cancelled'
      }
      if (gm.winner_id) rankedWinners = [gm.winner_id]
      else if (gm.status === 'draw') {
        rankedWinners = [gm.white_player_id, gm.black_player_id].filter(Boolean)
      }
    }

    // Walkover handling: strictly configurable & blocked pending owner approval
    if (isWalkover && policy.walkover_approval_status !== 'owner_approved') {
      const reason = 'Walkover / forfeit allocation rule is unresolved and blocked pending owner approval.'
      await client.query(
        `UPDATE stage_sponsored_challenges
         SET status = 'blocked_pending_approval', blocked_reason = $2
         WHERE id = $1`,
        [chall.id, reason],
      )
      await client.query('COMMIT')
      return {
        ok: false,
        blocked: true,
        block_type: 'walkover_pending_owner_approval',
        status: 'blocked_pending_approval',
        blocked_reason: reason,
        platform_settled: chall.platform_settled,
        participant_settled: chall.participant_settled,
        onlooker_settled: chall.onlooker_settled,
      }
    }

    // 1. Platform 20% accounting (idempotent via unique reference)
    if (!chall.platform_settled) {
      await client.query(
        `INSERT INTO stage_sponsored_ledger (sponsored_id, bucket, recipient_id, amount_naira, status, reference, notes)
         VALUES ($1, 'platform', NULL, $2, 'accounted', $3, '20% platform sponsored challenge fee')
         ON CONFLICT (reference) DO NOTHING`,
        [chall.id, Number(chall.platform_share_naira), `sponsor_plat_${chall.id}`],
      )
    }

    // 2. Participant 56% distribution
    if (!chall.participant_settled && rankedWinners.length > 0) {
      const partPool = Number(chall.participant_pool_naira)
      if (chall.challenge_mode === 'one_v_one') {
        const winnerId = rankedWinners[0]
        const ref = `sponsor_part_${chall.id}_${winnerId}`
        const { rows: existing } = await client.query(
          'SELECT 1 FROM stage_sponsored_ledger WHERE reference = $1',
          [ref],
        )
        if (!existing.length) {
          await creditWallet(client, {
            userId: winnerId,
            amount: partPool,
            type: 'sponsor_payout',
            reference: ref,
          })
          await client.query(
            `INSERT INTO stage_sponsored_ledger (sponsored_id, bucket, recipient_id, amount_naira, status, reference, notes)
             VALUES ($1, 'participant', $2, $3, 'released', $4, '1v1 winner 56% participant pool')`,
            [chall.id, winnerId, partPool, ref],
          )
        }
      } else {
        const plan = Array.isArray(chall.participant_split_plan) ? chall.participant_split_plan : []
        const tiers = plan.filter((_, i) => i < rankedWinners.length)
        const totalActiveBps = tiers.reduce((s, t) => s + Number(t.share_bps || 0), 0) || 10000
        let allocated = 0
        for (let i = 0; i < tiers.length; i++) {
          const recipientId = rankedWinners[i]
          const isLast = i === tiers.length - 1
          const share = isLast
            ? partPool - allocated
            : Math.floor((partPool * Number(tiers[i].share_bps)) / totalActiveBps)
          allocated += share
          if (share <= 0) continue
          const ref = `sponsor_part_${chall.id}_r${i + 1}_${recipientId}`
          const { rows: existing } = await client.query(
            'SELECT 1 FROM stage_sponsored_ledger WHERE reference = $1',
            [ref],
          )
          if (!existing.length) {
            await creditWallet(client, {
              userId: recipientId,
              amount: share,
              type: 'sponsor_payout',
              reference: ref,
            })
            await client.query(
              `INSERT INTO stage_sponsored_ledger (sponsored_id, bucket, recipient_id, amount_naira, status, reference, notes)
               VALUES ($1, 'participant', $2, $3, 'released', $4, $5)`,
              [chall.id, recipientId, share, ref, `Multi-participant rank #${i + 1}`],
            )
          }
        }
      }
    }

    // 3. Onlooker 24% distribution — configurable and BLOCKED pending owner approval
    let onlookerSettled = chall.onlooker_settled
    let nextStatus = 'settled'
    let blockedReason = null

    if (!onlookerSettled) {
      if (policy.onlooker_approval_status !== 'owner_approved') {
        blockedReason = 'Onlooker 24% pool allocation is configurable and blocked pending owner approval.'
        nextStatus = 'blocked_pending_approval'
        await client.query(
          `INSERT INTO stage_sponsored_ledger (sponsored_id, bucket, recipient_id, amount_naira, status, reference, notes)
           VALUES ($1, 'onlooker', NULL, $2, 'held_pending_owner_approval', $3, $4)
           ON CONFLICT (reference) DO NOTHING`,
          [chall.id, Number(chall.onlooker_pool_naira), `sponsor_onlooker_hold_${chall.id}`, blockedReason],
        )
      } else if (verifiedViewers.length > 0 && policy.onlooker_allocation_rule !== 'platform_reserve') {
        const onlookerPool = Number(chall.onlooker_pool_naira)
        const each = Math.floor(onlookerPool / verifiedViewers.length)
        let rem = onlookerPool - each * verifiedViewers.length
        for (const vId of verifiedViewers) {
          const share = each + (rem > 0 ? 1 : 0)
          if (rem > 0) rem -= 1
          if (share <= 0) continue
          const ref = `sponsor_onlooker_${chall.id}_${vId}`
          const { rows: existing } = await client.query(
            'SELECT 1 FROM stage_sponsored_ledger WHERE reference = $1',
            [ref],
          )
          if (!existing.length) {
            await creditWallet(client, {
              userId: vId,
              amount: share,
              type: 'sponsor_payout',
              reference: ref,
            })
            await client.query(
              `INSERT INTO stage_sponsored_ledger (sponsored_id, bucket, recipient_id, amount_naira, status, reference, notes)
               VALUES ($1, 'onlooker', $2, $3, 'released', $4, '24% verified onlooker share')`,
              [chall.id, vId, share, ref],
            )
          }
        }
        onlookerSettled = true
      } else {
        await client.query(
          `INSERT INTO stage_sponsored_ledger (sponsored_id, bucket, recipient_id, amount_naira, status, reference, notes)
           VALUES ($1, 'onlooker', NULL, $2, 'accounted', $3, '24% onlooker pool reserved per approved owner policy')
           ON CONFLICT (reference) DO NOTHING`,
          [chall.id, Number(chall.onlooker_pool_naira), `sponsor_onlooker_reserve_${chall.id}`],
        )
        onlookerSettled = true
      }
    }

    const { rows: updated } = await client.query(
      `UPDATE stage_sponsored_challenges
       SET platform_settled = TRUE,
           participant_settled = $2,
           onlooker_settled = $3,
           status = $4,
           blocked_reason = $5,
           settled_at = CASE WHEN $4 = 'settled' THEN NOW() ELSE settled_at END
       WHERE id = $1
       RETURNING *`,
      [chall.id, rankedWinners.length > 0, onlookerSettled, nextStatus, blockedReason],
    )

    await client.query('COMMIT')
    return {
      ok: nextStatus === 'settled',
      blocked: nextStatus === 'blocked_pending_approval',
      challenge: updated[0],
      blocked_reason: blockedReason,
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

export async function adminConfigureSponsorPolicy(adminId, body) {
  await assertSponsoredInstalled()
  const onlookerRule = body?.onlooker_allocation_rule
    ? String(body.onlooker_allocation_rule).trim()
    : null
  const walkoverRule = body?.walkover_allocation_rule
    ? String(body.walkover_allocation_rule).trim()
    : null

  if (onlookerRule && !VALID_ONLOOKER_RULES.has(onlookerRule)) {
    throw bad(400, 'Invalid onlooker_allocation_rule.')
  }
  if (walkoverRule && !VALID_WALKOVER_RULES.has(walkoverRule)) {
    throw bad(400, 'Invalid walkover_allocation_rule.')
  }

  // Only explicit owner approval unlocks unresolved policies; ordinary configuration keeps them pending_owner_approval.
  const ownerApproveOnlooker =
    body?.approve_onlooker === true && body?.owner_confirmation === 'OWNER APPROVE ONLOOKER'
  const ownerApproveWalkover =
    body?.approve_walkover === true && body?.owner_confirmation === 'OWNER APPROVE WALKOVER'

  if ((body?.approve_onlooker || body?.approve_walkover) && !ownerApproveOnlooker && !ownerApproveWalkover) {
    throw bad(403, 'Explicit owner approval confirmation is required to unlock unresolved sponsor allocation policies.')
  }

  const client = await getClient()
  try {
    await client.query('BEGIN')
    const { rows: current } = await client.query('SELECT * FROM stage_sponsor_policy_config WHERE id = 1 FOR UPDATE')
    const cur = current[0] || {}

    const nextOnlookerRule = onlookerRule || cur.onlooker_allocation_rule || 'unresolved_pending_owner'
    const nextWalkoverRule = walkoverRule || cur.walkover_allocation_rule || 'unresolved_pending_owner'

    if (ownerApproveOnlooker && nextOnlookerRule === 'unresolved_pending_owner') {
      throw bad(400, 'Select a concrete onlooker allocation rule before owner approval.')
    }
    if (ownerApproveWalkover && nextWalkoverRule === 'unresolved_pending_owner') {
      throw bad(400, 'Select a concrete walkover allocation rule before owner approval.')
    }

    const nextOnlookerStatus = ownerApproveOnlooker
      ? 'owner_approved'
      : onlookerRule && onlookerRule !== cur.onlooker_allocation_rule
        ? 'pending_owner_approval'
        : cur.onlooker_approval_status || 'pending_owner_approval'

    const nextWalkoverStatus = ownerApproveWalkover
      ? 'owner_approved'
      : walkoverRule && walkoverRule !== cur.walkover_allocation_rule
        ? 'pending_owner_approval'
        : cur.walkover_approval_status || 'pending_owner_approval'

    const { rows: updated } = await client.query(
      `UPDATE stage_sponsor_policy_config
       SET onlooker_allocation_rule = $1,
           onlooker_approval_status = $2,
           onlooker_approved_by = CASE WHEN $3 THEN $4 ELSE onlooker_approved_by END,
           onlooker_approved_at = CASE WHEN $3 THEN NOW() ELSE onlooker_approved_at END,
           walkover_allocation_rule = $5,
           walkover_approval_status = $6,
           walkover_approved_by = CASE WHEN $7 THEN $4 ELSE walkover_approved_by END,
           walkover_approved_at = CASE WHEN $7 THEN NOW() ELSE walkover_approved_at END,
           updated_at = NOW()
       WHERE id = 1
       RETURNING *`,
      [
        nextOnlookerRule,
        nextOnlookerStatus,
        ownerApproveOnlooker,
        adminId,
        nextWalkoverRule,
        nextWalkoverStatus,
        ownerApproveWalkover,
      ],
    )

    await client.query(
      `INSERT INTO admin_audit_logs (admin_id, action, target_type, metadata)
       VALUES ($1, 'stage_sponsor_policy_update', 'sponsor_policy', $2::jsonb)`,
      [
        adminId,
        JSON.stringify({
          onlooker_allocation_rule: nextOnlookerRule,
          onlooker_approval_status: nextOnlookerStatus,
          walkover_allocation_rule: nextWalkoverRule,
          walkover_approval_status: nextWalkoverStatus,
        }),
      ],
    )

    await client.query('COMMIT')
    return { ok: true, policy: updated[0] }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}
