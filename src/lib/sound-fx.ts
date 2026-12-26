import { getFeatureFlags } from "./feature-settings";

/**
 * Zero-dependency Web Audio API kassa ovozlari (Oflayn ishlaydi)
 * Dasturchi: MuzaffarZed
 */

let audioCtx: AudioContext | null = null;

function getCtx(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!audioCtx) {
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    audioCtx = new Ctor();
  }
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

export function playPosSound(kind: "scan" | "add" | "checkout" | "alert"): void {
  try {
    if (!getFeatureFlags().soundFeedback) return;
    const ctx = getCtx();
    if (!ctx) return;
    const now = ctx.currentTime;

    const tone = (freq: number, startOffset: number, dur: number, vol = 0.06, type: OscillatorType = "sine") => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(vol, now + startOffset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + dur + 0.02);
    };

    if (kind === "scan") {
      tone(1320, 0, 0.08, 0.08, "triangle");
    } else if (kind === "add") {
      tone(780, 0, 0.045, 0.035, "sine");
    } else if (kind === "checkout") {
      tone(660, 0, 0.08, 0.06, "sine");
      tone(990, 0.075, 0.12, 0.07, "sine");
    } else if (kind === "alert") {
      // Bright 4-note delivery chime (C5-E5-G5-C6) for urgent new Telegram orders
      tone(523.25, 0.0, 0.14, 0.09, "triangle");
      tone(659.25, 0.11, 0.14, 0.09, "triangle");
      tone(783.99, 0.22, 0.16, 0.09, "triangle");
      tone(1046.5, 0.34, 0.28, 0.1, "sine");
    }
  } catch {
    // Silent fallback when Web Audio is restricted
  }
}
