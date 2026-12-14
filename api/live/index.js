// Path: api/live/index.js
import { getSessionUser } from '../_lib/auth.js'
import { listStageCompetitions, ownCompetitionStreams, stageCompetition, createStageCompetition, stageCompetitionAction } from '../_lib/stageCompetitions.js'
import { listStageGames, getStageGameMatch, createStageGameMatch, stageGameAction } from '../_lib/stageGames.js'
import { getVaultRoom, updateVaultPrivacy, getHallOfFameRanking } from '../_lib/stageVault.js'
import {
  getSponsoredChallengeDetail,
  getSponsoredPolicyConfig,
  createSponsoredChallenge,
  acceptSponsoredSplit,
  settleSponsoredChallenge,
} from '../_lib/stageSponsored.js'
import { getStakingSafetySpec, rejectRealMoneyStakingActivation } from '../_lib/stakingSafety.js'
import {
  getSessionAttendance,
  scheduleSession,
  recordPageOpen,
  recordCameraCheck,
  checkInWithinWindow,
  rescheduleSession,
  reportNoShow,
} from '../_lib/attendanceCancellation.js'
import {resolveBroadcastAvailability} from '../_lib/liveTransport.js'
import { json, methodNotAllowed, readBody } from '../_lib/http.js'
import {uploadPlatformSegment,platformManifest,platformSegment} from '../_lib/platformLive.js'
import {
  listStreams,
  getStream,
  createStream,
  markStreamLive,
  publisherState,
  authorizeMediaPublish,
  heartbeatViewer,
  likeStream,
  recordShare,
  sendPrivateEmoji,
  sendPrivateInquiry,
  replyPrivateInquiry,
  toggleKeepUp,
  blockLiveParticipant,
  unblockLiveParticipant,
  sendSupport,
  endStream,
  liveNowCount,
  getCloudinaryPublisherDetails,
  getLivekitParticipantCredentials,
} from '../_lib/live.js'
import {
  submitLiveReport,
  getMyModerationState,
  submitModerationAppeal,
} from '../_lib/liveModeration.js'
import { discoveryAction } from '../_lib/qualifiedDiscovery.js'
import {
  saveStreamReplay,
  issueLiveExportPermit,
  exportStreamReplay,
  createBentoClip,
  listBentoClips,
  deleteBentoClip,
  serveSessionAd,
  skipSessionAd,
  completeSessionAd,
} from '../_lib/liveRetentionAds.js'
import {
  listLiveChatMessages,
  sendLiveChatMessage,
  deleteLiveChatMessage,
} from '../_lib/liveChat.js'

const POST_ACTIONS = {
  create_stream: createStream,
  mark_live: markStreamLive,
  publisher_state: publisherState,
  heartbeat_viewer: heartbeatViewer,
  live_discovery_open: discoveryAction,
  live_discovery_heartbeat: discoveryAction,
  live_discovery_complete: discoveryAction,
  like: likeStream,
  share: recordShare,
  private_emoji: sendPrivateEmoji,
  private_inquire: sendPrivateInquiry,
  reply_inquiry: replyPrivateInquiry,
  toggle_keepup: toggleKeepUp,
  block_user: blockLiveParticipant,
  unblock_user: unblockLiveParticipant,
  report_stream: submitLiveReport,
  appeal_moderation: submitModerationAppeal,
  send_support: sendSupport,
  end_stream: endStream,
  upload_video: uploadPlatformSegment,
  save_replay: saveStreamReplay,
  live_export_sign: issueLiveExportPermit,
  export_replay: exportStreamReplay,
  create_bento_clip: createBentoClip,
  delete_bento_clip: deleteBentoClip,
  serve_live_ad: serveSessionAd,
  skip_live_ad: skipSessionAd,
  complete_live_ad: completeSessionAd,
  send_chat: sendLiveChatMessage,
  delete_chat: deleteLiveChatMessage,
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store')
  try {
    const url = new URL(req.url, `http://${req.headers.host}`)

    // MediaMTX external HTTP authentication. This endpoint does not use the
    // browser session cookie; the one-time publish token is validated instead.
    if (url.searchParams.get('media_auth') === '1') {
      if (req.method !== 'POST') return methodNotAllowed(res, ['POST'])
      const body = await readBody(req)
      const allowed = await authorizeMediaPublish(body)
      return json(res, allowed ? 200 : 401, { ok: allowed })
    }

    const session = getSessionUser(req)
    if (!session?.sub) return json(res, 401, { error: 'Unauthorized' })

    if (req.method === 'GET') {
      if (url.searchParams.get('my_moderation') === '1') {
        return json(res, 200, await getMyModerationState(session.sub))
      }
      if(url.searchParams.has('media_manifest'))
        return json(res,200,await platformManifest(url.searchParams.get('media_manifest')))
      if(url.searchParams.has('media_segment')){
        const segment=await platformSegment(url.searchParams.get('media_segment'),url.searchParams.get('sequence'))
        res.setHeader('Content-Type',segment.mime)
        res.setHeader('X-Content-Type-Options','nosniff')
        res.setHeader('Content-Length',segment.media.length)
        res.statusCode=200;res.end(segment.media);return
      }
      if (url.searchParams.get('media_status') === '1') {
        const availability=await resolveBroadcastAvailability()
        return json(res,200,{broadcast_ready:availability.ready,mode:availability.mode,
          reason:availability.reason||null,message:availability.message||null})
      }
      if(url.searchParams.has('livekit_token'))
        return json(res,200,await getLivekitParticipantCredentials(session.sub,url.searchParams.get('livekit_token')))
      if(url.searchParams.has('cloudinary_publisher'))
        return json(res,200,await getCloudinaryPublisherDetails(session.sub,url.searchParams.get('cloudinary_publisher')))
      if (url.searchParams.get('stage_competitions') === '1') return json(res,200,await listStageCompetitions(session.sub))
      if (url.searchParams.get('stage_streams') === '1') return json(res,200,await ownCompetitionStreams(session.sub))
      if (url.searchParams.get('stage_competition')) return json(res,200,await stageCompetition(session.sub,url.searchParams.get('stage_competition')))
      if (url.searchParams.get('stage_games') === '1') return json(res,200,await listStageGames(session.sub))
      if (url.searchParams.get('stage_game_match')) return json(res,200,await getStageGameMatch(session.sub,url.searchParams.get('stage_game_match')))
      if (url.searchParams.get('stage_vault') === '1') return json(res,200,await getVaultRoom(session.sub,url.searchParams.get('username')||null))
      if (url.searchParams.get('hall_of_fame') === '1') return json(res,200,await getHallOfFameRanking(session.sub))
      if (url.searchParams.get('stage_sponsored') === '1') {
        return json(res, 200, await getSponsoredChallengeDetail(session.sub, {
          competitionId: url.searchParams.get('competition_id') || null,
          gameMatchId: url.searchParams.get('game_match_id') || null,
          sponsoredId: url.searchParams.get('sponsored_id') || null,
        }))
      }
      if (url.searchParams.get('sponsor_policy') === '1') return json(res, 200, await getSponsoredPolicyConfig())
      if (url.searchParams.get('staking_safety_spec') === '1') return json(res, 200, getStakingSafetySpec())
      if (url.searchParams.get('session_attendance') === '1') {
        return json(res, 200, await getSessionAttendance(session.sub, {
          sessionId: url.searchParams.get('session_id') || null,
          targetType: url.searchParams.get('target_type') || null,
          targetId: url.searchParams.get('target_id') || null,
        }))
      }
      if (url.searchParams.get('bento_clips') === '1') {
        const clips = await listBentoClips({
          talentId: url.searchParams.get('talent_id') || null,
          hatId: url.searchParams.get('hat_id') || null,
          streamId: url.searchParams.get('stream_id') || null,
        })
        return json(res, 200, { clips })
      }
      if (url.searchParams.get('chat_messages') === '1') {
        const chatStreamId = url.searchParams.get('stream_id') || url.searchParams.get('room_id')
        const chatLimit = url.searchParams.get('limit')
        return json(res, 200, await listLiveChatMessages(chatStreamId, session.sub, { limit: chatLimit }))
      }
      const streamId = url.searchParams.get('room_id') || url.searchParams.get('stream_id')
      if (streamId) return json(res, 200, await getStream(streamId, session.sub))
      const status = url.searchParams.get('status')
      const filter = url.searchParams.get('filter')
      const category = url.searchParams.get('category')
      const q = url.searchParams.get('q')
      const [rooms, liveNowTotal] = await Promise.all([
        listStreams({ viewerId: session.sub, status, filter, category, q }),
        liveNowCount(),
      ])
      return json(res, 200, { rooms, live_now_count: liveNowTotal })
    }

    if (req.method !== 'POST') return methodNotAllowed(res, ['GET', 'POST'])
    const body = await readBody(req,{maxBytes:1100000})
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { error: 'A JSON object is required.' })
    if (body.action === 'stage_create') return json(res,201,await createStageCompetition(session.sub,body))
    if (['stage_join','stage_vote','stage_start','stage_complete','stage_cancel','stage_invite','stage_respond_invite','stage_register_camera','stage_focus','stage_judge_score'].includes(body.action))
      return json(res,200,await stageCompetitionAction(session.sub,body))
    if (body.action === 'game_create') return json(res,201,await createStageGameMatch(session.sub,body))
    if (['game_join','game_cancel','game_move','game_offer_draw','game_accept_draw','game_decline_draw','game_resign','game_heartbeat','game_disconnect','game_report_disconnect','game_claim_disconnect_forfeit'].includes(body.action))
      return json(res,200,await stageGameAction(session.sub,body))
    if (body.action === 'vault_update_privacy') return json(res,200,await updateVaultPrivacy(session.sub,body))
    if (body.action === 'sponsor_create') return json(res,201,await createSponsoredChallenge(session.sub,body))
    if (body.action === 'sponsor_accept_split') return json(res,200,await acceptSponsoredSplit(session.sub,body))
    if (body.action === 'sponsor_settle') return json(res,200,await settleSponsoredChallenge(session.sub,body))
    if (['staking_activate', 'staking_wager', 'staking_deposit'].includes(body.action)) {
      return json(res, 503, rejectRealMoneyStakingActivation(body))
    }
    if (body.action === 'attendance_schedule') return json(res, 201, await scheduleSession(session.sub, body))
    if (body.action === 'attendance_page_open') return json(res, 200, await recordPageOpen(session.sub, body))
    if (body.action === 'attendance_camera_check') return json(res, 200, await recordCameraCheck(session.sub, body))
    if (body.action === 'attendance_check_in') return json(res, 200, await checkInWithinWindow(session.sub, body))
    if (body.action === 'attendance_reschedule') return json(res, 200, await rescheduleSession(session.sub, body))
    if (body.action === 'attendance_report_no_show') return json(res, 201, await reportNoShow(session.sub, body))
    const run = POST_ACTIONS[body.action]
    if (!run) return json(res, 400, { error: 'Unknown Live action.' })
    return json(res, 200, await run(session.sub, body))
  } catch (err) {
    if (!err.status) console.error('live API error:', err)
    return json(res, err.status || 500, { error: err.status ? err.message : 'Live request failed.' })
  }
}
