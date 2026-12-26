/// <reference lib="dom" />
import { limitSeconds, maxSamples } from "../shared/dictation";

export type Job = { stop: () => void; submit?: () => void };

// Browser capability failures last only for this loaded plugin session.
const unsupportedHosts = new Set<string>();

export function available(hostId: string) {
  if (unsupportedHosts.has(hostId)) return false;
  return typeof window !== "undefined" && window.isSecureContext === true &&
    typeof navigator !== "undefined" && typeof document !== "undefined" &&
    typeof btoa === "function" && !!navigator.userActivation && !!navigator.mediaDevices?.getUserMedia && typeof AudioContext === "function" &&
    typeof AudioContext.prototype.createScriptProcessor === "function" &&
    typeof window.crypto?.randomUUID === "function";
}

export function startWebDictation(
  hostId: string,
  current: { current: Job | null },
  setPhase: (phase: string) => void,
  rpc: (input: { hostId: string; created: number; id: string; audio: string }) => Promise<{ text: string }>,
  callbacks: { current: { onText(text: string): void; onError(message: string): void } },
) {
  if (!available(hostId) || !navigator.userActivation.isActive || document.hidden) {
    callbacks.current.onError("当前环境无法启用麦克风，请使用系统听写");
    return;
  }
  let stream: MediaStream | undefined;
  let context: AudioContext | undefined;
  let processor: ScriptProcessorNode | undefined;
  let timer: number;
  const samples = new Uint8Array(maxSamples * 2);
  let length = 0;
  function stopCapture() {
    window.clearTimeout(timer);
    if (processor) {
      processor.onaudioprocess = null;
      processor.disconnect();
    }
    stream?.getTracks().forEach(track => track.stop());
    void context?.close().catch(() => {});
    processor = undefined;
    context = undefined;
    stream = undefined;
  }
  function release() {
    stopCapture();
    samples.fill(0);
    window.removeEventListener("pagehide", job.stop);
    document.removeEventListener("visibilitychange", hidden);
  }
  function hidden() {
    if (document.hidden) job.stop();
  }
  const job: Job = {
    stop() {
      if (current.current !== job) return;
      current.current = null;
      release();
      setPhase("idle");
    },
  };
  function hold() {
    if (current.current !== job || !processor) return;
    stopCapture();
    setPhase("limit");
  }
  function fail() {
    if (current.current !== job) return;
    job.stop();
    callbacks.current.onError("麦克风或所选宿主转写不可用，请检查权限或使用系统听写");
  }
  current.current = job;
  setPhase("busy");
  window.addEventListener("pagehide", job.stop);
  document.addEventListener("visibilitychange", hidden);
  timer = window.setTimeout(fail, 15000);
  async function record() {
    try {
      context = new AudioContext({ sampleRate: 16000 });
      if (context.sampleRate !== 16000) throw new Error("unsupported sample rate");
    } catch {
      if (current.current !== job) return;
      unsupportedHosts.add(hostId);
      job.stop();
      // Ensure a render even when React batches idle → busy → idle.
      setPhase("unsupported");
      callbacks.current.onError("当前环境不支持 16 kHz 录音，请使用系统听写");
      return;
    }
    const [, media] = await Promise.all([
      context.resume(),
      navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false }).then(value => {
        if (current.current !== job) value.getTracks().forEach(track => track.stop());
        else stream = value;
        return value;
      }),
    ]);
    if (current.current !== job) return;
    if (!context || context.state !== "running") throw new Error();
    const source = context.createMediaStreamSource(media);
    processor = context.createScriptProcessor(2048, 1, 1);
    const view = new DataView(samples.buffer);
    processor.onaudioprocess = event => {
      if (current.current !== job || !processor) return;
      for (const value of event.inputBuffer.getChannelData(0)) {
        if (length >= maxSamples) return hold();
        view.setInt16(length++ * 2, Math.max(-32768, Math.min(32767, value * 32768)), true);
      }
      if (length === maxSamples) hold();
    };
    source.connect(processor);
    processor.connect(context.destination);
    window.clearTimeout(timer);
    timer = window.setTimeout(hold, limitSeconds * 1000);
    setPhase("active");
    job.submit = async () => {
      job.submit = undefined;
      try {
        if (length < 1600) return fail();
        let raw = "";
        for (const byte of samples.subarray(0, length * 2)) raw += String.fromCharCode(byte);
        stopCapture();
        samples.fill(0);
        setPhase("busy");
        timer = window.setTimeout(fail, 25000);
        const { text } = await rpc({
          hostId, created: Date.now(), id: window.crypto.randomUUID(), audio: btoa(raw),
        });
        if (current.current !== job) return;
        job.stop();
        callbacks.current.onText(text);
      } catch { fail(); }
    };
  }
  void record().catch(fail);
}
