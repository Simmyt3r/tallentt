// Path: src/pages/TalentProfile.jsx
import { useEffect, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, BookOpen, Bookmark, Clock, Heart, MapPin, Send, Share2, Star } from 'lucide-react'
import { api } from '../lib/api'
import {shareContent} from '../lib/shareContent.js'
import {useQualifiedDiscovery} from '../lib/useQualifiedDiscovery.js'
import AvailabilityBadge from '../components/AvailabilityBadge'
import UserIdentity from '../components/UserIdentity'
import { identityFromHat } from '../lib/profile.js'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary'
import { bookHat, submitApplication } from '../lib/hatActions'
import { formatAvailabilityWindow, formatPrice, NegotiationProposalModal } from '../components/bentoCardShared'
import CompactPageHeader from '../components/CompactPageHeader.jsx'


// Reached from the Showroom's "Book Now" — shows the full card/profile for
// one hat, with the actual booking (escrow) action.
export default function TalentProfile() {
  const { hatId } = useParams()
  const navigate = useNavigate()
  const [hat, setHat] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [activeMedia, setActiveMedia] = useState(0)
  const [booking, setBooking] = useState(false)
  const [applying, setApplying] = useState(false)
  const [negotiationOpen, setNegotiationOpen] = useState(false)
  const [appliedStatus, setAppliedStatus] = useState(null)
  const [liked, setLiked] = useState(false)
  const [likeCount, setLikeCount] = useState(0)
  const [liking, setLiking] = useState(false)
  const [saved,setSaved]=useState(false)
  const [saving,setSaving]=useState(false)
  const [discoveryNotice,setDiscoveryNotice]=useState('')
  const discovery=useQualifiedDiscovery({hatId:hat?.id,ownerId:hat?.user_id,role:hat?.role})

  useEffect(()=>{
    setSaved(false)
    if(!discovery.eligible||!hat?.id)return undefined
    let active=true
    api.getSavedHatStatus(hat.id).then(r=>{if(active)setSaved(Boolean(r.saved))}).catch(()=>{})
    return()=>{active=false}
  },[hat?.id,discovery.eligible])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    ;(async () => {
      try {
        const data = await api.getHat(hatId)
        if (!cancelled) {
          setHat(data.hat)
          setActiveMedia(0)
          setAppliedStatus(data.hat.my_application?.status || null)
          setLiked(!!data.hat.liked_by_me)
          setLikeCount(data.hat.likes || 0)
          api.recordView(hatId).catch(() => {})
        }
      } catch (e) {
        if (!cancelled) setError(e.message || 'Could not load this profile.')
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [hatId])

  async function handleLike() {
    if (liking) return
    setLiking(true)
    const next = !liked
    setLiked(next)
    setLikeCount((c) => c + (next ? 1 : -1))
    try {
      await api.toggleLike(hatId)
      if(next)void discovery.markEngagement()
    } catch (e) {
      setLiked(!next)
      setLikeCount((c) => c + (next ? -1 : 1))
    } finally {
      setLiking(false)
    }
  }

  async function toggleSaved(){
    if(!hat?.id||saving)return
    setSaving(true);setDiscoveryNotice('')
    try{
      const result=await api.saveHat(hat.id,!saved)
      setSaved(Boolean(result.saved))
      setDiscoveryNotice(result.saved?'Hat saved.':'Hat removed from saved.')
      if(result.saved)void discovery.markEngagement()
    }catch(e){setDiscoveryNotice(e.message||'Could not save Hat.')}
    finally{setSaving(false)}
  }

  async function handleShare(){
    if(!hat?.id)return
    setDiscoveryNotice('')
    try{
      const result=await shareContent('/hat/'+encodeURIComponent(hat.id),hat.hat_title||'ChombuTar')
      if(result==='copied')setDiscoveryNotice('Link copied.')
      if(['copied','shared'].includes(result))
        void discovery.recordEvidence('share',{confirmed:true})
    }catch(e){setDiscoveryNotice(e.message||'Could not share this Hat.')}
  }

  const isRangeHat = Boolean(hat && (hat.price_type === 'range' || hat.price_negotiable))

  async function handleBook() {
    if (!hat) return
    if (isRangeHat) {
      setNegotiationOpen(true)
      return
    }
    setBooking(true)
    try {
      await bookHat(hat, navigate)
    } finally {
      setBooking(false)
    }
  }

  async function handleApply() {
    if (!hat) return
    if (isRangeHat) {
      setNegotiationOpen(true)
      return
    }
    setApplying(true)
    try {
      const result = await submitApplication(
        hat,
        (patch) => setAppliedStatus(patch.my_application?.status || 'pending'),
        navigate,
      )
      if (result?.application) setAppliedStatus(result.application.status || 'pending')
    } finally {
      setApplying(false)
    }
  }

  async function handleProposalSubmit(proposal) {
    if (!hat) return null
    if (hat.role === 'talent') {
      setBooking(true)
      try {
        const result = await bookHat(hat, navigate, proposal)
        if (result) setNegotiationOpen(false)
        return result
      } finally {
        setBooking(false)
      }
    }
    setApplying(true)
    try {
      const result = await submitApplication(
        hat,
        (patch) => setAppliedStatus(patch.my_application?.status || 'pending'),
        navigate,
        proposal,
      )
      if (result?.application) setAppliedStatus(result.application.status || 'pending')
      if (result) setNegotiationOpen(false)
      return result
    } finally {
      setApplying(false)
    }
  }

  if (loading) {
    return <><CompactPageHeader title="Talent Profile"/><p className="text-center text-black/40 py-16 text-[13px] font-medium">Loading profile…</p></>
  }

  if (error || !hat) {
    return (
      <>
      <CompactPageHeader title="Talent Profile"/>
      <div className="text-center py-16 bg-white rounded-[24px] border-[1.5px] border-dashed border-black/20 space-y-3">
        <p className="text-black/50 text-[13px] font-medium">{error || 'This profile could not be found.'}</p>
        <button type="button" onClick={() => navigate(-1)} className="tw-btn-ghost h-9 px-4 text-[12px] inline-flex mx-auto">
          Go back
        </button>
      </div>
      </>
    )
  }

  const media = hat.media || []
  const current = media[activeMedia]
  const currency = hat.currency || 'NGN'
  const location = [hat.lga, hat.country].filter(Boolean).join(', ')
  const availabilityWindow = formatAvailabilityWindow(hat)

  return (
    <div className="max-w-[720px] mx-auto space-y-4">
      <CompactPageHeader title={hat.hat_title || (hat.role === 'client' ? 'Hiring Opportunity' : 'Talent Profile')}/>
      <button
        type="button"
        onClick={() => navigate(-1)}
        className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-black/50 hover:text-black transition"
      >
        <ArrowLeft size={14} /> Back
      </button>

      <div className="bg-white rounded-[24px] border-[1.5px] border-black overflow-hidden shadow-[0_8px_24px_rgba(0,0,0,0.06)]">
        {current?.url && (
          <div className="relative aspect-[4/3] sm:aspect-[16/9] bg-[#F5F3EF]">
            {current.type === 'video' ? (
              <video
                src={cldVideo(current.url, { w: 1080 })}
                poster={cldVideoPoster(current.url, { w: 1080, h: 810 })}
                controls
                preload="metadata"
                className="w-full h-full object-cover"
              />
            ) : (
              <img src={cldImage(current.url, { w: 1080, h: 810 })} alt="" className="w-full h-full object-cover" />
            )}
            <div className="absolute top-3 right-3">
              <AvailabilityBadge available={hat.availability} />
            </div>
            {current?.caption && (
              <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4">
                <p className="text-white text-[13px] font-medium leading-snug">{current.caption}</p>
              </div>
            )}
          </div>
        )}

        {media.length > 1 && (
          <div className="flex gap-2 p-3 overflow-x-auto border-b-[1.5px] border-black/5">
            {media.map((m, i) => (
              <button
                key={m.id || i}
                type="button"
                onClick={() => {
                  setActiveMedia(i)
                  if(i===1&&discovery.eligible&&m.id)
                    void discovery.recordEvidence('second_media',{media_id:m.id})
                }}
                className={`relative w-16 h-16 rounded-[10px] overflow-hidden shrink-0 border-[1.5px] ${
                  i === activeMedia ? 'border-black' : 'border-black/10'
                }`}
              >
                {m.type === 'video' ? (
                  <img
                    src={cldVideoPoster(m.url, { w: 64, h: 64 })}
                    alt=""
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <img
                    src={cldImage(m.url, { w: 64, h: 64 })}
                    alt=""
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                )}
              </button>
            ))}
          </div>
        )}

        <div className="p-5 sm:p-6 space-y-4">
          {!current?.url && (
            <div className="flex justify-end">
              <AvailabilityBadge available={hat.availability} />
            </div>
          )}
          <div className="flex items-start justify-between gap-3">
            <UserIdentity
              user={identityFromHat(hat)}
              showAvatar={false}
              nameAs="h1"
              nameClassName="text-[20px] font-bold leading-tight"
              nameBadge={hat.is_verified ? <span className="text-[#0A13E6]">✓</span> : null}
              usernameClassName="text-[13px] font-semibold text-black/55 leading-tight"
            >
              <p className="text-[13px] text-black/60 mt-0.5">{hat.hat_title}</p>
            </UserIdentity>
            <span className="font-bold text-[16px] whitespace-nowrap">{formatPrice(hat, currency)}</span>
          </div>

          {hat.motto && <p className="text-[13px] text-black/80 italic leading-snug">"{hat.motto}"</p>}

          <div className="flex flex-wrap gap-1.5">
            {hat.category && (
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10">
                {hat.category}
              </span>
            )}
            {location && (
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10 flex items-center gap-1">
                <MapPin size={11} /> {location}
              </span>
            )}
            {availabilityWindow && (
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10 flex items-center gap-1">
                <Clock size={11} /> {availabilityWindow}
              </span>
            )}
            {hat.role === 'client' && hat.hiring_duration && (
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10">
                {hat.hiring_duration}
              </span>
            )}
            <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10 flex items-center gap-1">
              <Star size={11} className="text-amber-400 fill-amber-400" /> {Number(hat.rating || 0).toFixed(1)}
            </span>
            {discovery.eligible&&<button type="button" onClick={toggleSaved}
              disabled={saving} aria-pressed={saved} aria-label={saved?'Unsave Hat':'Save Hat'}
              className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10 flex items-center gap-1">
              <Bookmark size={11} className={saved?'fill-[#E8B447] text-amber-700':''}/>
              {saved?'Saved':'Save'}
            </button>}
            <button type="button" onClick={handleShare} aria-label="Share this Hat"
              className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10 flex items-center gap-1">
              <Share2 size={11}/> Share
            </button>
            <button
              type="button"
              onClick={handleLike}
              aria-pressed={liked}
              className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[#F5F3EF] border-[1.5px] border-black/10 flex items-center gap-1"
            >
              <Heart size={11} className={liked ? 'fill-[#FF3B5C] text-[#FF3B5C]' : ''} /> {likeCount}
            </button>
          </div>
          {discoveryNotice&&<p role="status" className="text-[12px] text-[#0A13E6]">{discoveryNotice}</p>}

          {hat.skills?.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {hat.skills.map((s) => (
                <span
                  key={s}
                  className="text-[11px] font-medium px-2.5 py-1 rounded-full bg-white border border-black/10 text-black/60"
                >
                  {s}
                </span>
              ))}
            </div>
          )}

          {hat.role === 'talent' ? (
            <button
              type="button"
              disabled={booking}
              onClick={handleBook}
              className="tw-btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <BookOpen size={16} /> {booking ? 'Booking…' : 'Book Talent'}
            </button>
          ) : (
            <button
              type="button"
              disabled={applying || appliedStatus === 'pending' || appliedStatus === 'accepted'}
              onClick={handleApply}
              className="tw-btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <Send size={16} />
              {applying
                ? 'Applying…'
                : appliedStatus === 'accepted'
                ? 'Application accepted'
                : appliedStatus === 'pending'
                ? 'Applied'
                : 'Apply'}
            </button>
          )}
        </div>
      </div>

      <NegotiationProposalModal
        open={negotiationOpen}
        min={hat.price_type === 'range' ? hat.price_min : undefined}
        max={hat.price_type === 'range' ? hat.price_max : undefined}
        currency={currency}
        payUnit={hat.rate_unit === 'custom' ? hat.rate_unit_custom : hat.rate_unit}
        actionLabel={hat.role === 'talent' ? 'Propose & book' : 'Propose & apply'}
        onCancel={() => setNegotiationOpen(false)}
        onSubmit={handleProposalSubmit}
      />
    </div>
  )
}
