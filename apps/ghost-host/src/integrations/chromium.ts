import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { releaseDirectoryOf } from "../update/storage.ts";

function verify(app: string) {
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", "-R",
    '=anchor apple generic and certificate leaf[subject.OU] = "B9A88FL5XJ" and identifier "io.ungoogled-software.ungoogled-chromium"', app]);
}

function archiveDigest(release: string): string {
  return execFileSync("/usr/bin/shasum", ["-a", "256", join(release, "chromium.zip")], { encoding: "utf8" }).slice(0, 64);
}

/** Name of the directory a release's `chromium.zip` is extracted into under `<root>/browser`; null when it bundles none. */
export function chromiumExtractionName(release: string): string | null {
  return existsSync(join(release, "chromium.zip")) ? `chromium-${archiveDigest(release)}` : null;
}

// The release manifest accepts regular files only. Keep framework symlinks inside
// the signed payload's zip, and never modify the installed release directory.
export function bundledChromium(base: string, release = releaseDirectoryOf(process.execPath)): string | undefined {
  if (!release) return undefined;
  const target = join(base, `chromium-${archiveDigest(release)}`);
  const app = "Chromium.app";
  const executable = join(target, app, "Contents/MacOS/Chromium");
  if (!existsSync(target)) {
    const staging = mkdtempSync(join(base, ".chromium-"));
    try {
      execFileSync("/usr/bin/ditto", ["-x", "-k", join(release, "chromium.zip"), staging]);
      verify(join(staging, app));
      renameSync(staging, target);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } else verify(join(target, app));
  if (!existsSync(executable)) throw new Error("Missing bundled Chromium executable");
  return executable;
}
