import { useCallback, useEffect, useRef, useState } from 'react';
import type { MusicalState } from '@/engine/types';

export const CAST_NAMESPACE = 'urn:x-cast:fm.shower.studio';

export interface CastSyncPayload {
  state: MusicalState;
  isPlaying: boolean;
  activeLyric?: string;
  dropPulseKey?: number;
}

declare global {
  interface Window {
    __onGCastApiAvailable?: (isAvailable: boolean) => void;
    chrome?: {
      cast?: {
        AutoJoinPolicy?: { ORIGIN_SCOPED: string };
      };
    };
    cast?: {
      framework?: {
        CastContext?: {
          getInstance: () => {
            setOptions: (opts: Record<string, unknown>) => void;
            requestSession: () => Promise<void>;
            getCurrentSession: () => {
              getCastDevice: () => { friendlyName?: string };
              sendMessage: (ns: string, msg: unknown) => Promise<void>;
              endSession: (stopCasting: boolean) => void;
            } | null;
            addEventListener: (ev: string, cb: (e: { sessionState?: string; castState?: string }) => void) => void;
            removeEventListener: (ev: string, cb: (e: { sessionState?: string; castState?: string }) => void) => void;
            getCastState: () => string;
          };
        };
        CastContextEventType?: {
          SESSION_STATE_CHANGED: string;
          CAST_STATE_CHANGED: string;
        };
        SessionState?: {
          SESSION_STARTED: string;
          SESSION_RESUMED: string;
          SESSION_ENDED: string;
        };
        CastState?: {
          NO_DEVICES_AVAILABLE: string;
          NOT_CONNECTED: string;
          CONNECTING: string;
          CONNECTED: string;
        };
        CastReceiverContext?: {
          getInstance: () => {
            addCustomMessageListener: (ns: string, cb: (ev: { data: unknown }) => void) => void;
            start: (opts?: Record<string, unknown>) => void;
          };
        };
      };
    };
  }
}

/**
 * Google Cast Sender hook — dynamically loads the Cast Sender SDK ONLY when CAST_APP_ID is configured.
 * Sends live Shower FM MusicalState snapshots over custom namespace urn:x-cast:fm.shower.studio.
 */
export function useGoogleCastSender(castAppId: string) {
  const [castAvailable, setCastAvailable] = useState(false);
  const [castConnected, setCastConnected] = useState(false);
  const [castDeviceName, setCastDeviceName] = useState('');
  const initializedRef = useRef(false);

  useEffect(() => {
    const appId = (castAppId || '').trim();
    if (!appId || typeof window === 'undefined') return;

    const initFramework = () => {
      if (initializedRef.current) return;
      const fw = window.cast?.framework;
      if (!fw?.CastContext) return;
      initializedRef.current = true;
      try {
        const ctx = fw.CastContext.getInstance();
        ctx.setOptions({
          receiverApplicationId: appId,
          autoJoinPolicy: window.chrome?.cast?.AutoJoinPolicy?.ORIGIN_SCOPED || 'origin_scoped',
        });

        const syncState = () => {
          const castState = ctx.getCastState();
          const session = ctx.getCurrentSession();
          setCastAvailable(castState !== fw.CastState?.NO_DEVICES_AVAILABLE);
          setCastConnected(Boolean(session));
          setCastDeviceName(session?.getCastDevice?.()?.friendlyName || '');
        };

        if (fw.CastContextEventType) {
          ctx.addEventListener(fw.CastContextEventType.CAST_STATE_CHANGED, syncState);
          ctx.addEventListener(fw.CastContextEventType.SESSION_STATE_CHANGED, syncState);
        }
        syncState();
      } catch {
        // Ignore non-Chrome or blocked Cast SDK errors cleanly
      }
    };

    if (window.cast?.framework?.CastContext) {
      initFramework();
      return;
    }

    window.__onGCastApiAvailable = (isAvailable: boolean) => {
      if (isAvailable) initFramework();
    };

    if (!document.getElementById('shower-fm-cast-sender-sdk')) {
      const script = document.createElement('script');
      script.id = 'shower-fm-cast-sender-sdk';
      script.src = 'https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
      script.async = true;
      document.head.appendChild(script);
    }
  }, [castAppId]);

  const requestCast = useCallback(async () => {
    const ctx = window.cast?.framework?.CastContext?.getInstance();
    if (!ctx) return false;
    try {
      await ctx.requestSession();
      const session = ctx.getCurrentSession();
      setCastConnected(Boolean(session));
      setCastDeviceName(session?.getCastDevice?.()?.friendlyName || 'Chromecast');
      return Boolean(session);
    } catch {
      return false;
    }
  }, []);

  const stopCast = useCallback(() => {
    const session = window.cast?.framework?.CastContext?.getInstance()?.getCurrentSession();
    if (session) {
      try {
        session.endSession(true);
      } catch {
        // Ignore
      }
    }
    setCastConnected(false);
    setCastDeviceName('');
  }, []);

  const sendCastSync = useCallback((payload: CastSyncPayload) => {
    const session = window.cast?.framework?.CastContext?.getInstance()?.getCurrentSession();
    if (!session) return;
    void session.sendMessage(CAST_NAMESPACE, payload).catch(() => {
      // Ignore transient disconnect
    });
  }, []);

  return {
    castConfigured: Boolean(castAppId),
    castAvailable,
    castConnected,
    castDeviceName,
    requestCast,
    stopCast,
    sendCastSync,
  };
}

/**
 * Google Cast Receiver hook — loaded ONLY on /cast (or ?cast=1) when registered as a Custom Web Receiver.
 */
export function useGoogleCastReceiver(
  enabled: boolean,
  onSync: (payload: CastSyncPayload) => void
) {
  const onSyncRef = useRef(onSync);
  onSyncRef.current = onSync;
  const [receiverReady, setReceiverReady] = useState(false);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const bootReceiver = () => {
      const rc = window.cast?.framework?.CastReceiverContext?.getInstance();
      if (!rc) return;
      try {
        rc.addCustomMessageListener(CAST_NAMESPACE, (ev) => {
          const data = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
          if (data && typeof data === 'object' && 'state' in data) {
            onSyncRef.current(data as CastSyncPayload);
          }
        });
        rc.start({ disableIdleTimeout: true });
        setReceiverReady(true);
      } catch {
        // Running /cast in a normal browser preview outside Chromecast hardware — still render cleanly
      }
    };

    if (window.cast?.framework?.CastReceiverContext) {
      bootReceiver();
      return;
    }

    if (!document.getElementById('shower-fm-cast-receiver-sdk')) {
      const script = document.createElement('script');
      script.id = 'shower-fm-cast-receiver-sdk';
      script.src = 'https://www.gstatic.com/cast/sdk/libs/caf_receiver/v3/cast_receiver_framework.js';
      script.async = true;
      script.onload = bootReceiver;
      document.head.appendChild(script);
    }
  }, [enabled]);

  return { receiverReady };
}
