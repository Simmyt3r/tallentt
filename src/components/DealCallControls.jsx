import { useEffect, useRef, useState } from 'react'
import { Ban, Mic, MicOff, Phone, PhoneOff, ShieldCheck, Video, VideoOff } from 'lucide-react'
import { api } from '../lib/api.js'
import { useAuth } from '../context/AuthContext.jsx'

// Peer-to-peer WebRTC. SDP/ICE are sent over authenticated ephemeral
// PostgreSQL signaling; ChombuTar never records audio or video.
const FALLBACK_ICE = [{ urls: 'stun:stun.l.google.com:19302' }]

export default function DealCallControls({
  escrowId,
  threadKind = 'bento',
  threadId = escrowId,
  useDealCalls = true,
  enabled = true,
  peerId = null,
  peerName = '',
  isBlocked = false,
  blockedByMe = false,
  onBlockChange,
}) {
  const { user } = useAuth()
  const [call, setCall] = useState(null)
  const [localMedia, setLocalMedia] = useState(null)
  const [remoteMedia, setRemoteMedia] = useState(null)
  const [busy, setBusy] = useState(false)
  const [blockBusy, setBlockBusy] = useState(false)
  const [blockedState, setBlockedState] = useState({ blocked: Boolean(isBlocked), byMe: Boolean(blockedByMe) })
  const [error, setError] = useState('')
  const [muted, setMuted] = useState(false)
  const [cameraOff, setCameraOff] = useState(false)
  const [state, setState] = useState('')
  const callRef = useRef(null)
  const pcRef = useRef(null)
  const localRef = useRef(null)
  const remoteRef = useRef(null)
  const cursorRef = useRef(0)
  const iceQueueRef = useRef([])
  const pollingRef = useRef(false)
  const tickRef = useRef(null)
  const remoteVideoRef = useRef(null)
  const remoteAudioRef = useRef(null)
  const localVideoRef = useRef(null)

  const targetId = threadId || escrowId
  const useDealSignaling = threadKind === 'bento' && useDealCalls

  useEffect(() => {
    setBlockedState({ blocked: Boolean(isBlocked), byMe: Boolean(blockedByMe) })
  }, [isBlocked, blockedByMe])

  useEffect(() => {
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteMedia
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remoteMedia
  }, [remoteMedia, call?.mode])

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localMedia
  }, [localMedia, call?.mode])

  function fetchCallState(cursor) {
    return useDealSignaling
      ? api.getDealCall(targetId, cursor)
      : api.getChatCall(threadKind, targetId, cursor)
  }

  function sendCallAction(type, payload = {}) {
    if (useDealSignaling) {
      return api.dealCallAction({ action: type, ...payload })
    }
    const mapped = {
      start_call: 'start_chat_call',
      accept_call: 'accept_chat_call',
      decline_call: 'decline_chat_call',
      end_call: 'end_chat_call',
      call_signal: 'chat_call_signal',
    }[type] || type
    return api.chatCallAction({ action: mapped, ...payload })
  }

  function cleanup() {
    pcRef.current?.close()
    pcRef.current = null
    localRef.current?.getTracks().forEach((track) => track.stop())
    remoteRef.current?.getTracks().forEach((track) => track.stop())
    localRef.current = null
    remoteRef.current = null
    callRef.current = null
    cursorRef.current = 0
    iceQueueRef.current = []
    setCall(null)
    setLocalMedia(null)
    setRemoteMedia(null)
    setMuted(false)
    setCameraOff(false)
    setState('')
  }

  async function prepareMedia(mode) {
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      throw new Error('Secure browser media calling requires HTTPS and WebRTC support.')
    }
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
      video: mode === 'video' ? { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 360 } } : false,
    })
  }

  function createPeer(stream, iceServers) {
    const pc = new RTCPeerConnection({ iceServers: iceServers?.length ? iceServers : FALLBACK_ICE })
    pcRef.current = pc
    localRef.current = stream
    setLocalMedia(stream)
    stream.getTracks().forEach((track) => pc.addTrack(track, stream))
    pc.onicecandidate = (event) => {
      if (!event.candidate || !callRef.current) return
      sendCallAction('call_signal', {
        call_id: callRef.current.id,
        kind: 'ice',
        payload: event.candidate.toJSON(),
      }).catch(() => {})
    }
    pc.ontrack = (event) => {
      if (!remoteRef.current) remoteRef.current = new MediaStream()
      const target = remoteRef.current
      if (!target.getTracks().some((track) => track.id === event.track.id)) target.addTrack(event.track)
      setRemoteMedia(target)
    }
    pc.onconnectionstatechange = () => {
      setState(pc.connectionState || '')
      if (pc.connectionState === 'failed') {
        setError('Media connection failed. End and retry the call. A TURN relay may be needed on some networks.')
      }
    }
    return pc
  }

  async function receiveSignals(signals) {
    const pc = pcRef.current
    if (!pc) return false
    for (const signal of signals) {
      if (signal.sender_id === user?.id) continue
      if (signal.kind === 'offer' && !pc.remoteDescription) {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.payload))
        const answer = await pc.createAnswer()
        await pc.setLocalDescription(answer)
        await sendCallAction('call_signal', {
          call_id: callRef.current.id,
          kind: 'answer',
          payload: { type: answer.type, sdp: answer.sdp },
        })
      } else if (signal.kind === 'answer' && !pc.remoteDescription) {
        await pc.setRemoteDescription(new RTCSessionDescription(signal.payload))
      } else if (signal.kind === 'ice') {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(signal.payload)).catch(() => {})
        } else {
          iceQueueRef.current.push(signal.payload)
        }
      }
    }
    if (pc.remoteDescription && iceQueueRef.current.length) {
      const pending = iceQueueRef.current.splice(0)
      for (const item of pending) await pc.addIceCandidate(new RTCIceCandidate(item)).catch(() => {})
    }
    return true
  }

  async function poll() {
    if (!enabled || !targetId || pollingRef.current) return
    pollingRef.current = true
    try {
      const result = await fetchCallState(cursorRef.current)
      if (!result?.call) {
        if (callRef.current) cleanup()
        return
      }
      if (callRef.current?.id && callRef.current.id !== result.call.id) {
        // Another call has replaced ours. Never attach media from one call to another.
        cleanup()
      }
      if (!callRef.current || callRef.current.id !== result.call.id) {
        cursorRef.current = 0
        callRef.current = result.call
      } else {
        callRef.current = result.call
      }
      setCall(result.call)
      if (pcRef.current && result.signals?.length) {
        await receiveSignals(result.signals)
        cursorRef.current = result.cursor
      }
    } catch (err) {
      if (err?.status && err.status !== 409 && err.status !== 404) {
        setError(err.message || 'Call signaling unavailable.')
      }
      if (err?.status === 409 || err?.status === 404) cleanup()
    } finally {
      pollingRef.current = false
    }
  }
  tickRef.current = poll

  useEffect(() => {
    if (!enabled || !targetId) return undefined
    const tick = () => tickRef.current?.()
    tick()
    const timer = setInterval(tick, 2500)
    return () => {
      clearInterval(timer)
      const current = callRef.current
      if (current?.id) sendCallAction('end_call', { call_id: current.id }).catch(() => {})
      pcRef.current?.close()
      localRef.current?.getTracks().forEach((track) => track.stop())
      remoteRef.current?.getTracks().forEach((track) => track.stop())
      callRef.current = null
      pcRef.current = null
    }
  }, [enabled, targetId, threadKind, useDealSignaling])

  async function start(mode) {
    if (busy || callRef.current) return
    if (blockedState.blocked) {
      setError('Calls are unavailable while this subscriber is blocked.')
      return
    }
    setBusy(true)
    setError('')
    let stream = null
    let started = null
    try {
      stream = await prepareMedia(mode)
      started = await sendCallAction('start_call', useDealSignaling
        ? { escrow_id: targetId, mode }
        : { kind: threadKind, thread_id: targetId, mode })
      callRef.current = { id: started.id, mode, caller_id: user.id, status: 'ringing' }
      setCall(callRef.current)
      const current = await fetchCallState(0)
      const pc = createPeer(stream, current.iceServers)
      const offer = await pc.createOffer()
      await pc.setLocalDescription(offer)
      await sendCallAction('call_signal', {
        call_id: started.id,
        kind: 'offer',
        payload: { type: offer.type, sdp: offer.sdp },
      })
    } catch (err) {
      if (started?.id) sendCallAction('end_call', { call_id: started.id }).catch(() => {})
      stream?.getTracks().forEach((track) => track.stop())
      cleanup()
      setError(err.message || 'Could not start this call.')
    } finally {
      setBusy(false)
    }
  }

  async function answer() {
    const current = callRef.current
    if (!current || current.callee_id !== user?.id || busy) return
    setBusy(true)
    setError('')
    let stream
    try {
      stream = await prepareMedia(current.mode)
      await sendCallAction('accept_call', { call_id: current.id })
      const result = await fetchCallState(0)
      createPeer(stream, result.iceServers)
      setCall({ ...current, status: 'accepted' })
      cursorRef.current = 0
      tickRef.current?.()
    } catch (err) {
      stream?.getTracks().forEach((track) => track.stop())
      await sendCallAction('end_call', { call_id: current.id }).catch(() => {})
      cleanup()
      setError(err.message || 'Unable to answer the call.')
    } finally {
      setBusy(false)
    }
  }

  async function stop(decline = false) {
    const current = callRef.current
    if (!current) return
    setBusy(true)
    try {
      await sendCallAction(decline ? 'decline_call' : 'end_call', { call_id: current.id })
    } catch (err) {
      setError(err.message || 'Could not end the call.')
    } finally {
      cleanup()
      setBusy(false)
    }
  }

  async function handleBlockToggle() {
    if (blockBusy) return
    const unblocking = blockedState.blocked && blockedState.byMe
    const label = peerName || 'this subscriber'
    const prompt = unblocking
      ? `Unblock ${label}?`
      : `Block private interactions with ${label}? Existing sealed deals remain intact.`
    if (!window.confirm(prompt)) return
    setBlockBusy(true)
    setError('')
    try {
      if (peerId) {
        const res = await api.associateAction({
          action: unblocking ? 'associate_unblock' : 'associate_block',
          other_id: peerId,
        })
        const nextBlocked = res?.status === 'blocked' || !unblocking
        setBlockedState({ blocked: nextBlocked, byMe: Boolean(res?.blocked_by_me ?? nextBlocked) })
      } else if (threadKind === 'associates' && targetId && !unblocking) {
        await api.communityChatAction({ action: 'community_respond', thread_id: targetId, decision: 'blocked' })
        setBlockedState({ blocked: true, byMe: true })
      }
      if (!unblocking && callRef.current?.id) {
        await sendCallAction('end_call', { call_id: callRef.current.id }).catch(() => {})
        cleanup()
      }
      await onBlockChange?.({ blocked: !unblocking, byMe: !unblocking })
    } catch (err) {
      setError(err.message || 'Could not update block status.')
    } finally {
      setBlockBusy(false)
    }
  }

  function toggleMute() {
    const audio = localRef.current?.getAudioTracks() || []
    audio.forEach((track) => { track.enabled = muted })
    setMuted(!muted)
  }

  function toggleVideo() {
    const video = localRef.current?.getVideoTracks() || []
    video.forEach((track) => { track.enabled = cameraOff })
    setCameraOff(!cameraOff)
  }

  if (!enabled) return null
  const incoming = call && call.status === 'ringing' && call.callee_id === user?.id && !pcRef.current
  const dialing = call && call.status === 'ringing' && call.caller_id === user?.id
  const active = Boolean(call && (call.status === 'accepted' || dialing) && localMedia)
  const canUnblock = blockedState.blocked && blockedState.byMe

  return (
    <section
      className="shrink-0 space-y-2 border-b border-black/10 bg-white px-3 py-2"
      aria-label="Conversation calling and safety controls"
    >
      {!call && (
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => start('audio')}
            disabled={busy || blockedState.blocked}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-black/15 px-2.5 sm:px-3 text-[11px] font-bold whitespace-nowrap shrink-0 hover:bg-black/5 disabled:opacity-40"
          >
            <Phone size={14} aria-hidden="true" /> Audio call
          </button>
          <button
            type="button"
            onClick={() => start('video')}
            disabled={busy || blockedState.blocked}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-black/15 px-2.5 sm:px-3 text-[11px] font-bold whitespace-nowrap shrink-0 hover:bg-black/5 disabled:opacity-40"
          >
            <Video size={14} aria-hidden="true" /> Video call
          </button>
          <button
            type="button"
            onClick={handleBlockToggle}
            disabled={blockBusy}
            className={`ml-auto inline-flex min-h-10 items-center gap-1.5 rounded-full border px-2.5 sm:px-3 text-[11px] font-bold whitespace-nowrap shrink-0 disabled:opacity-40 ${
              canUnblock
                ? 'border-black/20 text-black hover:bg-black/5'
                : 'border-red-300 text-red-700 hover:bg-red-50'
            }`}
          >
            {canUnblock ? <ShieldCheck size={14} aria-hidden="true" /> : <Ban size={14} aria-hidden="true" />}
            {canUnblock ? 'Unblock' : 'Block'}
          </button>
        </div>
      )}
      {blockedState.blocked && !call && (
        <p className="text-[11px] font-medium text-red-700">
          {blockedState.byMe ? 'You blocked this subscriber.' : 'Calls and private interactions are blocked.'}
        </p>
      )}
      {incoming && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl bg-blue-50 p-3">
          <span className="min-w-0 flex-1 text-[12px] font-bold">Incoming {call.mode} call</span>
          <button
            type="button"
            onClick={answer}
            disabled={busy}
            className="min-h-10 rounded-full bg-[#0A13E6] px-4 text-[12px] font-bold text-white"
          >
            Answer
          </button>
          <button
            type="button"
            onClick={() => stop(true)}
            disabled={busy}
            className="min-h-10 rounded-full bg-red-600 px-4 text-[12px] font-bold text-white"
          >
            Decline
          </button>
        </div>
      )}
      {active && (
        <div className="space-y-3 rounded-xl border border-black/10 bg-[#111725] p-3 text-white">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[12px] font-bold">
              {dialing ? 'Calling…' : state === 'connected' ? 'Connected' : state || 'Connecting…'} · {call.mode}
            </p>
            <button
              type="button"
              onClick={() => stop(false)}
              disabled={busy}
              className="inline-flex min-h-10 items-center gap-2 rounded-full bg-red-600 px-4 text-[11px] font-bold"
            >
              <PhoneOff size={15} /> End
            </button>
          </div>
          {call.mode === 'video' && (
            <div className="grid gap-2 sm:grid-cols-2">
              <video ref={remoteVideoRef} autoPlay playsInline className="aspect-video w-full rounded-lg bg-black object-contain" />
              <video ref={localVideoRef} autoPlay playsInline muted className="aspect-video w-full rounded-lg bg-black object-contain" />
            </div>
          )}
          {call.mode === 'audio' && (
            <>
              <audio ref={remoteAudioRef} autoPlay controls className="w-full" />
              <p className="text-[11px] text-white/60">
                Audio is connected directly between both browsers where network conditions permit.
              </p>
            </>
          )}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={toggleMute}
              className="inline-flex min-h-10 items-center gap-2 rounded-full border border-white/30 px-4 text-[11px] font-bold"
            >
              {muted ? <MicOff size={14} /> : <Mic size={14} />} {muted ? 'Unmute' : 'Mute'}
            </button>
            {call.mode === 'video' && (
              <button
                type="button"
                onClick={toggleVideo}
                className="inline-flex min-h-10 items-center gap-2 rounded-full border border-white/30 px-4 text-[11px] font-bold"
              >
                {cameraOff ? <VideoOff size={14} /> : <Video size={14} />} {cameraOff ? 'Camera on' : 'Camera off'}
              </button>
            )}
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-[11px] text-red-700">
          {error}
        </p>
      )}
    </section>
  )
}
