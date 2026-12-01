/**
 * MUSIC AND PAGE SOUND (plan v3.3 §4.5; Owner-approved preview).
 *
 *  · Music starts ONLY after the tap on "Read now" and fades in over about 3 seconds. ♪ is on by default when the
 *    issue has music; the choice is remembered on the device.
 *  · Page sound is a separate switch, OFF by default, remembered.
 *  · Volume and fades go through Web Audio, because iPhones ignore a web page's own volume changes.
 *  · Pauses when the tab or app is left; fades out when the book is closed; a broken file hides the ♪ button.
 *
 * The music file comes from the media CDN (mediaUrlFor). It is requested with CORS so Web Audio may read it;
 * if the CDN refuses CORS (another site address, the app), it plays as a plain audio element with a stepped
 * volume fade instead. Only a file that fails both ways hides the ♪ button — never a silent "on" button.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { deviceStore, readPref, writePref } from "@/lib/magazine/reader/readingState";

const isBool = (v: unknown): v is boolean => typeof v === "boolean";
type AudioCtor = typeof AudioContext;

export interface ReaderAudio {
  /** The issue has music and it has not failed. */
  hasMusic: boolean;
  musicOn: boolean;
  pageSoundOn: boolean;
  /** Call from the "Read now" tap (a user gesture): starts the music with a 3 s fade-in. */
  start(): void;
  toggleMusic(): void;
  togglePageSound(): void;
  /** One soft paper sound (only when page sound is on). */
  rustle(): void;
  /** Fade out (closing the book). */
  stop(): void;
}

export function useReaderAudio(musicUrl: string | null, volume: number): ReaderAudio {
  const store = deviceStore();
  const [musicOn, setMusicOn] = useState(() => readPref(store, "music", true, isBool));
  const [pageSoundOn, setPageSoundOn] = useState(() => readPref(store, "pagesound", false, isBool));
  const [broken, setBroken] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const elRef = useRef<HTMLAudioElement | null>(null);
  const startedRef = useRef(false);
  const fellBackRef = useRef(false);
  const onRef = useRef(musicOn);
  onRef.current = musicOn;
  const vol = Math.min(1, Math.max(0, Number.isFinite(volume) ? volume : 0.25));

  const ctx = useCallback((): AudioContext | null => {
    if (ctxRef.current) return ctxRef.current;
    const C = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioCtor }).webkitAudioContext) as AudioCtor | undefined;
    if (!C) return null;
    try {
      ctxRef.current = new C();
    } catch {
      return null;
    }
    return ctxRef.current;
  }, []);

  const stepRef = useRef<number | null>(null);
  const ramp = useCallback((to: number, sec: number) => {
    const c = ctxRef.current;
    const g = gainRef.current;
    if (!g) {
      // Plain-element fallback (no CORS from the media CDN): fade by stepping the element's own volume.
      // iPhones ignore it (music then plays at the phone's volume); Android and desktop fade normally.
      const el = elRef.current;
      if (!el) return;
      // A short chain of timeouts (ends by itself after `sec`), not a repeating interval (P10 rule).
      if (stepRef.current !== null) window.clearTimeout(stepRef.current);
      const from = el.volume;
      const steps = Math.max(1, Math.round(sec * 20));
      let i = 0;
      const step = () => {
        i++;
        el.volume = Math.min(1, Math.max(0, from + ((to - from) * i) / steps));
        stepRef.current = i < steps ? window.setTimeout(step, 50) : null;
      };
      stepRef.current = window.setTimeout(step, 50);
      return;
    }
    if (!c) return;
    const t = c.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(g.gain.value, t);
    g.gain.linearRampToValueAtTime(to, t + sec);
  }, []);

  const start = useCallback(() => {
    if (!musicUrl || broken) return;
    const c = ctx();
    if (!c) return;
    void c.resume().catch(() => {});
    if (!startedRef.current) {
      startedRef.current = true;
      try {
        const el = new Audio();
        el.crossOrigin = "anonymous";
        el.loop = true;
        el.preload = "auto";
        el.src = musicUrl;
        el.addEventListener("error", () => {
          // The CDN refused the CORS read (e.g. another site address or the app): play the file plainly instead.
          if (fellBackRef.current) return setBroken(true);
          fellBackRef.current = true;
          gainRef.current = null;
          const plain = new Audio();
          plain.loop = true;
          plain.preload = "auto";
          plain.volume = 0;
          plain.src = musicUrl;
          plain.addEventListener("error", () => setBroken(true));
          elRef.current = plain;
          if (onRef.current && !document.hidden) {
            void plain.play().catch(() => {});
            ramp(vol, 3);
          }
        });
        const src = c.createMediaElementSource(el);
        const g = c.createGain();
        g.gain.value = 0;
        src.connect(g);
        g.connect(c.destination);
        elRef.current = el;
        gainRef.current = g;
      } catch {
        setBroken(true);
        return;
      }
    }
    if (onRef.current) {
      void elRef.current?.play().catch(() => {});
      ramp(vol, 3);
    }
  }, [musicUrl, broken, ctx, ramp, vol]);

  const toggleMusic = useCallback(() => {
    setMusicOn((on) => {
      const next = !on;
      writePref(deviceStore(), "music", next);
      onRef.current = next;
      if (next) {
        if (!startedRef.current) start();
        else {
          void ctxRef.current?.resume().catch(() => {});
          void elRef.current?.play().catch(() => {});
          ramp(vol, 0.6);
        }
      } else ramp(0, 0.6);
      return next;
    });
  }, [start, ramp, vol]);

  const togglePageSound = useCallback(() => {
    setPageSoundOn((on) => {
      writePref(deviceStore(), "pagesound", !on);
      return !on;
    });
  }, []);

  const pageRef = useRef(pageSoundOn);
  pageRef.current = pageSoundOn;
  const rustle = useCallback(() => {
    if (!pageRef.current) return;
    const c = ctx();
    if (!c) return;
    void c.resume().catch(() => {});
    try {
      const t = c.currentTime;
      const len = Math.floor(c.sampleRate * 0.45);
      const b = c.createBuffer(1, len, c.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(Math.sin((Math.PI * i) / len), 1.5);
      const s = c.createBufferSource();
      s.buffer = b;
      const f = c.createBiquadFilter();
      f.type = "bandpass";
      f.Q.value = 0.8;
      f.frequency.setValueAtTime(1600, t);
      f.frequency.linearRampToValueAtTime(3600, t + 0.4);
      const g = c.createGain();
      g.gain.value = 0.18;
      s.connect(f);
      f.connect(g);
      g.connect(c.destination);
      s.start(t);
    } catch {
      /* no sound is fine */
    }
  }, [ctx]);

  const stop = useCallback(() => {
    ramp(0, 1.2);
    const el = elRef.current;
    window.setTimeout(() => el?.pause(), 1300);
  }, [ramp]);

  // Pause when the tab or app is left; carry on when it comes back.
  useEffect(() => {
    const onVis = () => {
      const c = ctxRef.current;
      if (!c) return;
      if (document.hidden) {
        elRef.current?.pause();
        void c.suspend().catch(() => {});
      } else if (startedRef.current) {
        void c.resume().catch(() => {});
        if (onRef.current) void elRef.current?.play().catch(() => {});
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  // Leaving the reader: silence and let go of the audio device.
  useEffect(
    () => () => {
      try {
        if (stepRef.current !== null) window.clearTimeout(stepRef.current);
        elRef.current?.pause();
        if (elRef.current) elRef.current.src = "";
        void ctxRef.current?.close().catch(() => {});
      } catch {
        /* already gone */
      }
      ctxRef.current = null;
    },
    [],
  );

  return { hasMusic: !!musicUrl && !broken, musicOn, pageSoundOn, start, toggleMusic, togglePageSound, rustle, stop };
}
