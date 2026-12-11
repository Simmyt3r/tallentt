import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Gamepad2, Plus, Radio, Trophy, Users, X } from 'lucide-react'
import CompactPageHeader from '../../components/CompactPageHeader.jsx'
import { api } from '../../lib/api.js'
import { useAuth } from '../../context/AuthContext.jsx'

const CATEGORIES = ['Music', 'Dance', 'Comedy', 'Fashion', 'Acting', 'Modeling', 'Art & Design', 'Content Creation', 'Sports', 'Other']

export default function StageCompetitions({
  embedded = false,
  onOpenGameChallenge = null,
  onClosePopup = null,
}) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const titleInputRef = useRef(null)
  const formSectionRef = useRef(null)
  const [items, setItems] = useState([])
  const [myInvitations, setMyInvitations] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState('')
  const [creating, setCreating] = useState(false)
  const [form, setForm] = useState({
    title: '',
    category: 'Music',
    description: '',
    max_contestants: 4,
    stage_type: 'live',
    invite_only: false,
  })
  const canHost = ['talent', 'dual'].includes(user?.role)

  async function refresh() {
    try {
      const result = await api.getStageCompetitions()
      setItems(result.competitions || [])
      setMyInvitations(result.my_invitations || [])
      setError('')
    } catch (err) {
      setError(err.message || 'Stage Competitions are unavailable.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    refresh()
  }, [])

  function handleClosePage() {
    if (onClosePopup) {
      onClosePopup()
      return
    }
    if (window.history.length > 1) navigate(-1)
    else navigate('/live')
  }

  function handleOpenGameChallenge() {
    if (onOpenGameChallenge) {
      onOpenGameChallenge()
      return
    }
    navigate('/stage/games')
  }

  function handleCreateChallengeClick() {
    setNotice('')
    if (!canHost) {
      setNotice('Switch to a Talent or Dual account to host a New stage challenge.')
      return
    }
    formSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    setTimeout(() => titleInputRef.current?.focus(), 120)
  }

  async function create(event) {
    event.preventDefault()
    if (creating) return
    setCreating(true)
    setError('')
    try {
      const result = await api.stageAction({ action: 'stage_create', ...form })
      navigate('/live/competitions/' + result.id)
    } catch (err) {
      setError(err.message || 'Could not create challenge.')
    } finally {
      setCreating(false)
    }
  }

  async function respondInvite(invite, decision) {
    if (busyId) return
    setBusyId(invite.id)
    setError('')
    try {
      await api.stageAction({
        action: 'stage_respond_invite',
        competition_id: invite.competition_id,
        invite_role: invite.invite_role,
        decision,
      })
      await refresh()
      if (decision === 'accept') {
        navigate('/live/competitions/' + invite.competition_id)
      }
    } catch (err) {
      setError(err.message || 'Could not update Stage invitation.')
    } finally {
      setBusyId('')
    }
  }

  return (
    <main className={embedded ? 'space-y-5' : 'mx-auto max-w-[960px] space-y-5 pb-10'}>
      {!embedded && (
        <CompactPageHeader
          title="Stage Challenge"
          icon={Trophy}
          showSearch={false}
          rightSlot={
            <button
              type="button"
              onClick={handleClosePage}
              aria-label="Close Stage Challenge"
              title="Close"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-black/15 bg-white text-black hover:border-black hover:bg-black hover:text-white transition-colors"
            >
              <X size={17} />
            </button>
          }
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <button
          type="button"
          onClick={handleOpenGameChallenge}
          className="flex items-center justify-between gap-3 rounded-2xl border-[1.5px] border-black bg-white p-4 text-left hover:border-[#0A13E6] hover:bg-[#EEF1FF]/40 transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#EEF1FF] text-[#0A13E6]">
              <Gamepad2 size={20} />
            </span>
            <div className="min-w-0">
              <p className="text-[14px] font-black text-[#111837]">Game challenge</p>
              <p className="text-[12px] text-black/60 truncate">Chess, Draughts &amp; skill matches</p>
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={handleCreateChallengeClick}
          className="flex items-center justify-between gap-3 rounded-2xl border-[1.5px] border-black bg-[#0A13E6] p-4 text-left text-white hover:bg-[#0810C7] transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/15 text-white">
              <Plus size={20} />
            </span>
            <div className="min-w-0">
              <p className="text-[14px] font-black">Create challenge</p>
              <p className="text-[12px] text-white/80 truncate">Start a live or physical Stage challenge</p>
            </div>
          </div>
        </button>
      </div>

      {notice && (
        <p role="status" className="rounded-xl border border-[#0A13E6]/25 bg-[#EEF1FF] p-3 text-[12px] font-semibold text-[#0A13E6]">
          {notice}
        </p>
      )}

      {myInvitations.length > 0 && (
        <section className="space-y-3 rounded-2xl border border-[#0A13E6]/25 bg-white p-5">
          <h2 className="text-[15px] font-black">Your pending Stage invitations</h2>
          <div className="divide-y divide-black/10">
            {myInvitations.map((invite) => (
              <div key={invite.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0 space-y-1">
                  <Link
                    to={'/live/competitions/' + invite.competition_id}
                    className="text-[14px] font-bold text-[#111837] hover:text-[#0A13E6]"
                  >
                    {invite.competition_title}
                  </Link>
                  <p className="text-[12px] text-black/60">
                    Role: {invite.invite_role === 'judge' ? 'Judge' : 'Contestant'} · Invited by @{invite.invited_by_username}
                    {invite.note ? ` · ${invite.note}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    disabled={busyId === invite.id}
                    onClick={() => respondInvite(invite, 'accept')}
                    className="min-h-10 whitespace-nowrap rounded-lg bg-[#0A13E6] px-4 text-[12px] font-bold text-white disabled:opacity-40"
                  >
                    Accept
                  </button>
                  <button
                    type="button"
                    disabled={busyId === invite.id}
                    onClick={() => respondInvite(invite, 'decline')}
                    className="min-h-10 whitespace-nowrap rounded-lg border border-black/20 bg-white px-4 text-[12px] font-bold text-black disabled:opacity-40"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {canHost && (
        <form ref={formSectionRef} id="new-stage-challenge-form" onSubmit={create} className="space-y-3 rounded-2xl border border-black/10 bg-white p-5">
          <h2 className="text-[15px] font-black">New stage challenge</h2>
          <label className="block space-y-1 text-[12px] font-bold">
            Title
            <input
              ref={titleInputRef}
              required
              minLength={5}
              maxLength={120}
              placeholder="Friday Music Showdown"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              className="mt-1 h-11 w-full rounded-xl border border-black/20 px-3 font-normal"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-[12px] font-bold">
              Format
              <select
                value={form.stage_type}
                onChange={(event) => setForm({ ...form, stage_type: event.target.value })}
                className="mt-1 h-11 w-full rounded-xl border border-black/20 bg-white px-3"
              >
                <option value="live">Live Stage (Audience votes)</option>
                <option value="physical">Physical Stage (70% Judges · 30% Verified Viewers)</option>
              </select>
            </label>
            <label className="text-[12px] font-bold">
              Category
              <select
                value={form.category}
                onChange={(event) => setForm({ ...form, category: event.target.value })}
                className="mt-1 h-11 w-full rounded-xl border border-black/20 bg-white px-3"
              >
                {CATEGORIES.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <label className="text-[12px] font-bold">
              Contestants
              <select
                value={form.max_contestants}
                onChange={(event) => setForm({ ...form, max_contestants: Number(event.target.value) })}
                className="mt-1 h-11 w-full rounded-xl border border-black/20 bg-white px-3"
              >
                {[2, 3, 4, 5, 6].map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2.5 text-[12px] font-semibold text-black/75">
            <input
              type="checkbox"
              checked={form.invite_only}
              onChange={(event) => setForm({ ...form, invite_only: event.target.checked })}
              className="h-4 w-4 rounded border-black/30"
            />
            Invite-only contestant entry (entrants must accept a host invitation first)
          </label>
          <label className="block space-y-1 text-[12px] font-bold">
            Rules and instructions (optional)
            <textarea
              maxLength={500}
              rows={2}
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              className="mt-1 w-full rounded-xl border border-black/20 px-3 py-2 font-normal"
            />
          </label>
          <button
            type="submit"
            disabled={creating || form.title.trim().length < 5}
            className="min-h-11 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-40"
          >
            {creating ? 'Creating…' : 'Create Stage challenge'}
          </button>
        </form>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-black">Stage competitions</h2>
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              refresh()
            }}
            className="min-h-10 rounded-full border border-black/20 bg-white px-4 text-[12px] font-bold"
          >
            Refresh
          </button>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-red-50 p-4 text-[12px] text-red-700">
            {error}
          </p>
        )}
        {loading && (
          <p role="status" className="py-6 text-[12px] text-black/50">
            Loading Stage competitions…
          </p>
        )}
        {!loading && !error && !items.length && (
          <p className="rounded-xl border border-black/10 bg-white p-6 text-[12px] text-black/50">
            No Stage competitions yet.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {items.map((item) => (
            <Link
              key={item.id}
              to={'/live/competitions/' + item.id}
              className="block space-y-2.5 rounded-2xl border border-black/10 bg-white p-4 hover:border-[#0A13E6]"
            >
              <div className="flex items-center justify-between gap-2 text-[12px] text-black/55">
                <span>
                  {item.stage_type === 'physical' ? 'Physical Stage' : 'Live Stage'} · {item.category}
                  {item.invite_only ? ' · Invite only' : ''}
                </span>
                <span className="font-bold text-[#111837]">
                  {item.status === 'live' ? 'Live' : item.status === 'registration' ? 'Registration open' : 'Completed'}
                </span>
              </div>
              <h3 className="text-[16px] font-black text-[#111837]">{item.title}</h3>
              <p className="line-clamp-2 text-[12px] text-black/60">
                {item.description ||
                  (item.stage_type === 'physical'
                    ? 'Multi-camera physical performance judged 70% by judges and 30% by verified viewers. No public chat.'
                    : 'Talents compete live. Audience votes decide the leaderboard.')}
              </p>
              <div className="flex flex-wrap items-center gap-4 text-[12px] font-semibold tabular-nums text-black/65">
                <span className="flex items-center gap-1">
                  <Users size={13} />
                  {item.participants}/{item.max_contestants} talents
                </span>
                <span className="flex items-center gap-1">
                  <Radio size={13} />
                  {item.votes} votes
                </span>
                {item.stage_type === 'physical' && (
                  <span>{item.judges_count || 0}/3 judges{item.admin_oversight ? ' · Admin oversight' : ''}</span>
                )}
              </div>
              <p className="text-[12px] text-black/50">Hosted by @{item.host_username}</p>
            </Link>
          ))}
        </div>
      </section>
    </main>
  )
}
