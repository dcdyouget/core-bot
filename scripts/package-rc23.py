"""Build and exercise the RC2.3 ZIP from the working tree. No installation or login."""
import argparse
from collections import Counter
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parent.parent
OUTPUTS = ROOT / "outputs"
BATCH = "CB-261226-E53E"
OLD = OUTPUTS / (BATCH + "-RC2.2")
FINAL = OUTPUTS / (BATCH + "-RC2.3")
DEV = OUTPUTS / "CB-RC23-DEV"
INSTALL = OUTPUTS / "CB-RC23-INSTALL"
PROJECTION = OUTPUTS / "CB-RC23-QA/evidence/models/projection.json"
LOGIN = "scripts/core-bot-chat-login.mjs"
WEB = "0d69513cbf54152429c320919523a85ec45c8c2278432efa14f7ea37c2b281e5"
OLD_ZIP = "25c40410e4b8959024696314cc4811022553e718dfe3957fb18ffcc64c9bd2d2"
OLD_SOURCE = "d251c03346c7148ef4849027af640220a952fe4e350e00272932a39718360c7f"
PREPARE = "316f6f6878fe872d45c988da334e3384dfd8d1d3d2c02fee59eb2991c168c967"
PROJECTION_SHA = "2ac640a4072158ccba8630056a0d2d55963cd81d20f757525c4817dc39f3c640"
APP = "/Applications/Paseo.app/Contents/Resources"
NEW = set("""
client/composer-bar.tsx client/dictation.ts client/web-dictation.ts docs/RC2.3.md
scripts/core-bot-chat-login.mjs scripts/rc23-chat-loop.mjs scripts/rc23-bundles.mjs scripts/package-rc23.py
server/chat-isolation-home.ts server/composer-options.ts server/dictation.ts shared/dictation.ts
tests/rc23-chat-login.test.mjs tests/rc23-chat.test.mjs tests/rc23-composer-preview.cjs
tests/rc23-dictation-controls.test.mjs tests/rc23-dictation.test.mjs tests/rc23-options-entry.test.mjs
tests/rc23-options-projection.mjs tests/rc23-options.test.mjs
""".split())
EDITED = set("""
client/controls.tsx client/conversation.tsx client/state.ts client/web.ts index.server.ts
server/context-builder.ts server/host-registry.ts server/message-identity.ts server/message-inbox.ts
server/restricted-chat.ts server/worker-manager.ts shared/attachments.ts shared/contracts.ts
tests/boundaries.test.mjs tests/rc2-composer.test.mjs tests/v3-archive-entry.test.mjs
""".split())
REPORTER = """import { relative } from 'node:path';
export default async function* report(events) {
  const rows = [];
  for await (const {type, data} of events) {
    if (type !== 'test:pass' && type !== 'test:fail') continue;
    rows.push({file:relative(process.cwd(),data.file), name:data.name,
      status:type === 'test:fail' ? 'failed' : data.skip || data.todo ? 'skipped' : 'passed'});
  }
  yield JSON.stringify(rows, null, 2) + '\\n';
}
"""


def require(ok, detail):
    if not ok:
        raise RuntimeError(detail)


def encoded(value):
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode()


def digest(data):
    return sha256(data).hexdigest()


def sha(path):
    return digest(path.read_bytes())


def read(path):
    return json.loads(path.read_bytes())


def save(path, value):
    path.write_bytes(encoded(value))


def safe(name):
    return all(re.fullmatch(r"[A-Za-z0-9_@.+-]+", p) and not p.endswith(".")
               and p.lower() not in ("node_modules", ".git") for p in name.split("/"))


def manifest(items):
    return "".join(items[k] + "  " + k + "\n" for k in sorted(items)).encode()


def entries(path):
    result = {}
    for line in path.read_text().splitlines():
        value, name = line.split("  ", 1)
        require(safe(name) and name not in result and re.fullmatch("[a-f0-9]{64}", value), name)
        result[name] = value
    return result


def verify(folder, files):
    for name, expected in files.items():
        p = folder / name
        require(safe(name) and p.resolve() == p and p.is_file() and sha(p) == expected, "hash mismatch " + name)


def base():
    old = read(OLD / "candidate.json")
    require(old["build"] == BATCH + "-RC2.2-d251c03346c7", "unexpected RC2.2")
    require(old["archive"] == "core-bot-" + old["build"] + ".zip", "baseline ZIP path")
    require(sha(OLD / old["archive"]) == old["sha256"] == OLD_ZIP, "baseline ZIP")
    require(sha(OLD / "source.sha256") == old["sourceManifestSHA256"] == OLD_SOURCE, "baseline sources")
    verify(OLD, entries(OLD / "DELIVERY.sha256"))
    require(sha(INSTALL / "prepare.py") == PREPARE, "installer has changed")
    require(sha(PROJECTION) == PROJECTION_SHA, "offline projection has changed")
    return old, entries(OLD / "source.sha256")


def source(baseline):
    names = set(baseline) | NEW
    observed = set()
    for d in ("client", "server", "shared", "docs", "tests", "scripts"):
        require((ROOT / d).resolve() == ROOT / d, "unexpected source alias " + d)
        for p in (ROOT / d).rglob("*"):
            require(not p.is_symlink(), "unexpected symlink " + str(p))
            if not p.is_dir():
                observed.add(p.relative_to(ROOT).as_posix())
    observed.update(p.name for p in ROOT.iterdir() if p.is_file())
    require(names == observed, "unexpected or missing source paths " + str(sorted(names ^ observed)))
    require(len({n.lower() for n in names}) == len(names), "case collision")
    data = {}
    for n in sorted(names):
        p = ROOT / n
        require(p.resolve() == p and p.is_file() and safe(n), n)
        data[n] = p.read_bytes()
    hashes = {k: digest(v) for k, v in data.items()}
    diff = {k for k in baseline if hashes[k] != baseline[k]}
    require(diff == EDITED, "RC2.2 delta changed " + str(sorted(EDITED ^ diff)))
    require(hashes["client/web.ts"] == WEB, "unapproved Esc handler")
    require(hashes["scripts/rc23-chat-loop.mjs"] == "7dcd49e81aa68ce89c07bf14a89ce97eecc2dfbff25cd8cc005a88e9d4b2d61d", "review loopback fixture")
    require(b"registerDictation(server, () => runtime?.hostRegistry.getSelf().serverId)" in data["index.server.ts"], "dictation registration")
    require(b"lastChatUsage" in data["shared/contracts.ts"] and b"onUsage" in data["server/restricted-chat.ts"], "usage wiring")
    return data, hashes


def assemble(out, old, data, hashes):
    runtime = {n for n in hashes if n.startswith(("server/", "client/", "shared/"))}
    runtime.update({"index.server.ts", "index.client.tsx", "package.json", "paseo-plugin.json", "package-lock.json", LOGIN})
    require(set(entries(OLD / "runtime.sha256")) <= runtime, "missing existing runtime")
    tests = {n for n in hashes if n.startswith(("tests/", "scripts/"))}
    files = data.copy()
    for label, names in [("source", hashes), ("runtime", runtime), ("tests", tests), ("lock", ["package-lock.json"])]:
        name = label + ".sha256"
        files[name] = manifest({k: hashes[k] for k in names})
        (out / name).write_bytes(files[name])
    snapshot = digest(files["source.sha256"])
    tag = BATCH + "-RC2.3-" + snapshot[:12]
    b = dict(build=tag, baselineBuild=old["build"], baselineArchiveSHA256=OLD_ZIP,
             batch=BATCH, status="QA candidate", sourceSnapshot="WS-" + snapshot[:12],
             baseCommitForReference=old["baseCommitForReference"], baselineManifestSHA256=OLD_SOURCE,
             sourceManifestSHA256=snapshot, runtimeManifestSHA256=digest(files["runtime.sha256"]),
             testSourceManifestSHA256=digest(files["tests.sha256"]), lockSHA256=hashes["package-lock.json"],
             cliSha256=hashes[LOGIN], sourceFiles=len(hashes), runtimeFiles=len(runtime),
             testFiles=sum(k.endswith(".test.mjs") for k in hashes), plugin="core-bot",
             requires=json.loads(files["paseo-plugin.json"])["requirements"], archiveRoot="core-bot",
             dependencies="npm ci --offline --ignore-scripts --no-audit --no-fund from a verified cache",
             newFiles=sorted(NEW))
    require(b["lockSHA256"] == old["lockSHA256"], "lock drift")
    save(out / "BUILD.json", b)
    files["BUILD.json"] = encoded(b)
    files["SHA256SUMS.txt"] = manifest({k: digest(v) for k, v in files.items()})
    (out / "files.sha256").write_bytes(manifest({k: digest(v) for k, v in files.items()}))
    archive = out / ("core-bot-" + tag + ".zip")
    def pack(path):
        with zipfile.ZipFile(path, "x") as z:
            for file, data_bytes in sorted(files.items()):
                item = zipfile.ZipInfo("core-bot/" + file, (2026, 12, 27, 0, 0, 0))
                item.create_system = 3
                item.external_attr = 0o100644 << 16
                z.writestr(item, data_bytes, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    pack(archive)
    with zipfile.ZipFile(archive) as z:
        require(z.testzip() is None and len(z.infolist()) == len(files), "ZIP CRC or count")
        require(all(z.read("core-bot/" + n) == blob for n, blob in files.items()), "ZIP content")
    h = sha(archive)
    (out / (archive.name + ".sha256")).write_bytes(manifest({archive.name: h}))
    save(out / "candidate.json", {**b, "archive": archive.name, "sha256": h, "archiveFileCount": len(files)})
    fields = dict(build=tag, packageSha256=h, fingerprint=b["runtimeManifestSHA256"], lock=b["lockSHA256"], cliSha256=b["cliSha256"])
    save(out / "RELEASE.json", fields)
    save(out / "ARTIFACT.json", {"构建编号": tag, "归档": archive.name, "ZIP SHA-256": h,
                                  "依赖锁 SHA-256": b["lockSHA256"], "运行清单 SHA-256": fields["fingerprint"],
                                  "登录脚本 SHA-256": fields["cliSha256"]})
    return archive, fields, pack
