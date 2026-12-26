// Only intercept the SDK used by native-session.stopAgent. No daemon or external host.
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
let stop, onConnect;
export function interceptStop(t, callback, connect) {
  const hook = registerHooks({
    resolve(id, context, next) {
      if (id === "@getpaseo/client/node" && context.parentURL?.endsWith("/server/native-session.ts"))
        return { shortCircuit: true, url: import.meta.url };
      return next(id, context);
    },
  });
  stop = callback;
  onConnect = connect;
  t.after(() => {
    stop = onConnect = undefined;
    hook.deregister();
  });
}
export function createHostClient() {
  return {
    connect: async () => onConnect?.(),
    close: async () => {},
    getLastServerInfoMessage: () => ({ serverId: "mini" }),
    cancelAgent: async (id) => {
      assert.ok(stop);
      await stop(id);
    },
  };
}
