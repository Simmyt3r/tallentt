// Path: src/pages/Live/StageGames.jsx
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Crown, Flag, Gamepad2, Handshake, ShieldCheck, Timer, X } from 'lucide-react'
import CompactPageHeader from '../../components/CompactPageHeader.jsx'
import { api } from '../../lib/api.js'
import { useAuth } from '../../context/AuthContext.jsx'

const FILES = 'abcdefgh'
const CHESS_GLYPHS = {
  K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘', P: '♙',
  k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟',
}

function squareAt(r, c) {
  return `${FILES[c]}${8 - r}`
}

function formatDuration(ms) {
  if (ms <= 0) return '0s'
  const s = Math.ceil(ms / 1000)
  return `${s}s`
}

function statusLabel(status, reason) {
  const base =
    status === 'waiting'
      ? 'Waiting for opponent'
      : status === 'active'
        ? 'Live match'
        : status === 'completed'
          ? 'Completed'
          : status === 'draw'
            ? 'Draw'
            : status === 'forfeited'
              ? 'Forfeited'
              : 'Cancelled'
  if (!reason) return base
  return `${base} · ${reason.replace(/_/g, ' ')}`
}

export default function StageGames({
  embedded = false,
  onBackToChallenges = null,
  onClosePopup = null,
}) {
  const { matchId } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()

  const [catalog, setCatalog] = useState([])
  const [matches, setMatches] = useState([])
  const [detail, setDetail] = useState(null)
  const [selectedSquare, setSelectedSquare] = useState(null)
  const [promotion, setPromotion] = useState('q')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const [createForm, setCreateForm] = useState({
    game_code: 'chess',
    opponent_username: '',
    disconnect_grace_seconds: 60,
  })
  const [licenseForm, setLicenseForm] = useState({
    game_code: '',
    display_name: '',
    provider_name: '',
    license_reference: '',
  })
  const [nowTick, setNowTick] = useState(Date.now())

  const loadLobby = useCallback(async () => {
    try {
      const data = await api.getStageGames()
      setCatalog(data.catalog || [])
      setMatches(data.matches || [])
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load Stage Game Challenges.')
    } finally {
      setLoading(false)
    }
  }, [])

  const loadMatch = useCallback(async () => {
    if (!matchId) {
      setDetail(null)
      return
    }
    try {
      const data = await api.getStageGameMatch(matchId)
      setDetail(data)
      setSelectedSquare(null)
      setError('')
    } catch (err) {
      setError(err.message || 'Could not load game match.')
    } finally {
      setLoading(false)
    }
  }, [matchId])

  useEffect(() => {
    setLoading(true)
    if (matchId) loadMatch()
    else loadLobby()
  }, [matchId, loadLobby, loadMatch])

  useEffect(() => {
    if (!matchId) return undefined
    const timer = setInterval(() => setNowTick(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [matchId])

  // Authoritative presence heartbeat when actively seated in an ongoing match.
  useEffect(() => {
    if (!matchId || !detail?.match || detail.match.status !== 'active' || !detail.player_color) return undefined
    const pulse = () => api.gameAction({ action: 'game_heartbeat', match_id: matchId }).catch(() => {})
    const poll = () => loadMatch()
    const beatTimer = setInterval(pulse, 15000)
    const syncTimer = setInterval(poll, 5000)
    return () => {
      clearInterval(beatTimer)
      clearInterval(syncTimer)
    }
  }, [matchId, detail?.match?.status, detail?.player_color, loadMatch])

  async function createMatch(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const created = await api.gameAction({
        action: 'game_create',
        game_code: createForm.game_code,
        opponent_username: createForm.opponent_username.trim() || undefined,
        disconnect_grace_seconds: Number(createForm.disconnect_grace_seconds),
      })
      navigate(`/stage/games/${created.id}`)
    } catch (err) {
      setError(err.message || 'Could not create game match.')
    } finally {
      setBusy(false)
    }
  }

  async function runMatchAction(payload, message = '') {
    if (busy || !matchId) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api.gameAction({ match_id: matchId, ...payload })
      if (message) setNotice(message)
      await loadMatch()
    } catch (err) {
      setError(err.message || 'Action failed.')
    } finally {
      setBusy(false)
    }
  }

  async function submitLicenseOp(operation, targetCode = null) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await api.adminGameLicensing({
        operation,
        game_code: targetCode || licenseForm.game_code,
        display_name: licenseForm.display_name,
        provider_name: licenseForm.provider_name,
        license_reference: licenseForm.license_reference,
      })
      setNotice(`Licensing action (${operation.replace(/_/g, ' ')}) applied cleanly.`)
      await loadLobby()
    } catch (err) {
      setError(err.message || 'Licensing update failed.')
    } finally {
      setBusy(false)
    }
  }

  const legalDestinations = useMemo(() => {
    if (!selectedSquare || !detail?.legal_moves?.length) return new Map()
    const map = new Map()
    for (const m of detail.legal_moves) {
      if (m.from === selectedSquare) map.set(m.to, m)
    }
    return map
  }, [selectedSquare, detail?.legal_moves])

  function handleClosePage() {
    if (onClosePopup) {
      onClosePopup()
      return
    }
    if (window.history.length > 1) navigate(-1)
    else navigate('/live/competitions')
  }

  if (matchId) {
    const match = detail?.match
    const moves = detail?.moves || []
    const playerColor = detail?.player_color
    const myTurn = Boolean(match && match.status === 'active' && playerColor && match.turn_color === playerColor)
    const flipped = playerColor === 'b'
    const rowOrder = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7]
    const colOrder = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7]
    const disconnectRemainingMs =
      match?.disconnect_deadline_at ? new Date(match.disconnect_deadline_at).getTime() - nowTick : 0

    return (
      <main className="mx-auto max-w-[980px] space-y-5 pb-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link to="/stage/games" className="text-[12px] font-semibold text-[#0A13E6]">
            ← Game Challenge
          </Link>
          <div className="flex items-center gap-3">
            <span className="text-[12px] font-bold text-[#111837]">
              {match ? `${match.game_name} · ${statusLabel(match.status, match.result_reason)}` : 'Match'}
            </span>
            <button
              type="button"
              onClick={handleClosePage}
              aria-label="Close match"
              title="Close"
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-black/15 bg-white text-black hover:border-black hover:bg-black hover:text-white transition-colors"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {error && <p role="alert" className="rounded-xl bg-red-50 p-3.5 text-[12px] text-red-700">{error}</p>}
        {notice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3.5 text-[12px] text-[#0A13E6]">{notice}</p>}

        {loading && !match && <p className="py-8 text-[13px] text-black/50">Loading match board…</p>}

        {match && (
          <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
            <section className="space-y-4 rounded-2xl border border-black/10 bg-white p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                <div className="font-bold text-[#111837]">
                  White: @{match.white_username}
                  <span className="mx-2 text-black/30">vs</span>
                  Black: {match.black_username ? `@${match.black_username}` : 'Open seat'}
                </div>
                <div className="text-[12px] font-semibold tabular-nums text-black/65">
                  Moves: {match.move_count} · {match.status === 'active' ? (match.turn_color === 'w' ? 'White to move' : 'Black to move') : match.winner_username ? `Winner: @${match.winner_username}` : 'Closed'}
                </div>
              </div>

              {match.state_json?.mustContinueFrom && myTurn && (
                <p className="rounded-lg bg-[#EEF1FF] px-3 py-2 text-[12px] font-bold text-[#0A13E6]">
                  Multi-jump required: continue capturing from {match.state_json.mustContinueFrom}.
                </p>
              )}

              {match.game_code === 'chess' && myTurn && (
                <div className="flex items-center gap-2 text-[12px]">
                  <span className="font-semibold text-black/60">Pawn promotion:</span>
                  {['q', 'r', 'b', 'n'].map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPromotion(p)}
                      className={`h-8 w-8 rounded-lg border text-[13px] font-bold ${
                        promotion === p ? 'border-[#0A13E6] bg-[#0A13E6] text-white' : 'border-black/15 bg-white text-[#111837]'
                      }`}
                    >
                      {p.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}

              {/* Authoritative 8x8 Board */}
              <div className="mx-auto aspect-square w-full max-w-[460px] overflow-hidden rounded-xl border-2 border-[#111837] shadow-sm">
                <div className="grid h-full w-full grid-cols-8 grid-rows-8">
                  {rowOrder.map((r) =>
                    colOrder.map((c) => {
                      const sq = squareAt(r, c)
                      const piece = match.state_json?.board?.[r]?.[c] || null
                      const isDark = (r + c) % 2 === 1
                      const isSelected = selectedSquare === sq
                      const legalMove = legalDestinations.get(sq)
                      const isOwnPiece =
                        piece &&
                        ((playerColor === 'w' && (piece === 'w' || piece === 'W' || piece === piece.toUpperCase())) ||
                          (playerColor === 'b' && (piece === 'b' || piece === 'B' || (match.game_code === 'chess' && piece === piece.toLowerCase()))))

                      return (
                        <button
                          key={sq}
                          type="button"
                          aria-label={`Square ${sq}${piece ? ` ${piece}` : ''}`}
                          onClick={() => {
                            if (!myTurn || busy) return
                            if (legalMove) {
                              runMatchAction({
                                action: 'game_move',
                                from: selectedSquare,
                                to: sq,
                                ...(legalMove.promotion ? { promotion } : {}),
                              })
                              setSelectedSquare(null)
                              return
                            }
                            if (isOwnPiece) {
                              setSelectedSquare(sq === selectedSquare ? null : sq)
                            } else {
                              setSelectedSquare(null)
                            }
                          }}
                          className={`relative flex items-center justify-center select-none transition-colors ${
                            isSelected
                              ? 'bg-[#FFE58F]'
                              : isDark
                                ? 'bg-[#3C4B7A]'
                                : 'bg-[#EEF1F8]'
                          }`}
                        >
                          {match.game_code === 'chess' && piece && (
                            <span
                              className={`text-[clamp(22px,4.5vw,34px)] leading-none ${
                                piece === piece.toUpperCase() ? 'text-white drop-shadow-[0_1px_2px_rgba(17,24,55,0.85)]' : 'text-[#0B1024]'
                              }`}
                            >
                              {CHESS_GLYPHS[piece]}
                            </span>
                          )}
                          {match.game_code === 'draughts' && piece && (
                            <span
                              className={`flex h-[68%] w-[68%] items-center justify-center rounded-full border-2 shadow-sm ${
                                piece.toLowerCase() === 'w'
                                  ? 'border-[#D1D5DB] bg-white text-[#111837]'
                                  : 'border-[#0B1024] bg-[#141B38] text-[#FBBF24]'
                              }`}
                            >
                              {(piece === 'W' || piece === 'B') && <Crown size={14} />}
                            </span>
                          )}
                          {legalMove && !piece && (
                            <span className="h-3 w-3 rounded-full bg-[#0A13E6]/75" />
                          )}
                          {legalMove && piece && (
                            <span className="pointer-events-none absolute inset-1 rounded-full border-2 border-[#F59E0B]" />
                          )}
                          {c === colOrder[0] && (
                            <span className={`absolute top-0.5 left-1 text-[9px] font-bold ${isDark ? 'text-white/55' : 'text-black/40'}`}>
                              {8 - r}
                            </span>
                          )}
                          {r === rowOrder[7] && (
                            <span className={`absolute right-1 bottom-0.5 text-[9px] font-bold ${isDark ? 'text-white/55' : 'text-black/40'}`}>
                              {FILES[c]}
                            </span>
                          )}
                        </button>
                      )
                    }),
                  )}
                </div>
              </div>
            </section>

            <aside className="space-y-4">
              <div className="space-y-3 rounded-2xl border border-black/10 bg-white p-4">
                <h2 className="text-[14px] font-black text-[#111837]">Match Controls</h2>
                <p className="text-[12px] text-black/60">
                  Authoritative rule engine enabled. Public chat is disabled during Stage game challenges.
                </p>

                {match.status === 'waiting' && match.white_player_id !== user?.id && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runMatchAction({ action: 'game_join' }, 'You joined as Black. Match is active.')}
                    className="min-h-10 w-full rounded-xl bg-[#0A13E6] px-4 text-[12px] font-bold text-white"
                  >
                    Join as Black
                  </button>
                )}

                {match.status === 'waiting' && match.creator_id === user?.id && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runMatchAction({ action: 'game_cancel' }, 'Match cancelled.')}
                    className="min-h-10 w-full rounded-xl border border-black/20 px-4 text-[12px] font-bold text-[#111837]"
                  >
                    Cancel challenge
                  </button>
                )}

                {match.status === 'active' && playerColor && (
                  <div className="space-y-2">
                    {match.draw_offered_by && match.draw_offered_by !== user?.id ? (
                      <div className="space-y-2 rounded-xl border border-[#0A13E6]/30 bg-[#EEF1FF] p-3">
                        <p className="text-[12px] font-bold text-[#111837]">Opponent offered a draw</p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => runMatchAction({ action: 'game_accept_draw' }, 'Match drawn by agreement.')}
                            className="min-h-9 rounded-lg bg-[#0A13E6] text-[12px] font-bold text-white"
                          >
                            Accept draw
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => runMatchAction({ action: 'game_decline_draw' })}
                            className="min-h-9 rounded-lg border border-black/20 bg-white text-[12px] font-bold"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={busy || match.draw_offered_by === user?.id}
                        onClick={() => runMatchAction({ action: 'game_offer_draw' }, 'Draw offer sent.')}
                        className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-black/20 px-3 text-[12px] font-bold text-[#111837] disabled:opacity-50"
                      >
                        <Handshake size={14} />
                        {match.draw_offered_by === user?.id ? 'Draw offer pending' : 'Offer draw'}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runMatchAction({ action: 'game_resign' }, 'Match resigned.')}
                      className="flex min-h-10 w-full items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3 text-[12px] font-bold text-red-700"
                    >
                      <Flag size={14} />
                      Resign match
                    </button>

                    <div className="space-y-2 border-t border-black/10 pt-3">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-black/60">
                        <span className="flex items-center gap-1"><Timer size={12} /> Disconnect grace</span>
                        <span className="tabular-nums">{match.disconnect_grace_seconds}s</span>
                      </div>

                      {match.disconnected_player_id ? (
                        <div className="space-y-2 rounded-xl bg-amber-50 p-2.5 text-[11px] text-amber-900">
                          <p className="font-bold">
                            {match.disconnected_player_id === user?.id
                              ? 'Your connection marked disconnected'
                              : `Opponent disconnected · ${formatDuration(disconnectRemainingMs)} left`}
                          </p>
                          {match.disconnected_player_id === user?.id ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => runMatchAction({ action: 'game_heartbeat' }, 'Connection restored.')}
                              className="min-h-9 w-full rounded-lg bg-[#0A13E6] text-[12px] font-bold text-white"
                            >
                              Reconnect heartbeat
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={busy || disconnectRemainingMs > 0}
                              onClick={() => runMatchAction({ action: 'game_claim_disconnect_forfeit' }, 'Forfeit claimed.')}
                              className="min-h-9 w-full rounded-lg bg-[#111837] text-[12px] font-bold text-white disabled:opacity-40"
                            >
                              Claim timeout forfeit
                            </button>
                          )}
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => runMatchAction({ action: 'game_report_disconnect' })}
                          className="min-h-9 w-full rounded-lg border border-black/15 px-3 text-[11px] font-semibold text-black/70"
                        >
                          Report silent disconnect
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-2xl border border-black/10 bg-white p-4">
                <h3 className="text-[13px] font-black text-[#111837]">Move log</h3>
                {moves.length === 0 ? (
                  <p className="text-[12px] text-black/50">No moves played yet.</p>
                ) : (
                  <ol className="max-h-60 space-y-1 overflow-y-auto text-[12px] tabular-nums">
                    {moves.map((mv) => (
                      <li key={mv.move_number} className="flex items-center justify-between border-b border-black/5 py-1">
                        <span className="font-bold text-[#111837]">{mv.move_number}. {mv.move_notation}</span>
                        <span className="text-black/55">@{mv.username}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </aside>
          </div>
        )}
      </main>
    )
  }

  return (
    <main className={embedded ? 'space-y-5' : 'mx-auto max-w-[980px] space-y-5 pb-10'}>
      {!embedded && (
        <CompactPageHeader
          title="Game Challenge"
          icon={Gamepad2}
          showSearch={false}
          rightSlot={
            <button
              type="button"
              onClick={handleClosePage}
              aria-label="Close Game Challenge"
              title="Close"
              className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-black/15 bg-white text-black hover:border-black hover:bg-black hover:text-white transition-colors"
            >
              <X size={17} />
            </button>
          }
        />
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 text-[12px] font-semibold">
        {onBackToChallenges ? (
          <button type="button" onClick={onBackToChallenges} className="text-[#0A13E6] hover:underline">
            ← Stage Challenge
          </button>
        ) : (
          <Link to="/live/competitions" className="text-[#0A13E6] hover:underline">
            ← Stage Challenge
          </Link>
        )}
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3.5 text-[12px] text-red-700">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-[#EEF1FF] p-3.5 text-[12px] text-[#0A13E6]">{notice}</p>}

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {catalog.map((game) => (
          <div key={game.game_code} className="flex flex-col justify-between space-y-2 rounded-2xl border border-black/10 bg-white p-4">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-[11px] font-bold">
                <span className="text-black/55">
                  {game.scope_stage === 'active_phase1'
                    ? 'Active'
                    : game.scope_stage === 'structured_phase2'
                      ? 'Phase 2 Scope'
                      : 'Third-Party'}
                </span>
                <span className={game.playable ? 'text-[#0A13E6]' : 'text-black/45'}>
                  {game.playable ? 'Playable' : game.license_status === 'verified' ? 'Licensed' : 'Locked'}
                </span>
              </div>
              <h2 className="text-[15px] font-black text-[#111837]">{game.display_name}</h2>
              <p className="text-[12px] text-black/60">
                {game.scope_stage === 'active_phase1'
                  ? 'Authoritative rule validation, tie detection, and disconnect grace enforcement.'
                  : game.scope_stage === 'structured_phase2'
                    ? 'Catalog scope reserved cleanly behind active Chess & Draughts rollout.'
                    : `Provider: ${game.provider_name || 'Unregistered'} · License: ${game.license_status}`}
              </p>
            </div>
            {game.playable && (
              <button
                type="button"
                onClick={() => setCreateForm((f) => ({ ...f, game_code: game.game_code }))}
                className="min-h-9 rounded-lg border border-[#0A13E6]/30 text-[12px] font-bold text-[#0A13E6] hover:bg-[#EEF1FF]"
              >
                Select {game.display_name}
              </button>
            )}
          </div>
        ))}
      </section>

      <form onSubmit={createMatch} className="space-y-3 rounded-2xl border border-black/10 bg-white p-5">
        <h2 className="text-[15px] font-black text-[#111837]">Start a Game Challenge</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-[12px] font-bold">
            Game
            <select
              value={createForm.game_code}
              onChange={(e) => setCreateForm({ ...createForm, game_code: e.target.value })}
              className="mt-1 h-11 w-full rounded-xl border border-black/20 bg-white px-3"
            >
              <option value="chess">Chess</option>
              <option value="draughts">Draughts (Checkers)</option>
            </select>
          </label>
          <label className="text-[12px] font-bold">
            Opponent @username (optional)
            <input
              value={createForm.opponent_username}
              onChange={(e) => setCreateForm({ ...createForm, opponent_username: e.target.value })}
              placeholder="Open seat if blank"
              className="mt-1 h-11 w-full rounded-xl border border-black/20 px-3 font-normal"
            />
          </label>
          <label className="text-[12px] font-bold">
            Disconnect grace (15–300s)
            <input
              type="number"
              min={15}
              max={300}
              value={createForm.disconnect_grace_seconds}
              onChange={(e) => setCreateForm({ ...createForm, disconnect_grace_seconds: e.target.value })}
              className="mt-1 h-11 w-full rounded-xl border border-black/20 px-3 tabular-nums font-normal"
            />
          </label>
        </div>
        <button
          type="submit"
          disabled={busy}
          className="min-h-11 rounded-full bg-[#0A13E6] px-5 text-[12px] font-bold text-white disabled:opacity-40"
        >
          {busy ? 'Creating…' : 'Create match room'}
        </button>
      </form>

      {user?.isAdmin && (
        <section className="space-y-3 rounded-2xl border border-black/15 bg-white p-5">
          <div className="flex items-center gap-2 text-[14px] font-black text-[#111837]">
            <ShieldCheck size={16} className="text-[#0A13E6]" />
            Admin Commercial &amp; Provider Licensing Gate
          </div>
          <div className="grid gap-2 sm:grid-cols-4">
            <input
              placeholder="game_code (e.g. scrabble)"
              value={licenseForm.game_code}
              onChange={(e) => setLicenseForm({ ...licenseForm, game_code: e.target.value })}
              className="h-10 rounded-lg border border-black/20 px-3 text-[12px]"
            />
            <input
              placeholder="Display name"
              value={licenseForm.display_name}
              onChange={(e) => setLicenseForm({ ...licenseForm, display_name: e.target.value })}
              className="h-10 rounded-lg border border-black/20 px-3 text-[12px]"
            />
            <input
              placeholder="Provider name"
              value={licenseForm.provider_name}
              onChange={(e) => setLicenseForm({ ...licenseForm, provider_name: e.target.value })}
              className="h-10 rounded-lg border border-black/20 px-3 text-[12px]"
            />
            <input
              placeholder="License reference"
              value={licenseForm.license_reference}
              onChange={(e) => setLicenseForm({ ...licenseForm, license_reference: e.target.value })}
              className="h-10 rounded-lg border border-black/20 px-3 text-[12px]"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => submitLicenseOp('register_third_party')}
              className="min-h-9 rounded-lg border border-black/20 px-3 text-[12px] font-bold"
            >
              Register third-party game
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => submitLicenseOp('verify_license')}
              className="min-h-9 rounded-lg bg-[#0A13E6] px-3 text-[12px] font-bold text-white"
            >
              Verify license
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => submitLicenseOp('enable_game')}
              className="min-h-9 rounded-lg bg-[#111837] px-3 text-[12px] font-bold text-white"
            >
              Enable licensed game
            </button>
          </div>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="text-[15px] font-black text-[#111837]">Matches</h2>
        {loading && <p className="text-[12px] text-black/50">Loading matches…</p>}
        {!loading && matches.length === 0 && (
          <p className="rounded-xl border border-black/10 bg-white p-5 text-[12px] text-black/50">
            No Stage game matches yet.
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {matches.map((m) => (
            <Link
              key={m.id}
              to={`/stage/games/${m.id}`}
              className="block space-y-1.5 rounded-2xl border border-black/10 bg-white p-4 hover:border-[#0A13E6]"
            >
              <div className="flex items-center justify-between text-[12px] text-black/60">
                <span className="font-bold text-[#111837]">{m.game_name}</span>
                <span>{statusLabel(m.status, m.result_reason)}</span>
              </div>
              <p className="text-[13px] font-bold text-[#111837]">
                @{m.white_username} vs {m.black_username ? `@${m.black_username}` : 'Open challenger seat'}
              </p>
              <p className="text-[12px] tabular-nums text-black/55">
                {m.move_count} moves{m.winner_username ? ` · Winner: @${m.winner_username}` : ''}
              </p>
            </Link>
          ))}
        </div>
      </section>
    </main>
  )
}
