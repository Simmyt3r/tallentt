// Path: api/live/index.js
import { getSessionUser } from '../_lib/auth.js'
import { listStageCompetitions, ownCompetitionStreams, stageCompetition, createStageCompetition, stageCompetitionAction } from '../_lib/stageCompetitions.js'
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
  sendSupport,
  endStream,
  getCloudinaryPublisherDetails,
  getLivekitParticipantCredentials,
} from '../_lib/live.js'

const POST_ACTIONS = {
  create_stream: createStream,
  mark_live: markStreamLive,
  publisher_state: publisherState,
  heartbeat_viewer: heartbeatViewer,
  like: likeStream,
  share: recordShare,
  private_emoji: sendPrivateEmoji,
  private_inquire: sendPrivateInquiry,
  reply_inquiry: replyPrivateInquiry,
  toggle_keepup: toggleKeepUp,
  send_support: sendSupport,
  end_stream: endStream,
  upload_video: uploadPlatformSegment,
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
      if (url.searchParams.get('stage_competitions') === '1') return json(res,200,await listStageCompetitions())
      if (url.searchParams.get('stage_streams') === '1') return json(res,200,await ownCompetitionStreams(session.sub))
      if (url.searchParams.get('stage_competition')) return json(res,200,await stageCompetition(session.sub,url.searchParams.get('stage_competition')))
      const streamId = url.searchParams.get('room_id') || url.searchParams.get('stream_id')
      if (streamId) return json(res, 200, await getStream(streamId, session.sub))
      const status = url.searchParams.get('status')
      return json(res, 200, { rooms: await listStreams({ viewerId: session.sub, status }) })
    }

    if (req.method !== 'POST') return methodNotAllowed(res, ['GET', 'POST'])
    const body = await readBody(req,{maxBytes:1100000})
    if (!body || typeof body !== 'object' || Array.isArray(body)) return json(res, 400, { error: 'A JSON object is required.' })
    if (body.action === 'stage_create') return json(res,201,await createStageCompetition(session.sub,body))
    if (['stage_join','stage_vote','stage_start','stage_complete','stage_cancel'].includes(body.action))
      return json(res,200,await stageCompetitionAction(session.sub,body))
    const run = POST_ACTIONS[body.action]
    if (!run) return json(res, 400, { error: 'Unknown Live action.' })
    return json(res, 200, await run(session.sub, body))
  } catch (err) {
    if (!err.status) console.error('live API error:', err)
    return json(res, err.status || 500, { error: err.status ? err.message : 'Live request failed.' })
  }
}
