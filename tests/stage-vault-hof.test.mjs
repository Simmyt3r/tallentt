import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { testDatabase } from './database.mjs'

const playerW = randomUUID()
const playerB = randomUUID()
const associateUser = randomUUID()
const strangerUser = randomUUID()
const adminId = randomUUID()

let db, pool, games, vault, workPass

before(async () => {
  db = await testDatabase()
  pool = db.pool
  global.__tworldPool = pool

  await pool.query(await readFile(new URL('../db/schema.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/live-support.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-live-stage-competitions-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-associates-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-work-pass-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-work-pass-signing-2026-10.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-physical-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-games-2026-12.sql', import.meta.url), 'utf8'))
  await pool.query(await readFile(new URL('../db/patch-stage-vault-2026-12.sql', import.meta.url), 'utf8'))

  for (const [id, username, role, isAdmin] of [
    [playerW, 'vault_white', 'talent', false],
    [playerB, 'vault_black', 'dual', false],
    [associateUser, 'vault_assoc', 'client', false],
    [strangerUser, 'vault_stranger', 'client', false],
    [adminId, 'vault_admin', 'dual', true],
  ]) {
    await pool.query(
      `INSERT INTO users(id, username, full_name, email, password_hash, role, is_admin)
       VALUES($1, $2, $2, $3, 'hash', $4, $5)`,
      [id, username, `${username}@example.test`, role, isAdmin],
    )
  }

  const [assocLow, assocHigh] = associateUser < playerB ? [associateUser, playerB] : [playerB, associateUser]
  await pool.query(
    `INSERT INTO associate_links(member_low, member_high, requester_id, status)
     VALUES($1, $2, $3, 'accepted')`,
    [assocLow, assocHigh, associateUser],
  )

  games = await import('../api/_lib/stageGames.js')
  vault = await import('../api/_lib/stageVault.js')
  workPass = await import('../api/_lib/workPass.js')
})

after(async () => {
  await db?.close()
  delete global.__tworldPool
})

test('Lifetime Work Pass achievements mint on game victory, persist permanently, and lock metadata immutability', async () => {
  const match = await games.createStageGameMatch(playerW, { game_code: 'chess', opponent_id: playerB })
  await games.stageGameAction(playerB, { action: 'game_join', match_id: match.id })
  await games.stageGameAction(playerW, { action: 'game_move', match_id: match.id, from: 'f2', to: 'f3' })
  await games.stageGameAction(playerB, { action: 'game_move', match_id: match.id, from: 'e7', to: 'e5' })
  await games.stageGameAction(playerW, { action: 'game_move', match_id: match.id, from: 'g2', to: 'g4' })
  await games.stageGameAction(playerB, { action: 'game_move', match_id: match.id, from: 'd8', to: 'h4' })

  const ownVault = await vault.getVaultRoom(playerB)
  assert.equal(ownVault.achievements.length, 1)
  const award = ownVault.achievements[0]
  assert.equal(award.is_permanent, true)
  assert.equal(award.source_id, match.id)
  assert.equal(award.award_metadata.result_reason, 'checkmate')
  assert.equal(award.award_metadata.permanent, true)

  // Work Pass surfaces lifetime achievements
  const wp = await workPass.getWorkPass('vault_black', playerB)
  assert.equal(wp.achievements.length, 1)
  assert.equal(wp.achievements[0].id, award.id)

  // DB trigger prevents mutating permanent award metadata
  await assert.rejects(
    pool.query(`UPDATE work_pass_achievements SET title = 'Tampered', points = 9999 WHERE id = $1`, [award.id]),
    /Permanent Work Pass achievement metadata is immutable/,
  )
})

test('My Vault is private by default and strictly enforces private / associates / public controls', async () => {
  // Default is private -> associate & stranger blocked (403)
  await assert.rejects(vault.getVaultRoom(associateUser, 'vault_black'), (err) => err.status === 403)
  await assert.rejects(vault.getVaultRoom(strangerUser, 'vault_black'), (err) => err.status === 403)

  // Set to associates -> associate allowed, stranger blocked
  await vault.updateVaultPrivacy(playerB, { visibility: 'associates', room_theme: 'cobalt' })
  const assocView = await vault.getVaultRoom(associateUser, 'vault_black')
  assert.equal(assocView.privacy.room_theme, 'cobalt')
  assert.equal(assocView.achievements.length, 1)
  await assert.rejects(vault.getVaultRoom(strangerUser, 'vault_black'), (err) => err.status === 403)

  // Set to public -> stranger allowed unless blocked
  await vault.updateVaultPrivacy(playerB, { visibility: 'public', room_theme: 'ivory' })
  const publicView = await vault.getVaultRoom(strangerUser, 'vault_black')
  assert.equal(publicView.achievements.length, 1)

  // Return to private
  await vault.updateVaultPrivacy(playerB, { visibility: 'private' })
  await assert.rejects(vault.getVaultRoom(strangerUser, 'vault_black'), (err) => err.status === 403)
})

test('Hall of Fame ranks active participants and removes 90-day inactive participants while preserving Vault achievements', async () => {
  await vault.adminAwardAchievement(adminId, {
    user_id: playerW,
    achievement_code: 'stage_physical_winner',
    title: 'Abuja Showcase Winner',
    category: 'stage_physical',
    tier: 'Diamond',
    points: 300,
    award_metadata: { city: 'Abuja' },
    is_win: true,
  })

  const activeHof = await vault.getHallOfFameRanking(playerB)
  assert.equal(activeHof.rankings.length, 2)
  assert.equal(activeHof.rankings[0].username, 'vault_white')
  assert.equal(activeHof.rankings[0].rank, 1)
  assert.equal(activeHof.rankings[1].username, 'vault_black')
  assert.equal(activeHof.rankings[1].rank, 2)

  // Simulate 91 days without Stage activity for playerW
  await pool.query(
    `UPDATE hall_of_fame_participants
     SET last_stage_activity_at = NOW() - INTERVAL '91 days'
     WHERE user_id = $1`,
    [playerW],
  )

  const prunedHof = await vault.getHallOfFameRanking(playerW)
  assert.equal(prunedHof.rankings.length, 1)
  assert.equal(prunedHof.rankings[0].username, 'vault_black')
  assert.equal(prunedHof.rankings[0].rank, 1)
  assert.equal(prunedHof.inactive_removed_count >= 1, true)
  assert.equal(prunedHof.my_status.in_hall_of_fame, false)
  assert.equal(prunedHof.my_status.removed_reason, 'inactive_90_days')

  // Permanent Work Pass achievement MUST still be preserved in Vault & Work Pass
  const retainedVault = await vault.getVaultRoom(playerW)
  assert.equal(retainedVault.achievements.length, 1)
  assert.equal(retainedVault.achievements[0].title, 'Abuja Showcase Winner')

  // Recording new Stage activity restores participant to Hall of Fame
  await vault.recordStageActivity(pool, playerW, { isWin: false, matchesDelta: 1 })
  const restoredHof = await vault.getHallOfFameRanking(playerW)
  assert.equal(restoredHof.rankings.length, 2)
  assert.equal(restoredHof.my_status.in_hall_of_fame, true)
})
