"""Run locally on each approved host only after release."""
from pathlib import Path
from hashlib import sha256
import io, json, os, re, stat, subprocess, sys, zipfile

def check(ok, message):
    if not ok:
        raise ValueError(message)

def digest(path):
    return sha256(path.read_bytes()).hexdigest()

def verify(root, manifest):
    files = {}
    for line in (root / manifest).read_text().splitlines():
        sha, name = line.split("  ", 1)
        check(name not in files and safe(name), "invalid manifest")
        check(digest(root / name) == sha, "digest mismatch")
        files[name] = sha
    return files

def safe(name):
    return all(re.fullmatch(r"[A-Za-z0-9_.@+-]+", part) and part not in (".", "..")
               and not part.endswith(".") for part in name.split("/"))

def prepare(archive, expected, build):
    data = Path(archive).read_bytes()
    check(sha256(data).hexdigest() == expected, "archive mismatch")
    os.umask(0o077)
    parent = Path.home() / "PaseoPlugins"
    check(parent.resolve() == parent, "unexpected parent")
    target = parent / ("CB-live-" + expected[:12])
    root = target / "core-bot"
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        seen = set()
        for entry in z.infolist():
            name = entry.filename.rstrip("/")
            check(safe(name) and (name == "core-bot" or name.startswith("core-bot/"))
                  and name.lower() not in seen and not stat.S_ISLNK(entry.external_attr >> 16)
                  and "node_modules" not in name.lower().split("/"), "unsafe archive")
            seen.add(name.lower())
        target.mkdir(mode=0o700)
        z.extractall(target)
    check(json.loads((root / "BUILD.json").read_text())["build"] == build, "build mismatch")
    check(json.loads((root / "paseo-plugin.json").read_text())["id"] == "core-bot", "id mismatch")
    files = verify(root, "SHA256SUMS.txt")
    cli = "scripts/core-bot-chat-login.mjs"
    check(cli in files and cli in verify(root, "source.sha256"), "missing login CLI")
    check("package-lock.json" in verify(root, "lock.sha256"), "lock missing")
    verify(root, "runtime.sha256")
    npm = ["cmd.exe", "/d", "/c", "npm.cmd"] if os.name == "nt" else ["npm"]
    subprocess.run(npm + ["ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
                          "--logs-max=0"], cwd=root, check=True)
    subprocess.run(["node", "node_modules/typescript/bin/tsc", "--noEmit"], cwd=root, check=True)
    verify(root, "SHA256SUMS.txt")
    verify(root, "runtime.sha256")
    verify(root, "lock.sha256")
    receipt = dict(path=str(root), build=build, packageSha256=expected,
                   fingerprint=digest(root / "runtime.sha256"), lock=digest(root / "package-lock.json"),
                   cliSha256=files[cli], manualCommand='node "' + str(root / cli) + '"')
    with (target / "prepared.json").open("x") as f:
        json.dump(receipt, f, indent=2)
    print(receipt["manualCommand"])

if __name__ == "__main__":
    prepare(*sys.argv[1:])
