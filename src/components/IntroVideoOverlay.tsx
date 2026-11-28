import { useCallback, useEffect, useRef, useState } from 'react';

export interface IntroVideoOverlayProps {
  src: string;
  onCurtainOpaque: () => void;
  onFadeOutStart?: () => void;
  onComplete: () => void;
}

const CURTAIN_FADE_MS = 420;
const VIDEO_REVEAL_FADE_MS = 700;
const VIDEO_EXIT_FADE_MS = 700;
const VEIL_EXIT_FADE_MS = 650;
const EXIT_TRIGGER_LEAD_SEC = 1.35;
const PLAY_START_STALL_TIMEOUT_MS = 10000;

export function IntroVideoOverlay({
  src,
  onCurtainOpaque,
  onFadeOutStart,
  onComplete,
}: IntroVideoOverlayProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [activeSrc] = useState(() => src);
  const onCurtainOpaqueRef = useRef(onCurtainOpaque);
  const onFadeOutStartRef = useRef(onFadeOutStart);
  const onCompleteRef = useRef(onComplete);
  onCurtainOpaqueRef.current = onCurtainOpaque;
  onFadeOutStartRef.current = onFadeOutStart;
  onCompleteRef.current = onComplete;

  const [curtainOpaque, setCurtainOpaque] = useState(false);
  const [curtainSettled, setCurtainSettled] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [videoFadingOut, setVideoFadingOut] = useState(false);
  const [veilFadingOut, setVeilFadingOut] = useState(false);

  const curtainNotifiedRef = useRef(false);
  const fadeOutStartedRef = useRef(false);
  const completedRef = useRef(false);
  const volumeRafRef = useRef<number>(0);

  const notifyCurtainOpaque = useCallback(() => {
    if (curtainNotifiedRef.current) return;
    curtainNotifiedRef.current = true;
    onCurtainOpaqueRef.current();
  }, []);

  const rampVideoVolume = useCallback((target: number, durationMs: number) => {
    cancelAnimationFrame(volumeRafRef.current);
    const video = videoRef.current;
    if (!video || video.muted) return;

    const startVol = video.volume;
    const startTime = performance.now();

    const step = (now: number) => {
      const el = videoRef.current;
      if (!el) return;
      const t = Math.min(1, (now - startTime) / Math.max(1, durationMs));
      const eased = t * t * (3 - 2 * t);
      el.volume = Math.max(0, Math.min(1, startVol + (target - startVol) * eased));
      if (t < 1) {
        volumeRafRef.current = requestAnimationFrame(step);
      }
    };
    volumeRafRef.current = requestAnimationFrame(step);
  }, []);

  const beginFadeOut = useCallback(() => {
    if (fadeOutStartedRef.current) return;
    fadeOutStartedRef.current = true;
    notifyCurtainOpaque();
    setVideoFadingOut(true);
    rampVideoVolume(0, VIDEO_EXIT_FADE_MS - 60);
  }, [notifyCurtainOpaque, rampVideoVolume]);

  // Two-stage smooth dissolve:
  // 1) Video smoothly dissolves to dark #0c0806 veil BEFORE hitting EOF (no frozen end frame / no YUV-over-WebGL stutter)
  // 2) Halfway through video dissolve, background 3D engine resumes behind the opaque veil to stabilize 60 FPS
  // 3) Once video is completely faded out, the #0c0806 veil dissolves smoothly into ScreenLoader or live Level 1
  useEffect(() => {
    if (!videoFadingOut) return;

    let wakeTimer = 0;
    let veilStartTimer = 0;
    const rafId = requestAnimationFrame(() => {
      wakeTimer = window.setTimeout(() => {
        onFadeOutStartRef.current?.();
      }, 340);

      veilStartTimer = window.setTimeout(() => {
        const vid = videoRef.current;
        if (vid && !vid.paused) {
          vid.pause();
        }
        setVeilFadingOut(true);
      }, VIDEO_EXIT_FADE_MS + 30);
    });

    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(wakeTimer);
      window.clearTimeout(veilStartTimer);
    };
  }, [videoFadingOut]);

  useEffect(() => {
    if (!veilFadingOut) return;
    let doneTimer = 0;
    const rafId = requestAnimationFrame(() => {
      doneTimer = window.setTimeout(() => {
        if (completedRef.current) return;
        completedRef.current = true;
        onCompleteRef.current();
      }, VEIL_EXIT_FADE_MS + 35);
    });
    return () => {
      cancelAnimationFrame(rafId);
      window.clearTimeout(doneTimer);
    };
  }, [veilFadingOut]);

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setCurtainOpaque(true);
      });
    });

    const curtainTimer = window.setTimeout(() => {
      setCurtainSettled(true);
    }, CURTAIN_FADE_MS);

    const stallGuardTimer = window.setTimeout(() => {
      const video = videoRef.current;
      if (!video || (video.readyState === 0 && video.paused && video.currentTime <= 0.02)) {
        beginFadeOut();
      }
    }, PLAY_START_STALL_TIMEOUT_MS);

    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
      cancelAnimationFrame(volumeRafRef.current);
      window.clearTimeout(curtainTimer);
      window.clearTimeout(stallGuardTimer);
      const video = videoRef.current;
      if (video && !video.paused) {
        video.pause();
      }
    };
  }, [beginFadeOut]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const isInMemoryBlob = activeSrc.startsWith('blob:');
    const minReadyState = isInMemoryBlob ? 2 : 4;

    let cancelled = false;
    let started = false;
    let fallbackTimer = 0;

    const waitForBufferReady = () =>
      new Promise<void>((resolve) => {
        if (video.readyState >= minReadyState) {
          resolve();
          return;
        }
        const finish = () => {
          window.clearTimeout(fallbackTimer);
          video.removeEventListener('canplaythrough', onEvent);
          video.removeEventListener('canplay', onEvent);
          video.removeEventListener('loadeddata', onEvent);
          resolve();
        };
        const onEvent = () => {
          if (video.readyState >= minReadyState) {
            finish();
          }
        };
        video.addEventListener('canplaythrough', onEvent);
        video.addEventListener('canplay', onEvent);
        video.addEventListener('loadeddata', onEvent);
        fallbackTimer = window.setTimeout(() => {
          finish();
        }, 2500);
      });

    const startPlayback = async () => {
      await waitForBufferReady();
      if (cancelled || started) return;
      started = true;
      try {
        video.muted = false;
        video.volume = 0;
        await video.play();
        if (!cancelled) {
          setVideoReady(true);
          rampVideoVolume(1, 520);
        }
      } catch {
        if (cancelled) return;
        try {
          video.muted = true;
          await video.play();
          if (!cancelled) {
            setVideoReady(true);
          }
        } catch {
          if (!cancelled) {
            beginFadeOut();
          }
        }
      }
    };

    void startPlayback();
    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
    };
  }, [activeSrc, beginFadeOut, rampVideoVolume]);

  // 60fps time monitor so fade-out triggers precisely 1.35s before EOF (never waits for coarse 250ms timeupdate)
  useEffect(() => {
    if (!videoReady || videoFadingOut) return;
    let rafId = 0;
    const monitor = () => {
      const v = videoRef.current;
      if (
        v &&
        !fadeOutStartedRef.current &&
        Number.isFinite(v.duration) &&
        v.duration > 1.8 &&
        v.duration - v.currentTime <= EXIT_TRIGGER_LEAD_SEC
      ) {
        beginFadeOut();
        return;
      }
      rafId = requestAnimationFrame(monitor);
    };
    rafId = requestAnimationFrame(monitor);
    return () => cancelAnimationFrame(rafId);
  }, [beginFadeOut, videoFadingOut, videoReady]);

  const showVideo = curtainSettled && videoReady && !videoFadingOut;

  // Mount PlayModeView + ScreenLoader behind the video only after the video reveal fade completes,
  // keeping both the entry curtain fade and video emergence fade 100% silky-smooth at 60 FPS.
  useEffect(() => {
    if (!curtainSettled || !videoReady || videoFadingOut) return;
    const mountDelayTimer = window.setTimeout(() => {
      notifyCurtainOpaque();
    }, VIDEO_REVEAL_FADE_MS + 30);
    return () => window.clearTimeout(mountDelayTimer);
  }, [curtainSettled, notifyCurtainOpaque, videoFadingOut, videoReady]);

  const overlayOpacityClass = veilFadingOut
    ? 'opacity-0 duration-[650ms] ease-out'
    : curtainOpaque
      ? 'opacity-100 duration-[420ms] ease-in-out'
      : 'opacity-0 duration-[420ms] ease-in-out';

  const stageLabel = veilFadingOut || videoFadingOut
    ? 'fading-out'
    : showVideo
      ? 'playing'
      : 'entering';

  return (
    <div
      data-testid="intro-video-overlay"
      data-stage={stageLabel}
      aria-label="Cinemática de introducción"
      className={`fixed inset-0 z-50 flex items-center justify-center bg-[#0c0806] overflow-hidden select-none transition-opacity pointer-events-auto will-change-[opacity] ${overlayOpacityClass}`}
    >
      <video
        ref={videoRef}
        src={activeSrc}
        playsInline
        preload="auto"
        onPlaying={() => setVideoReady(true)}
        onEnded={() => beginFadeOut()}
        onError={() => beginFadeOut()}
        className={`w-full h-full object-contain transition-opacity will-change-[opacity] ${
          videoFadingOut
            ? 'opacity-0 duration-[700ms] ease-in-out'
            : showVideo
              ? 'opacity-100 duration-[700ms] ease-out'
              : 'opacity-0 duration-[700ms] ease-out'
        }`}
      />
    </div>
  );
}

export default IntroVideoOverlay;
