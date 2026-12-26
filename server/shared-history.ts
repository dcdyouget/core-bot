import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readdir, readFile, unlink, lstat } from "node:fs/promises";
import { watch, type FSWatcher } from "node:fs";
import { join } from "node:path";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export type Delta = { key: string; value: unknown };
export type Channel = {
  peer: string;
  outgoing: () => Iterable<Delta>;
  seal: (key: string, value: unknown) => unknown;
  accept: (key: string, value: unknown) => Promise<void>;
};

// Private pairwise mailboxes under the shared root. A complete file is
// authenticated for one direction and one name. No mutable shared manifest.
export class SharedHistory {
  private watches: FSWatcher[] = [];
  private timer?: ReturnType<typeof setInterval>;
  private wake?: ReturnType<typeof setTimeout>;
  private pending = Promise.resolve();
  private processed = new Set<string>();
  private closed = false;
  private base: string;
  private self: string;
  private channels: Channel[];
  constructor(base: string, self: string, channels: Channel[]) {
    this.base = base;
    this.self = self;
    this.channels = channels;
  }
  private async directory(from: string, to: string) {
    let path = this.base;
    for (const part of ["history-v3", hash(from), hash(to)]) {
      path = join(path, part);
      await mkdir(path, { recursive: true, mode: 0o700 });
      if (!(await lstat(path)).isDirectory()) throw Error("无效的共享区");
    }
    return path;
  }
  async start() {
    for (const { peer } of this.channels) {
      try {
        const dir = await this.directory(peer, this.self);
        if (this.closed) return;
        const watcher = watch(dir, { persistent: false }, () => this.request());
        watcher.on("error", () => watcher.close());
        this.watches.push(watcher);
      } catch {
        /* Periodic reconciliation also works without fs.watch. */
      }
    }
    if (this.closed) return;
    this.timer = setInterval(() => this.request(), 15000);
    this.timer.unref();
    await this.flush();
  }
  request() {
    if (this.closed || this.wake) return;
    this.wake = setTimeout(() => {
      this.wake = undefined;
      void this.flush();
    }, 300);
    this.wake.unref();
  }
  flush() {
    this.pending = this.pending.then(async () => {
      if (this.closed) return;
      await Promise.all(
        this.channels.map(async (channel) => {
          try {
            const dir = await this.directory(this.self, channel.peer);
            for (const item of channel.outgoing()) {
              if (this.closed) return;
              const key = hash(item.key);
              const file = join(dir, key + ".delta");
              if (this.processed.has(file)) continue;
              const tmp = join(dir, "." + randomUUID());
              const data = JSON.stringify(channel.seal(key, item.value)) + "\n";
              try {
                const fd = await open(tmp, "wx", 0o600);
                try {
                  await fd.writeFile(data);
                  await fd.sync();
                } finally {
                  await fd.close();
                }
                await link(tmp, file).catch((e) => {
                  if (e.code !== "EEXIST") throw e;
                });
                this.processed.add(file);
              } finally {
                await unlink(tmp).catch(() => {});
              }
            }
          } catch {
            /* Keep uncommitted rows in the private outbox. */
          }
          try {
            const dir = await this.directory(channel.peer, this.self);
            for (const name of await readdir(dir)) {
              if (this.closed) return;
              const file = join(dir, name);
              if (!/^[a-f0-9]{64}\.delta$/.test(name) || this.processed.has(file)) continue;
              try {
                const stat = await lstat(file);
                if (!stat.isFile() || stat.size > 2600000) continue;
                const data = await readFile(file, "utf8");
                if (!data.endsWith("\n")) continue;
                await channel.accept(name.slice(0, 64), JSON.parse(data));
                this.processed.add(file);
              } catch {
                /* A delayed replacement can repair just this fragment. */
              }
            }
          } catch {
            /* An offline source cannot block another device. */
          }
        }),
      );
    });
    return this.pending;
  }
  dispose() {
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.wake);
    for (const watcher of this.watches) watcher.close();
    return this.pending;
  }
}
