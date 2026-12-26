import { useLayoutEffect, useRef, useState } from "react";
import { useRpc } from "@getpaseo/plugin/client";
import { Platform } from "react-native";
import { available, startWebDictation, type Job } from "./web-dictation";
import { dictationRpc, limitSeconds } from "../shared/dictation";

type Options = {
  hostId: string;
  onText: (text: string) => void;
  onError: (message: string) => void;
};

export function useCoreDictation(options: Options) {
  const rpc = useRpc(dictationRpc);
  const callbacks = useRef(options);
  const current = useRef<Job | null>(null);
  const [phase, setPhase] = useState("idle");
  const supported = Platform.OS === "web" && !!options.hostId && available(options.hostId);
  const cancel = () => {
    if (callbacks.current.hostId === options.hostId) current.current?.stop();
  };

  useLayoutEffect(() => { callbacks.current = options; });
  useLayoutEffect(() => {
    setPhase("idle");
    return () => current.current?.stop();
  }, [options.hostId]);

  function start() {
    if (current.current || callbacks.current.hostId !== options.hostId) return;
    if (Platform.OS !== "web" || !supported) {
      options.onError("当前环境无法启用麦克风，请使用系统听写");
      return;
    }
    startWebDictation(options.hostId, current, setPhase, rpc, callbacks);
  }

  return {
    supported, active: phase === "active" || phase === "limit",
    atLimit: phase === "limit", limitSeconds, busy: phase === "busy", start, cancel,
    finish: () => {
      if (callbacks.current.hostId === options.hostId) current.current?.submit?.();
    },
  };
}
