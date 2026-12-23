import { useEffect } from 'react';
import { APP_CONFIG } from '@/config/app';

/**
 * Acquires Screen Wake Lock while playing (prevents phone screen timeout!)
 * and registers Media Session metadata/controls for Android lockscreen & Bluetooth earbuds.
 */
export function useWakeLockAndMedia(opts: {
  isPlaying: boolean;
  title: string;
  subtitle: string;
  onPlay: () => void;
  onPause: () => void;
}) {
  const { isPlaying, title, subtitle, onPlay, onPause } = opts;

  // Screen Wake Lock
  useEffect(() => {
    let sentinel: WakeLockSentinel | null = null;
    let active = true;

    const requestLock = async () => {
      if (!isPlaying || !active || !('wakeLock' in navigator)) return;
      try {
        sentinel = await navigator.wakeLock.request('screen');
      } catch {
        // Ignore if battery saver / unsupported
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && isPlaying) {
        void requestLock();
      }
    };

    if (isPlaying) {
      void requestLock();
      document.addEventListener('visibilitychange', onVisibility);
    }

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      sentinel?.release().catch(() => {});
    };
  }, [isPlaying]);

  // Media Session API (Android lockscreen + earbud play/pause)
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title,
        artist: APP_CONFIG.name,
        album: subtitle,
      });
      navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
      navigator.mediaSession.setActionHandler('play', onPlay);
      navigator.mediaSession.setActionHandler('pause', onPause);
    } catch {
      // Ignore if restricted
    }
  }, [isPlaying, title, subtitle, onPlay, onPause]);
}
