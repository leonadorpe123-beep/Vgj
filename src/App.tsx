import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { LEVEL_COUNT } from './game/levelMetadata';
import { loadCampaignProgress, type CampaignProgress, type LevelRecord } from './game/progression';
import { StartScreen } from './components/StartScreen';
import { ScreenLoader } from './components/ScreenLoader';
import { IntroVideoOverlay } from './components/IntroVideoOverlay';

const CampaignScreen = lazy(() => import('./components/TitleOverlay'));
const PlayModeView = lazy(() => import('./components/PlayModeView'));

const LEVEL1_INTRO_VIDEO_SRC = '/assets/aistudio/VID_20261128_000213_01fa9f6a.mp4';

type AppScreenMode = 'start' | 'campaign' | 'play';

export default function App() {
  const [screenMode, setScreenMode] = useState<AppScreenMode>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') return 'play';
    }
    return 'start';
  });

  const [progress, setProgress] = useState<CampaignProgress>(() => loadCampaignProgress(LEVEL_COUNT));
  const [selectedLevel, setSelectedLevel] = useState<number>(() => {
    const initial = loadCampaignProgress(LEVEL_COUNT);
    return initial.highestUnlockedIndex;
  });
  const [activePlayLevel, setActivePlayLevel] = useState<number>(0);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [introVideoActive, setIntroVideoActive] = useState(false);
  const [introRenderPaused, setIntroRenderPaused] = useState(false);
  const [prefetchedVideoSrc, setPrefetchedVideoSrc] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const controller = new AbortController();

    void import('./components/TitleOverlay').catch(() => {});
    void import('./components/PlayModeView').catch(() => {});

    fetch(LEVEL1_INTRO_VIDEO_SRC, { signal: controller.signal })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (!active || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setPrefetchedVideoSrc(objectUrl);
      })
      .catch(() => {});

    return () => {
      active = false;
      controller.abort();
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
    } else {
      document.documentElement.requestFullscreen?.().catch(() => {});
    }
  }, []);

  useEffect(() => {
    const syncFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyF' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        handleToggleFullscreen();
      }
    };
    document.addEventListener('fullscreenchange', syncFs);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('fullscreenchange', syncFs);
      window.removeEventListener('keydown', onKey);
    };
  }, [handleToggleFullscreen]);

  const handleEnterCampaign = useCallback(() => {
    void import('./components/PlayModeView').catch(() => {});
    const fresh = loadCampaignProgress(LEVEL_COUNT);
    setProgress(fresh);
    setSelectedLevel((prev) => Math.min(prev, fresh.highestUnlockedIndex));
    setScreenMode('campaign');
  }, []);

  const handleBackToStart = useCallback(() => {
    setScreenMode('start');
  }, []);

  const handleSelectCampaignLevel = useCallback(
    (idx: number) => {
      if (idx < 0 || idx > progress.highestUnlockedIndex) return;
      setSelectedLevel(idx);
    },
    [progress.highestUnlockedIndex],
  );

  const handleStartLevel = useCallback(
    (idx: number) => {
      if (idx < 0 || idx > progress.highestUnlockedIndex || introVideoActive) return;
      setSelectedLevel(idx);
      setActivePlayLevel(idx);
      if (idx === 0) {
        setIntroRenderPaused(true);
        setIntroVideoActive(true);
      } else {
        setIntroRenderPaused(false);
        setScreenMode('play');
      }
    },
    [introVideoActive, progress.highestUnlockedIndex],
  );

  const handleIntroCurtainOpaque = useCallback(() => {
    setScreenMode('play');
  }, []);

  const handleIntroFadeOutStart = useCallback(() => {
    setIntroRenderPaused(false);
  }, []);

  const handleIntroComplete = useCallback(() => {
    setIntroRenderPaused(false);
    setIntroVideoActive(false);
  }, []);

  const handleExitToCampaign = useCallback(
    (
      nextSelectedLevel: number,
      progressUpdate: { highestUnlockedIndex: number; levelRecords: Record<number, LevelRecord> },
    ) => {
      const fresh = loadCampaignProgress(LEVEL_COUNT);
      const mergedHighest = Math.max(fresh.highestUnlockedIndex, progressUpdate.highestUnlockedIndex);
      setProgress({
        highestUnlockedIndex: mergedHighest,
        records: Object.keys(progressUpdate.levelRecords).length > 0 ? progressUpdate.levelRecords : fresh.records,
      });
      setSelectedLevel(Math.max(0, Math.min(nextSelectedLevel, mergedHighest)));
      setIntroRenderPaused(false);
      setIntroVideoActive(false);
      setScreenMode('campaign');
    },
    [],
  );

  let screenContent = null;
  if (screenMode === 'start') {
    screenContent = (
      <StartScreen
        isFullscreen={isFullscreen}
        onStart={handleEnterCampaign}
        onToggleFullscreen={handleToggleFullscreen}
      />
    );
  } else if (screenMode === 'campaign') {
    screenContent = (
      <Suspense fallback={<ScreenLoader label="Cargando campaña..." />}>
        <CampaignScreen
          selectedLevel={Math.min(selectedLevel, progress.highestUnlockedIndex)}
          highestUnlockedIndex={progress.highestUnlockedIndex}
          levelRecords={progress.records}
          isFullscreen={isFullscreen}
          onSelectLevel={handleSelectCampaignLevel}
          onStart={handleStartLevel}
          onBackToStart={handleBackToStart}
          onToggleFullscreen={handleToggleFullscreen}
        />
      </Suspense>
    );
  } else {
    screenContent = (
      <Suspense fallback={<ScreenLoader label="Cargando motor 3D..." />}>
        <PlayModeView
          initialLevelIndex={activePlayLevel}
          isFullscreen={isFullscreen}
          introActive={introVideoActive}
          introRenderPaused={introRenderPaused}
          onToggleFullscreen={handleToggleFullscreen}
          onExitToCampaign={handleExitToCampaign}
        />
      </Suspense>
    );
  }

  return (
    <>
      {screenContent}
      {introVideoActive && (
        <IntroVideoOverlay
          src={prefetchedVideoSrc ?? LEVEL1_INTRO_VIDEO_SRC}
          onCurtainOpaque={handleIntroCurtainOpaque}
          onFadeOutStart={handleIntroFadeOutStart}
          onComplete={handleIntroComplete}
        />
      )}
    </>
  );
}
