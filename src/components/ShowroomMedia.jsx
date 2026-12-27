import { useEffect, useRef, useState } from 'react'
import { ImageOff, Music } from 'lucide-react'
import { cldImage, cldVideo, cldVideoPoster } from '../lib/cloudinary'

// True fit: display the whole photo/video at its natural aspect ratio inside
// the available Showroom stage. Never crop, stretch or duplicate the media.
// Unused space is a neutral surface instead of black bars or a blurred copy.
// Videos keep native controls (play/pause, seek, volume, fullscreen). The app decides
// *when* a video should be playing via `playing`, and mirrors the mute
// preference across posts.
//
// Keyed on the media URL so a different item always starts from a clean
// loading state (and a clean <video>) rather than inheriting the last one's.
export default function ShowroomMedia(props) {
  return <MediaInner key={props.media?.url || 'none'} {...props} />
}

function MediaInner({
  media,
  alt = '',
  playing = false,
  muted = false,
  isDark = false,
  onMutedChange,
  onOpen,
  onDimensions,
  width = 1080,
}) {
  const url = media?.url
  const isVideo = media?.type === 'video' && !!url
  const isAudio = media?.type === 'audio' && !!url
  const isImage = !!url && !isVideo && !isAudio
  // Cloudinary's 'limit' transformation preserves the original aspect ratio.
  const imageSrc = isImage ? cldImage(url, { w: width, crop: 'limit' }) || url : ''
  const videoPoster = isVideo ? (media?.poster_url || cldVideoPoster(url, { w: width, crop: 'limit' }) || undefined) : undefined
  const videoSrc = isVideo ? cldVideo(url, { w: width }) || url : ''

  const elRef = useRef(null)
  const [status, setStatus] = useState(url ? 'loading' : 'empty') // loading | ready | error | empty

  const mutedRef = useRef(muted)
  mutedRef.current = muted
  const onMutedChangeRef = useRef(onMutedChange)
  onMutedChangeRef.current = onMutedChange

  useEffect(() => {
    if (!playing) elRef.current?.pause()
  }, [playing])

  useEffect(() => {
    const el = elRef.current
    if (el && el.muted !== muted) el.muted = muted
  }, [muted])

  useEffect(() => {
    const el = elRef.current
    return () => {
      if (!el || !(isVideo || isAudio)) return
      el.pause()
      setTimeout(() => {
        if (el.isConnected) return
        el.removeAttribute('src')
        el.load()
      }, 0)
    }
  }, [isVideo, isAudio])

  const handleVolumeChange = (e) => {
    const m = e.currentTarget.muted
    if (m !== mutedRef.current) onMutedChangeRef.current?.(m)
  }

  const stageBg = isAudio
    ? 'bg-[#0b0b0b]'
    : isDark
      ? 'bg-[#0F1522]'
      : 'bg-[#F3EFE7]'
  const pulseBg = isDark || isAudio ? 'bg-white/[0.08]' : 'bg-black/[0.06]'

  return (
    <div className={`absolute inset-0 overflow-hidden ${stageBg}`}>
      {status === 'loading' && (
        <div className={`absolute inset-0 animate-pulse ${pulseBg}`} aria-hidden="true" />
      )}

      {isVideo && (
        <video
          ref={elRef}
          src={videoSrc}
          poster={videoPoster}
          aria-label={alt || 'Video'}
          className={`absolute inset-0 h-full w-full object-contain object-center ${stageBg}`}
          controls
          playsInline
          preload="metadata"
          onLoadedMetadata={(e) => {
            setStatus('ready')
            onDimensions?.({ w: e.currentTarget.videoWidth, h: e.currentTarget.videoHeight })
          }}
          onCanPlay={() => setStatus((prev) => (prev === 'error' ? prev : 'ready'))}
          onError={() => setStatus('error')}
          onVolumeChange={handleVolumeChange}
        />
      )}

      {isImage && (
        <img
          src={imageSrc}
          alt={alt}
          decoding="async"
          loading="lazy"
          referrerPolicy="no-referrer"
          draggable={false}
          onClick={onOpen}
          className={`absolute inset-0 h-full w-full object-contain object-center transition-opacity duration-200 ${
            status === 'loading' ? 'opacity-0' : 'opacity-100'
          } ${onOpen ? 'cursor-zoom-in' : ''}`}
          onLoad={(e) => {
            setStatus('ready')
            onDimensions?.({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })
          }}
          onError={() => setStatus('error')}
        />
      )}

      {isAudio && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6">
          <Music size={40} className="text-white/40" aria-hidden="true" />
          <audio
            ref={elRef}
            src={cldVideo(url) || url}
            controls
            preload="metadata"
            aria-label={alt || 'Audio'}
            className="w-full max-w-sm"
            onLoadedMetadata={() => setStatus('ready')}
            onError={() => setStatus('error')}
          />
        </div>
      )}

      {status === 'empty' && (
        <div
          className={`absolute inset-0 flex items-center justify-center text-[13px] font-medium ${
            isDark ? 'text-white/50' : 'text-black/45'
          }`}
        >
          No media
        </div>
      )}

      {status === 'error' && (
        <div
          role="img"
          aria-label="Media unavailable"
          className={`absolute inset-0 flex flex-col items-center justify-center gap-2 text-[13px] font-medium ${
            isDark || isAudio ? 'bg-[#0F1522] text-white/55' : 'bg-[#EFEBE3] text-black/50'
          }`}
        >
          <ImageOff size={28} aria-hidden="true" />
          <span>Media unavailable</span>
        </div>
      )}
    </div>
  )
}
