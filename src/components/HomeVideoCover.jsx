import { useEffect, useRef, useState } from 'react';
import { HOME_VIDEO_PREVIEW_SECONDS } from '../../shared/homePost.js';

/**
 * Facebook Reels-style muted auto-playing video cover.
 * Loops strictly within the first `previewSeconds` (default 5s) while on screen
 * and `active` is true, pausing automatically off-screen or when a viewer opens.
 */
export default function HomeVideoCover({
  src,
  poster,
  alt = '',
  className = '',
  previewSeconds = HOME_VIDEO_PREVIEW_SECONDS,
  active = true,
}) {
  const videoRef = useRef(null);
  const [inView, setInView] = useState(false);
  const [failed, setFailed] = useState(false);
  const [posterFailed, setPosterFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  useEffect(() => {
    setPosterFailed(false);
  }, [poster]);

  useEffect(() => {
    const node = videoRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        setInView(Boolean(entry && entry.isIntersecting));
      },
      { threshold: 0.25 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [src]);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) videoRef.current?.pause();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  useEffect(() => {
    const node = videoRef.current;
    if (!node || failed) return;
    if (active && inView && !document.hidden) {
      node.muted = true;
      const playPromise = node.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {});
      }
    } else {
      node.pause();
    }
  }, [active, inView, failed, src]);

  const handleTimeUpdate = (event) => {
    const node = event.currentTarget;
    if (previewSeconds > 0 && node.currentTime >= previewSeconds) {
      node.currentTime = 0;
      if (active && inView && !document.hidden) {
        const playPromise = node.play();
        if (playPromise && typeof playPromise.catch === 'function') {
          playPromise.catch(() => {});
        }
      }
    }
  };

  if (!src || failed) {
    return poster && !posterFailed ? (
      <img
        src={poster}
        alt={alt}
        referrerPolicy="no-referrer"
        onError={() => setPosterFailed(true)}
        className={className}
        loading="lazy"
      />
    ) : (
      <div className={`bg-[#10141C] flex items-center justify-center text-white/50 text-xs ${className}`}>
        Preview unavailable
      </div>
    );
  }

  return (
    <video
      ref={videoRef}
      src={src}
      poster={poster && !posterFailed ? poster : undefined}
      aria-label={alt}
      className={className}
      muted
      playsInline
      preload="metadata"
      onTimeUpdate={handleTimeUpdate}
      onEnded={() => {
        const node = videoRef.current;
        if (!node) return;
        node.currentTime = 0;
        if (active && inView && !document.hidden) {
          const playPromise = node.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(() => {});
          }
        }
      }}
      onError={() => setFailed(true)}
    />
  );
}
