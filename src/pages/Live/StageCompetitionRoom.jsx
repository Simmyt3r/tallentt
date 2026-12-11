import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import Hls from 'hls.js'
import { Camera, Focus, Gavel, Radio, ShieldCheck, Trophy, UserPlus, Users, Wifi, X } from 'lucide-react'
import { api } from '../../lib/api.js'
import { useAuth } from '../../context/AuthContext.jsx'
import UserIdentity from '../../components/UserIdentity.jsx'
import CompactPageHeader from '../../components/CompactPageHeader.jsx'
import PlatformLivePlayer from './PlatformLivePlayer.jsx'

function LiveVideo({ src, quality }) {
  const ref = useRef(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const el = ref.current
    if (!el || !src) return undefined
    let hls
    if (Hls.isSupported()) {
      hls = new Hls({ enableWorker: true, lowLatencyMode: true, backBufferLength: 10 })
      hls.attachMedia(el)
      hls.on(Hls.Events.MEDIA_ATTACHED, () => hls.loadSource(src))
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (quality === 'data_saver' && hls.levels?.length) {
          const index =
            hls.levels
              .map((level, i) => ({ i, bitrate: level.bitrate || 0, height: level.height || 0 }))
              .sort((a, b) => (a.height || a.bitrate) - (b.height || b.bitrate))[0]?.i || 0
          hls.autoLevelCapping = index
        }
        el.play().catch(() => {})
      })
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (data.fatal) setError('Stream temporarily unavailable. Open the full Live room to reconnect.')
      })
    } else if (el.canPlayType('application/vnd.apple.mpegurl')) {
      el.src = src
      el.play().catch(() => {})
    } else setError('HLS video is not supported in this browser.')
    return () => {
      hls?.destroy()
      el.pause()
      el.removeAttribute('src')
      el.load()
    }
  }, [src, quality])
  return (
    <div className="relative aspect-video bg-black">
      <video ref={ref} controls playsInline muted autoPlay className="h-full w-full object-contain" />
      {error && (
        <p role="alert" className="absolute inset-x-3 bottom-3 rounded-xl bg-black/80 p-3 text-[11px] text-white">
          {error}
        </p>
      )}
    </div>
  )
}

export default function StageCompetitionRoom() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [data, setData] = useState(null)
  const [streams, setStreams] = useState([])
  const [selectedStream, setSelectedStream] = useState('')
  const [quality, setQuality] = useState('data_saver')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [playKey, setPlayKey] = useState('')

  const [inviteForm, setInviteForm] = useState({ username: '', invite_role: 'entrant', note: '' })
  const [cameraForm, setCameraForm] = useState({ camera_label: '', camera_angle: 'wide', stream_id: '', is_primary: false })
  const [judgeScoreDrafts, setJudgeScoreDrafts] = useState({})
  const [sponsored, setSponsored] = useState(null)
  const [sponsorForm, setSponsorForm] = useState({ challenge_mode: 'multi_participant', total_pool_naira: 10000 })

  const load = useCallback(async () => {
    try {
      const [result, sponsorRes] = await Promise.all([
        api.getStageCompetition(id),
        api.getSponsoredChallenge({ competitionId: id }).catch(() => null),
      ])
      setData(result)
      if (sponsorRes) setSponsored(sponsorRes)
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load Stage competition.')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    load()
    const interval = setInterval(load, 12000)
    return () => clearInterval(interval)
  }, [load])

  useEffect(() => {
    let canceled = false
    api
      .getMyCompetitionStreams()
      .then((result) => {
        if (!canceled) setStreams(result.streams || [])
      })
      .catch(() => {})
    return () => {
      canceled = true
    }
  }, [user?.id])

  async function action(payload, successMessage) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api.stageAction({ competition_id: id, ...payload })
      setNotice(
        successMessage ||
          (payload.action === 'stage_vote'
            ? 'Your vote was recorded. You cannot vote twice.'
            : payload.action === 'stage_join'
              ? 'You have entered this competition.'
              : 'Stage competition updated.'),
      )
      await load()
    } catch (err) {
      setError(err.message || 'Stage action could not be completed.')
    } finally {
      setBusy(false)
    }
  }

  async function runOversight(payload, successMessage) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api.adminStageOversight({ competition_id: id, ...payload })
      setNotice(successMessage || 'Admin oversight update saved.')
      await load()
    } catch (err) {
      setError(err.message || 'Admin oversight update failed.')
    } finally {
      setBusy(false)
    }
  }

  if (loading && !data)
    return (
      <>
        <CompactPageHeader title="Stage Competition" />
        <p className="py-12 text-center text-[12px] text-black/50">Loading Stage competition…</p>
      </>
    )

  if (!data)
    return (
      <main className="mx-auto max-w-[900px] space-y-3 pb-8">
        <CompactPageHeader title="Stage Competition" />
        <Link to="/live/competitions" className="text-[12px] font-bold text-[#0A13E6]">
          ← Stage Competitions
        </Link>
        <p role="alert" className="rounded-xl bg-red-50 p-4 text-[12px] text-red-700">
          {error || 'Competition unavailable.'}
        </p>
      </main>
    )

  const {
    competition: contest,
    entrants,
    cameras = [],
    judges = [],
    invitations = [],
    my_invitations = [],
    is_host,
    is_entrant,
    is_judge,
    is_admin,
    is_verified_viewer,
    voted_for,
    scoring_model,
  } = data

  const isPhysical = contest.stage_type === 'physical'
  const canJoin = !is_host && !is_entrant && !is_judge && ['talent', 'dual'].includes(user?.role) && contest.status === 'registration'
  const canVote =
    contest.status === 'live' &&
    !is_host &&
    !is_entrant &&
    !is_judge &&
    !voted_for &&
    (!isPhysical || is_verified_viewer)
  const canManageFocus = (is_host || (is_admin && contest.admin_oversight)) && ['registration', 'live'].includes(contest.status)
  const focusedEntrant = entrants.find((e) => e.talent_id === contest.focused_talent_id) || null
  const focusedCamera = cameras.find((c) => c.id === contest.focused_camera_id) || null
  const pendingInvitesForMe = my_invitations.filter((inv) => inv.status === 'pending')

  const closeRoom = () => {
    if (window.history.length > 1) navigate(-1)
    else navigate('/live/competitions')
  }

  return (
    <main className="mx-auto max-w-[1080px] space-y-5 pb-12">
      <CompactPageHeader
        title={contest.title || 'Stage Competition'}
        icon={Trophy}
        showSearch={false}
        rightSlot={
          <button
            type="button"
            onClick={closeRoom}
            aria-label="Close Stage competition"
            title="Close"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-black/15 bg-white text-black hover:border-black hover:bg-black hover:text-white transition-colors"
          >
            <X size={17} />
          </button>
        }
      />
      <Link to="/live/competitions" className="inline-flex min-h-9 items-center text-[11px] font-bold text-[#0A13E6]">
        ← All Stage Competitions
      </Link>

      <header className="space-y-4 rounded-2xl border border-black/10 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12px] font-semibold text-black/60">
            {isPhysical ? 'Physical Stage' : 'Live Stage'} · {contest.category} · Hosted by @{contest.host_username}
            {contest.invite_only ? ' · Invite only' : ''} · No public chat
          </p>
          <span className="text-[12px] font-black uppercase tracking-wide text-[#0A13E6]">{contest.status}</span>
        </div>

        <p className="text-[13px] text-black/75">
          {contest.description ||
            (isPhysical
              ? 'Multi-camera stage performance scored 70% by 3 eligible judges (or admin oversight) and 30% by verified viewers.'
              : 'Watch contestants compete and support them with a single audience vote.')}
        </p>

        {isPhysical && scoring_model && (
          <div className="grid gap-3 border-t border-black/10 pt-3 text-[12px] sm:grid-cols-3">
            <div>
              <p className="font-bold text-black/50">Scoring Split</p>
              <p className="font-black tabular-nums text-[#111837]">
                {scoring_model.judge_weight_pct}% Judges · {scoring_model.verified_viewer_weight_pct}% Verified Viewers
              </p>
            </div>
            <div>
              <p className="font-bold text-black/50">Judge Panel / Oversight</p>
              <p className="font-black tabular-nums text-[#111837]">
                {judges.length}/3 eligible judges{contest.admin_oversight ? ' · Admin oversight active' : ''}
              </p>
            </div>
            <div>
              <p className="font-bold text-black/50">Participant Focus</p>
              <p className="font-black text-[#111837]">
                {focusedEntrant
                  ? `@${focusedEntrant.username}${focusedCamera ? ` · ${focusedCamera.camera_label}` : ''}`
                  : 'Balanced multi-stage view'}
              </p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3 text-[12px] font-bold text-black/60 tabular-nums">
          <span className="flex items-center gap-1">
            <Users size={14} />
            {entrants.length}/{contest.max_contestants} contestants
          </span>
          {contest.admin_oversight && (
            <span className="flex items-center gap-1 text-[#0A13E6]">
              <ShieldCheck size={14} /> Admin oversight enabled
            </span>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          {is_host && contest.status === 'registration' && (
            <button
              type="button"
              onClick={() => action({ action: 'stage_start' })}
              disabled={busy || entrants.length < 2 || (isPhysical && judges.length < 3 && !contest.admin_oversight)}
              className="min-h-10 rounded-lg bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-40"
            >
              Start competition
            </button>
          )}
          {(is_host || (is_admin && contest.admin_oversight)) && contest.status === 'live' && (
            <button
              type="button"
              onClick={() => action({ action: 'stage_complete' }, 'Competition completed and final scores locked.')}
              disabled={busy}
              className="min-h-10 rounded-lg bg-black px-5 text-[12px] font-bold text-white disabled:opacity-40"
            >
              Complete competition
            </button>
          )}
          {is_host && ['registration', 'live'].includes(contest.status) && (
            <button
              type="button"
              onClick={() => action({ action: 'stage_cancel' }, 'Competition cancelled.')}
              disabled={busy}
              className="min-h-10 rounded-lg border border-red-300 px-4 text-[12px] font-bold text-red-700"
            >
              Cancel competition
            </button>
          )}
          {is_admin && ['registration', 'live'].includes(contest.status) && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                runOversight(
                  { operation: contest.admin_oversight ? 'disable_oversight' : 'enable_oversight' },
                  contest.admin_oversight ? 'Admin oversight disabled.' : 'Admin oversight enabled.',
                )
              }
              className="min-h-10 rounded-lg border border-[#0A13E6] px-4 text-[12px] font-bold text-[#0A13E6]"
            >
              {contest.admin_oversight ? 'Disable Admin Oversight' : 'Enable Admin Oversight'}
            </button>
          )}
        </div>

        {pendingInvitesForMe.length > 0 && (
          <div className="space-y-2 rounded-xl border border-[#0A13E6]/30 bg-[#EEF0FF] p-4">
            <h2 className="text-[13px] font-black text-[#111837]">Pending invitations for your account</h2>
            {pendingInvitesForMe.map((inv) => (
              <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                <span>
                  Invited as <strong>{inv.invite_role === 'judge' ? 'Judge' : 'Contestant'}</strong>
                  {inv.note ? ` · ${inv.note}` : ''}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      action(
                        { action: 'stage_respond_invite', invite_role: inv.invite_role, decision: 'accept' },
                        `Accepted ${inv.invite_role} invitation.`,
                      )
                    }
                    className="min-h-9 rounded-lg bg-[#0A13E6] px-3 font-bold text-white"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      action(
                        { action: 'stage_respond_invite', invite_role: inv.invite_role, decision: 'decline' },
                        'Declined invitation.',
                      )
                    }
                    className="min-h-9 rounded-lg border border-black/20 bg-white px-3 font-bold"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {canJoin && (
          <div className="space-y-2 rounded-xl border border-black/10 bg-[#F7F3EB] p-4">
            <h2 className="text-[13px] font-black">Join with your own Live stream</h2>
            <p className="text-[11px] text-black/60">
              Start broadcasting through ChombuTar Live first, then select your active stream. A fallback camera preview is not eligible.
            </p>
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="Your active Live stream"
                value={selectedStream}
                onChange={(event) => setSelectedStream(event.target.value)}
                className="min-h-11 flex-1 rounded-xl border border-black/20 bg-white px-3 text-[12px]"
              >
                <option value="">Select an active public stream</option>
                {streams.map((stream) => (
                  <option key={stream.id} value={stream.id}>
                    {stream.title}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={busy || !selectedStream}
                onClick={() => action({ action: 'stage_join', stream_id: selectedStream })}
                className="min-h-11 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white disabled:opacity-40"
              >
                Join Stage
              </button>
            </div>
            {!streams.length && (
              <Link to="/live" className="text-[12px] font-bold text-[#0A13E6] underline">
                Start your Live broadcast
              </Link>
            )}
          </div>
        )}
      </header>

      {notice && (
        <p role="status" className="rounded-xl bg-blue-50 p-3 text-[12px]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-[12px] text-red-700">
          {error}
        </p>
      )}

      {focusedEntrant && (
        <section className="space-y-3 rounded-2xl border border-[#0A13E6]/35 bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-[14px] font-black text-[#111837]">
              <Focus size={16} className="text-[#0A13E6]" />
              Participant Focus: @{focusedEntrant.username}
              {focusedCamera ? ` · ${focusedCamera.camera_label} (${focusedCamera.camera_angle})` : ''}
            </h2>
            {canManageFocus && (
              <button
                type="button"
                disabled={busy}
                onClick={() => action({ action: 'stage_focus', clear: true }, 'Participant focus cleared.')}
                className="min-h-9 rounded-lg border border-black/20 px-3 text-[12px] font-bold"
              >
                Clear focus
              </button>
            )}
          </div>
          {(() => {
            const mediaSource = focusedCamera?.hls_url || focusedEntrant.hls_url
            const isPlatform = (focusedCamera?.media_mode || focusedEntrant.media_mode) === 'platform'
            const activeStreamId = focusedCamera?.stream_id || focusedEntrant.stream_id
            if (isPlatform && activeStreamId && contest.status === 'live') {
              return (
                <div className="aspect-video overflow-hidden rounded-xl">
                  <PlatformLivePlayer id={activeStreamId} />
                </div>
              )
            }
            if (mediaSource && contest.status === 'live') {
              return <LiveVideo src={mediaSource} quality={quality} />
            }
            return (
              <p className="text-[12px] text-black/60">
                Spotlight locked on @{focusedEntrant.username}. Video activates while the stage round is live.
              </p>
            )
          })()}
        </section>
      )}

      {(is_host || (is_admin && contest.admin_oversight)) && ['registration', 'live'].includes(contest.status) && (
        <section className="space-y-3 rounded-2xl border border-black/10 bg-white p-5">
          <h2 className="flex items-center gap-2 text-[14px] font-black">
            <UserPlus size={16} /> Invitations (Entrants &amp; Eligible Judges)
          </h2>
          <div className="grid gap-3 sm:grid-cols-[1fr_160px_1fr_auto]">
            <input
              type="text"
              placeholder="Username (e.g. talent_two)"
              value={inviteForm.username}
              onChange={(e) => setInviteForm({ ...inviteForm, username: e.target.value })}
              className="h-10 rounded-xl border border-black/20 px-3 text-[12px]"
            />
            <select
              value={inviteForm.invite_role}
              onChange={(e) => setInviteForm({ ...inviteForm, invite_role: e.target.value })}
              className="h-10 rounded-xl border border-black/20 bg-white px-3 text-[12px]"
            >
              <option value="entrant">Invite as Entrant</option>
              <option value="judge">Invite as Judge</option>
            </select>
            <input
              type="text"
              placeholder="Optional note"
              maxLength={300}
              value={inviteForm.note}
              onChange={(e) => setInviteForm({ ...inviteForm, note: e.target.value })}
              className="h-10 rounded-xl border border-black/20 px-3 text-[12px]"
            />
            <button
              type="button"
              disabled={busy || inviteForm.username.trim().length < 3}
              onClick={() =>
                action(
                  { action: 'stage_invite', ...inviteForm },
                  `Invitation sent to @${inviteForm.username.replace(/^@/, '')}.`,
                )
              }
              className="min-h-10 whitespace-nowrap rounded-lg bg-[#0A13E6] px-4 text-[12px] font-bold text-white disabled:opacity-40"
            >
              Send invite
            </button>
          </div>
          {invitations.length > 0 && (
            <div className="divide-y divide-black/10 border-t border-black/10 pt-2 text-[12px]">
              {invitations.map((inv) => (
                <div key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span>
                    @{inv.invitee_username} · {inv.invite_role}
                    {inv.note ? ` · ${inv.note}` : ''}
                  </span>
                  <span className="font-bold capitalize text-black/70">{inv.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {is_entrant && ['registration', 'live'].includes(contest.status) && (
        <section className="space-y-3 rounded-2xl border border-black/10 bg-white p-5">
          <h2 className="flex items-center gap-2 text-[14px] font-black">
            <Camera size={16} /> Multi-Camera Setup
          </h2>
          <div className="grid gap-3 sm:grid-cols-[1fr_160px_1fr_auto]">
            <input
              type="text"
              placeholder="Camera label (e.g. Close-up Mic)"
              maxLength={80}
              value={cameraForm.camera_label}
              onChange={(e) => setCameraForm({ ...cameraForm, camera_label: e.target.value })}
              className="h-10 rounded-xl border border-black/20 px-3 text-[12px]"
            />
            <select
              value={cameraForm.camera_angle}
              onChange={(e) => setCameraForm({ ...cameraForm, camera_angle: e.target.value })}
              className="h-10 rounded-xl border border-black/20 bg-white px-3 text-[12px]"
            >
              <option value="main">Main</option>
              <option value="wide">Wide stage</option>
              <option value="closeup">Close-up</option>
              <option value="overhead">Overhead</option>
              <option value="instrument">Instrument</option>
              <option value="backstage">Backstage</option>
            </select>
            <select
              value={cameraForm.stream_id}
              onChange={(e) => setCameraForm({ ...cameraForm, stream_id: e.target.value })}
              className="h-10 rounded-xl border border-black/20 bg-white px-3 text-[12px]"
            >
              <option value="">Use entrant primary stream</option>
              {streams.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || cameraForm.camera_label.trim().length < 2}
              onClick={() =>
                action(
                  { action: 'stage_register_camera', ...cameraForm },
                  'Camera feed added to Stage.',
                )
              }
              className="min-h-10 whitespace-nowrap rounded-lg bg-[#0A13E6] px-4 text-[12px] font-bold text-white disabled:opacity-40"
            >
              Add camera
            </button>
          </div>
        </section>
      )}

      {isPhysical && judges.length > 0 && (
        <section className="space-y-2 rounded-2xl border border-black/10 bg-white p-4">
          <h2 className="flex items-center gap-2 text-[14px] font-black">
            <Gavel size={15} /> Eligible Judges ({judges.length}/3)
          </h2>
          <div className="flex flex-wrap gap-4 text-[12px] text-black/75">
            {judges.map((j) => (
              <div key={j.judge_id} className="flex items-center gap-2">
                <span>@{j.username}</span>
                {is_admin && ['registration', 'live'].includes(contest.status) && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      runOversight({ operation: 'remove_judge', judge_id: j.judge_id }, `Removed judge @${j.username}.`)
                    }
                    className="text-[11px] font-bold text-red-600 hover:underline"
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[16px] font-black">Competition stage &amp; leaderboard</h2>
          <label className="text-[11px] font-bold text-black/60">
            Playback quality
            <select
              value={quality}
              onChange={(event) => setQuality(event.target.value)}
              className="ml-2 min-h-9 rounded-xl border border-black/20 bg-white px-2"
            >
              <option value="data_saver">Data Saver</option>
              <option value="auto">Auto</option>
            </select>
          </label>
        </div>

        {isPhysical && contest.status === 'live' && !is_verified_viewer && !is_host && !is_entrant && !is_judge && (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-[12px] text-amber-900">
            Physical Stage viewer voting requires a verified account (NIN, verified Hat, verified business, or completed deal).
          </p>
        )}

        {contest.status === 'registration' && (
          <p className="rounded-xl border border-black/10 bg-white p-4 text-[12px] text-black/60">
            {isPhysical
              ? 'Contestants are joining. Physical Stage starts when at least two public streams are live and 3 eligible judges or Admin oversight are active.'
              : 'Contestants are joining. The host starts the round when at least two public Live streams are connected.'}
          </p>
        )}

        {!entrants.length && (
          <p className="rounded-xl border border-black/10 bg-white p-8 text-center text-[12px] text-black/50">
            No contestants have joined yet.
          </p>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          {entrants.map((entrant, index) => {
            const entrantCams = entrant.cameras || []
            const selectedCam =
              entrantCams.find((c) => `${entrant.talent_id}:${c.id}` === playKey) ||
              entrantCams.find((c) => c.is_primary) ||
              null
            const playingThis = playKey === entrant.stream_id || (selectedCam && playKey === `${entrant.talent_id}:${selectedCam.id}`)
            const streamMode = selectedCam?.media_mode ?? entrant.media_mode
            const hlsSrc = selectedCam?.hls_url ?? entrant.hls_url
            const streamTargetId = selectedCam?.stream_id ?? entrant.stream_id
            const draft = judgeScoreDrafts[entrant.talent_id] || { score: '85', note: '' }

            return (
              <article key={entrant.talent_id} className="overflow-hidden rounded-2xl border border-black/10 bg-white">
                {playingThis && (hlsSrc || streamMode === 'platform') && contest.status === 'live' ? (
                  streamMode === 'platform' ? (
                    <div className="aspect-video">
                      <PlatformLivePlayer id={streamTargetId} />
                    </div>
                  ) : (
                    <LiveVideo src={hlsSrc} quality={quality} />
                  )
                ) : (
                  <div className="flex aspect-video flex-col items-center justify-center gap-2 bg-[#101525] p-3 text-center text-white">
                    <Radio size={24} />
                    <span className="text-[12px] font-bold">
                      {entrant.stream_status === 'live' ? 'Stream available' : 'Stream offline'}
                    </span>
                    {(hlsSrc || streamMode === 'platform') && entrant.stream_status === 'live' && contest.status === 'live' && (
                      <button
                        type="button"
                        onClick={() => setPlayKey(selectedCam ? `${entrant.talent_id}:${selectedCam.id}` : entrant.stream_id)}
                        className="min-h-10 rounded-full border border-white/30 bg-white px-5 text-[12px] font-bold text-black"
                      >
                        Watch this contestant
                      </button>
                    )}
                  </div>
                )}

                <div className="space-y-3 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <UserIdentity user={entrant} />
                    <span className="text-[13px] font-black tabular-nums">#{index + 1}</span>
                  </div>
                  <p className="text-[12px] text-black/60">{entrant.live_title}</p>

                  {entrantCams.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="font-bold text-black/50">Cameras:</span>
                      {entrantCams.map((cam) => (
                        <button
                          key={cam.id}
                          type="button"
                          onClick={() => setPlayKey(`${entrant.talent_id}:${cam.id}`)}
                          className={`min-h-8 rounded-lg border px-2.5 font-semibold ${
                            playKey === `${entrant.talent_id}:${cam.id}` || cam.is_primary
                              ? 'border-[#0A13E6] bg-[#EEF0FF] text-[#0A13E6]'
                              : 'border-black/15 text-black/70'
                          }`}
                        >
                          {cam.camera_label} ({cam.camera_angle})
                        </button>
                      ))}
                    </div>
                  )}

                  {isPhysical ? (
                    <div className="grid grid-cols-3 gap-2 border-t border-black/10 pt-2 text-[11px] tabular-nums">
                      <div>
                        <span className="block text-black/50">Total</span>
                        <strong className="text-[14px] text-[#111837]">{entrant.weighted_score ?? 0}</strong>
                      </div>
                      <div>
                        <span className="block text-black/50">Judges (70%)</span>
                        <strong>{entrant.judge_weighted_score ?? 0}</strong>
                      </div>
                      <div>
                        <span className="block text-black/50">Verified Viewers (30%)</span>
                        <strong>
                          {entrant.viewer_weighted_score ?? 0} ({entrant.verified_votes ?? 0})
                        </strong>
                      </div>
                    </div>
                  ) : null}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[13px] font-black tabular-nums">
                      {entrant.votes} {Number(entrant.votes) === 1 ? 'vote' : 'votes'}
                    </span>
                    <div className="flex flex-wrap gap-2">
                      {canManageFocus && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            action(
                              {
                                action: 'stage_focus',
                                talent_id: entrant.talent_id,
                                camera_id: selectedCam?.id || undefined,
                              },
                              `Focused stage spotlight on @${entrant.username}.`,
                            )
                          }
                          className="min-h-9 rounded-lg border border-black/20 px-3 text-[11px] font-bold"
                        >
                          Focus
                        </button>
                      )}
                      <Link
                        to={'/live/stage/' + entrant.stream_id}
                        className="inline-flex min-h-9 items-center rounded-lg border border-black/20 px-3 text-[11px] font-bold"
                      >
                        Full Live
                      </Link>
                      {canVote && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => action({ action: 'stage_vote', talent_id: entrant.talent_id })}
                          className="min-h-9 rounded-lg bg-[#0A13E6] px-4 text-[11px] font-bold text-white disabled:opacity-40"
                        >
                          {isPhysical ? 'Verified Vote' : 'Vote'}
                        </button>
                      )}
                      {voted_for === entrant.talent_id && (
                        <span className="inline-flex items-center text-[11px] font-bold text-[#0A13E6]">Your vote</span>
                      )}
                    </div>
                  </div>

                  {is_judge && contest.status === 'live' && (
                    <div className="space-y-2 border-t border-black/10 pt-3">
                      <p className="text-[11px] font-bold text-[#111837]">Judge score (0–100 · 70% weight)</p>
                      <div className="flex flex-wrap gap-2">
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={draft.score}
                          onChange={(e) =>
                            setJudgeScoreDrafts({
                              ...judgeScoreDrafts,
                              [entrant.talent_id]: { ...draft, score: e.target.value },
                            })
                          }
                          className="h-9 w-20 rounded-lg border border-black/20 px-2 text-[12px] tabular-nums"
                        />
                        <input
                          type="text"
                          placeholder="Rubric note (optional)"
                          maxLength={300}
                          value={draft.note}
                          onChange={(e) =>
                            setJudgeScoreDrafts({
                              ...judgeScoreDrafts,
                              [entrant.talent_id]: { ...draft, note: e.target.value },
                            })
                          }
                          className="h-9 flex-1 rounded-lg border border-black/20 px-2 text-[12px]"
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            action(
                              {
                                action: 'stage_judge_score',
                                talent_id: entrant.talent_id,
                                score: Number(draft.score),
                                criteria_note: draft.note,
                              },
                              `Judge score recorded for @${entrant.username}.`,
                            )
                          }
                          className="min-h-9 rounded-lg bg-black px-3 text-[11px] font-bold text-white"
                        >
                          Submit score
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            )
          })}
        </div>

        {contest.status === 'completed' && entrants.length > 0 && (
          <p className="rounded-xl border border-black/10 bg-white p-4 text-[12px] font-bold">
            {isPhysical
              ? `Final Physical Stage standings recorded. Top weighted score: ${entrants[0].full_name || entrants[0].username} (${entrants[0].weighted_score} pts).`
              : `Final leaderboard recorded. Highest audience votes: ${entrants[0].full_name || entrants[0].username}${Number(entrants[0].votes) === Number(entrants[1]?.votes) ? ' (tied)' : ''}.`}
          </p>
        )}
      </section>

      <section className="space-y-3 rounded-2xl border border-black/10 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-black text-[#111837]">Sponsored Challenge Pool (20% / 24% / 56%)</h2>
          {sponsored?.challenge && (
            <span className="text-[11px] font-bold uppercase text-[#0A13E6]">
              {sponsored.challenge.status.replace(/_/g, ' ')}
            </span>
          )}
        </div>

        {sponsored?.challenge ? (
          <div className="space-y-3 text-[12px]">
            <p className="text-black/70">
              Sponsored by @{sponsored.challenge.sponsor_username} · Mode:{' '}
              <strong>{sponsored.challenge.challenge_mode === 'one_v_one' ? '1v1 (Winner takes 56% pool)' : 'Multi-participant disclosed split'}</strong>
            </p>
            <div className="grid gap-2 sm:grid-cols-4 tabular-nums">
              <div className="rounded-xl bg-[#F8F9FC] p-3">
                <p className="text-[11px] text-black/55">Total Pool</p>
                <p className="font-black text-[#111837]">₦{Number(sponsored.challenge.total_pool_naira).toLocaleString()}</p>
              </div>
              <div className="rounded-xl bg-[#F8F9FC] p-3">
                <p className="text-[11px] text-black/55">Platform (20%)</p>
                <p className="font-black text-[#111837]">₦{Number(sponsored.challenge.platform_share_naira).toLocaleString()}</p>
              </div>
              <div className="rounded-xl bg-[#F8F9FC] p-3">
                <p className="text-[11px] text-black/55">Onlookers (24%)</p>
                <p className="font-black text-[#111837]">₦{Number(sponsored.challenge.onlooker_pool_naira).toLocaleString()}</p>
              </div>
              <div className="rounded-xl bg-[#F8F9FC] p-3">
                <p className="text-[11px] text-black/55">Participants (56%)</p>
                <p className="font-black text-[#0A13E6]">₦{Number(sponsored.challenge.participant_pool_naira).toLocaleString()}</p>
              </div>
            </div>

            {sponsored.challenge.blocked_reason && (
              <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 font-semibold text-amber-900">
                {sponsored.challenge.blocked_reason}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {is_entrant && !sponsored.viewer_accepted && ['disclosed', 'active'].includes(sponsored.challenge.status) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true); setError(''); setNotice('')
                    try {
                      await api.sponsorAction({ action: 'sponsor_accept_split', sponsored_id: sponsored.challenge.id })
                      setNotice('You accepted the disclosed 20/24/56 sponsor split.')
                      await load()
                    } catch (err) { setError(err.message || 'Could not accept split.') }
                    finally { setBusy(false) }
                  }}
                  className="min-h-10 rounded-xl bg-[#0A13E6] px-4 text-[12px] font-bold text-white"
                >
                  Accept 20/24/56 Sponsor Split
                </button>
              )}
              {(is_host || is_admin || sponsored.challenge.sponsor_id === user?.id) &&
                ['completed', 'cancelled'].includes(contest.status) &&
                sponsored.challenge.status !== 'settled' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true); setError(''); setNotice('')
                      try {
                        const res = await api.sponsorAction({ action: 'sponsor_settle', sponsored_id: sponsored.challenge.id })
                        setNotice(res.blocked ? res.blocked_reason : 'Sponsored challenge settled.')
                        await load()
                      } catch (err) { setError(err.message || 'Settlement failed.') }
                      finally { setBusy(false) }
                    }}
                    className="min-h-10 rounded-xl bg-[#111837] px-4 text-[12px] font-bold text-white"
                  >
                    Settle Sponsor Pools
                  </button>
              )}
            </div>
          </div>
        ) : contest.status === 'registration' ? (
          <div className="space-y-3 text-[12px]">
            <p className="text-black/65">
              Fund a sponsor pool from your wallet: 20% Platform · 24% Onlookers (pending owner policy approval) · 56% Participant Pool.
            </p>
            <div className="grid gap-2 sm:grid-cols-3">
              <select
                value={sponsorForm.challenge_mode}
                onChange={(e) => setSponsorForm({ ...sponsorForm, challenge_mode: e.target.value })}
                className="h-10 rounded-xl border border-black/20 bg-white px-3"
              >
                <option value="multi_participant">Multi-participant (disclosed split)</option>
                <option value="one_v_one">1v1 (Winner takes 56%)</option>
              </select>
              <input
                type="number"
                min={500}
                value={sponsorForm.total_pool_naira}
                onChange={(e) => setSponsorForm({ ...sponsorForm, total_pool_naira: e.target.value })}
                className="h-10 rounded-xl border border-black/20 px-3 tabular-nums"
              />
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setBusy(true); setError(''); setNotice('')
                  try {
                    await api.sponsorAction({
                      action: 'sponsor_create',
                      competition_id: id,
                      challenge_mode: sponsorForm.challenge_mode,
                      total_pool_naira: Number(sponsorForm.total_pool_naira),
                    })
                    setNotice('Sponsor pool funded and 20/24/56 split disclosed.')
                    await load()
                  } catch (err) { setError(err.message || 'Could not fund sponsor pool.') }
                  finally { setBusy(false) }
                }}
                className="min-h-10 rounded-xl bg-[#0A13E6] px-4 font-bold text-white disabled:opacity-40"
              >
                Fund Sponsor Pool
              </button>
            </div>
          </div>
        ) : (
          <p className="text-[12px] text-black/55">No sponsorship attached to this competition.</p>
        )}
      </section>

      <p className="flex items-center gap-2 text-[11px] text-black/45">
        <Wifi size={13} /> Only one video plays at a time to reduce data use. Public chat is disabled on Stage rounds.
      </p>
    </main>
  )
}
