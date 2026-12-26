"use client";
import { useCallback, useEffect, useRef, useState } from "react";

type State = "idle" | "starting" | "listening" | "writing";
const MAX_MS = 30_000, SILENCE_MS = 1_600, NO_SPEECH_MS = 8_000, SPEECH_RMS = 0.012;

function why(e: unknown): string {
  switch ((e as Error)?.name) {
    case "NotAllowedError": return "Your microphone is blocked. Allow it from the icon beside the address bar. On a Mac, also check System Settings, Privacy & Security, Microphone.";
    case "NotFoundError": return "No microphone found. Connect one and try again.";
    case "NotReadableError": return "Another app is using your microphone. Close it and try again.";
    default: return "The microphone didn't start. Try again, or type your order.";
  }
}

/**
 * Records from the microphone and returns the transcript. Stops on a second tap, or after a pause in speech.
 * Uses MediaRecorder instead of the browser's SpeechRecognition, which some browsers block or lack.
 */
export function useVoice({ onText, onLevel }: { onText: (text: string) => void; onLevel: (level: number) => void }) {
  const [state, setState] = useState<State>("idle");
  const [note, setNote] = useState<string | null>(null);
  const live = useRef<{ stop: () => void; discard: () => void } | null>(null);
  const cb = useRef({ onText, onLevel });
  cb.current = { onText, onLevel };
  const gone = useRef(false);
  useEffect(() => { gone.current = false; return () => { gone.current = true; live.current?.discard(); }; }, []);

  const start = useCallback(async () => {
    if (live.current) return;
    setNote(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined")
      return setNote(window.isSecureContext ? "This browser can't record audio. Type your order instead." : "Voice needs a secure (https) address, or localhost.");
    setState("starting");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      setNote(why(e));
      return setState("idle");
    }
    const release = () => stream.getTracks().forEach((t) => t.stop());
    if (gone.current) return release();

    const ctx = new AudioContext(), meter = ctx.createAnalyser(), buf = new Float32Array(1024);
    meter.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(meter);
    void ctx.resume();
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((t) => MediaRecorder.isTypeSupported(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type, audioBitsPerSecond: 48_000 } : undefined);
    const chunks: Blob[] = [];
    const t0 = performance.now();
    let lastSpeech = 0, dropped = false;
    const timer = setInterval(() => {
      meter.getFloatTimeDomainData(buf);
      const rms = Math.sqrt(buf.reduce((a, v) => a + v * v, 0) / buf.length), now = performance.now();
      cb.current.onLevel(Math.min(1, rms * 9));
      if (rms > SPEECH_RMS) lastSpeech = now;
      if (now - t0 > MAX_MS || (lastSpeech ? now - lastSpeech > SILENCE_MS : now - t0 > NO_SPEECH_MS)) stop();
    }, 60);
    const stop = () => { if (rec.state !== "inactive") rec.stop(); };
    live.current = { stop, discard: () => { dropped = true; stop(); } };
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      clearInterval(timer);
      release();
      void ctx.close();
      live.current = null;
      if (dropped) return;
      if (!lastSpeech) { // Never transcribe silence: speech models can invent words, and an invented "yes" matters here.
        setNote("Genie heard nothing. Check that the right microphone is selected in your browser.");
        return setState("idle");
      }
      setState("writing");
      try {
        const r = await fetch("/api/voice", { method: "POST", headers: { "content-type": rec.mimeType || "audio/webm" }, body: new Blob(chunks, { type: rec.mimeType }) });
        const d = await r.json().catch(() => ({}));
        if (gone.current) return;
        if (!r.ok) setNote(d.error?.message ?? "Voice isn't working right now. Type your order instead.");
        else if (d.text) cb.current.onText(d.text);
        else setNote("Genie couldn't make that out. Try again, a little closer to the microphone.");
      } catch {
        setNote("No connection. Check your internet and try again.");
      }
      setState("idle");
    };
    rec.start(250);
    setState("listening");
  }, []);
  const stop = useCallback(() => live.current?.stop(), []);
  return { state, note, setNote, start, stop };
}
