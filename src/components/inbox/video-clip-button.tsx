'use client';

/**
 * Enregistreur de mini-vidéo d'écran (max 30 s, façon Loom, natif navigateur).
 * Utilisable côté conseiller (Inbox) comme côté visiteur (Widget).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@/components/icons';
import { cn } from '@/lib/utils';

const MAX_SECONDS = 30;

export function VideoClipButton({
  disabled,
  onClipReady,
  onError,
  compact = false
}: {
  disabled?: boolean;
  onClipReady: (file: File) => void | Promise<void>;
  onError?: (msg: string) => void;
  compact?: boolean;
}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const cleanup = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      streamRef.current = null;
    }
    recorderRef.current = null;
    setRecording(false);
    setSeconds(0);
  }, []);

  const stop = useCallback(() => {
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {}
    }
  }, []);

  useEffect(() => () => cleanup(), [cleanup]);

  async function start() {
    if (recording || disabled) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getDisplayMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      onError?.('L’enregistrement vidéo d’écran n’est pas pris en charge par ce navigateur.');
      return;
    }

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 15, max: 24 } },
        audio: false
      });
    } catch {
      return;
    }

    const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
        ? 'video/webm;codecs=vp8'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : MediaRecorder.isTypeSupported('video/mp4')
            ? 'video/mp4'
            : '';

    let rec: MediaRecorder;
    try {
      rec = mimeType ? new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 900_000 }) : new MediaRecorder(stream);
    } catch {
      stream.getTracks().forEach((t) => t.stop());
      onError?.('Format vidéo non pris en charge par ce navigateur.');
      return;
    }

    streamRef.current = stream;
    recorderRef.current = rec;
    chunksRef.current = [];

    rec.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      const actualMime = (rec.mimeType || mimeType || 'video/webm').split(';')[0].trim().toLowerCase();
      const normalizedType = actualMime === 'video/mp4' ? 'video/mp4' : 'video/webm';
      const ext = normalizedType === 'video/mp4' ? 'mp4' : 'webm';
      const chunks = chunksRef.current;
      chunksRef.current = [];
      cleanup();
      if (chunks.length === 0) {
        onError?.('La capture vidéo est vide. Réessayez en partageant un onglet ou une fenêtre.');
        return;
      }
      const blob = new Blob(chunks, { type: normalizedType });
      const file = new File([blob], `capture-ecran-${Date.now()}.${ext}`, { type: normalizedType });
      void onClipReady(file);
    };

    const videoTrack = stream.getVideoTracks()[0];
    if (videoTrack) {
      videoTrack.onended = () => stop();
    }

    rec.start(500);
    setRecording(true);
    setSeconds(0);

    let elapsed = 0;
    timerRef.current = setInterval(() => {
      elapsed += 1;
      setSeconds(elapsed);
      if (elapsed >= MAX_SECONDS) {
        stop();
      }
    }, 1000);
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={recording ? stop : start}
      title={recording ? 'Arrêter et joindre la capture vidéo' : 'Enregistrer une mini-vidéo d’écran (30 s max)'}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg transition-colors disabled:opacity-40',
        recording
          ? 'bg-coral-600 px-2 py-1 text-2xs font-semibold text-white hover:bg-coral-700'
          : compact
            ? 'h-8 w-8 justify-center text-ink-500 hover:bg-mist-100 hover:text-ink'
            : 'h-7 px-2 text-xs text-ink-500 hover:bg-mist-100 hover:text-ink'
      )}
    >
      {recording ? (
        <>
          <span className="h-2 w-2 rounded-full bg-white animate-pulse" aria-hidden />
          <span className="font-mono tabular-nums">
            0:{String(seconds).padStart(2, '0')} / 0:{MAX_SECONDS}
          </span>
        </>
      ) : (
        <Icon name="monitor" className="h-4 w-4" />
      )}
    </button>
  );
}
