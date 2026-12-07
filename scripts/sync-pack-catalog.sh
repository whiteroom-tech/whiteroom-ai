#!/usr/bin/env bash
# Copies the engine's industry pack catalog (apps/engine/src/packs/*.ts) into
# apps/dashboard/src/lib/sandbox/industry/catalog.json for the Sandbox
# recommendation, with the practice tasks' test tool names (from the engine's
# packs/practice-tools.ts) so they are never suggested. SOURCE.txt records the
# engine commit and the file's sha256 (checked by
# apps/dashboard/src/__tests__/industry-recommendation.test.ts, so a hand edit
# fails CI).
#
# This repo is public. Until counsel has read a pack's rule mapping (decision
# D10 in the Industry checks spec), the copy leaves out every `refs` list and
# the pack's `sources`. Set INCLUDE_REFS=true below only after that read.
#
#   ENGINE_DIR=<a checkout of the engine> scripts/sync-pack-catalog.sh <engine-sha>
#
# Needs Node 22.18+ (it reads the pack files with Node's own type stripping).
set -euo pipefail

INCLUDE_REFS=false

# Tests only: SYNC_OUT_DIR writes somewhere other than the committed copy, and
# only there may SYNC_INCLUDE_REFS override the switch above.
if [ -n "${SYNC_OUT_DIR:-}" ] && [ -n "${SYNC_INCLUDE_REFS:-}" ]; then INCLUDE_REFS="$SYNC_INCLUDE_REFS"; fi

sha="${1:?usage: ENGINE_DIR=<engine checkout> $0 <engine-sha>}"
: "${ENGINE_DIR:?set ENGINE_DIR to a checkout of the engine}"
out="${SYNC_OUT_DIR:-$(cd "$(dirname "$0")/.." && pwd)/apps/dashboard/src/lib/sandbox/industry}"
full="$(git -C "$ENGINE_DIR" rev-parse --verify "$sha^{commit}")"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Each pack file and practice-tools.ts, as committed (index.ts only lists the
# packs). They are data and import types only.
mkdir -p "$tmp/packs"
# Subfolders too (packs/sources/: shared rule sources). Node's type stripping
# doesn't map the engine's "./x.js" specifiers to x.ts, so the copy does (any
# relative "./x.js" or '../x.js' string: static, side-effect, dynamic, re-export).
for f in $(git -C "$ENGINE_DIR" ls-tree -r --name-only "$full" apps/engine/src/packs/); do
  rel="${f#apps/engine/src/packs/}"
  [ "$rel" = index.ts ] && continue
  case "$rel" in *.ts) mkdir -p "$tmp/packs/$(dirname "$rel")"
    git -C "$ENGINE_DIR" show "$full:$f" | sed -E "s#([\"'])(\.\.?/[^\"']+)\.js([\"'])#\1\2.ts\3#g" > "$tmp/packs/$rel" ;; esac
done

INCLUDE_REFS="$INCLUDE_REFS" node --no-warnings --experimental-strip-types --input-type=module - "$tmp" "$out/catalog.json" <<'JS'
import { readdirSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
const [dir, dest] = process.argv.slice(2);
const refs = process.env.INCLUDE_REFS === "true";
const packs = [];
for (const f of readdirSync(`${dir}/packs`).filter((f) => f.endsWith(".ts")).sort()) {
  const mod = await import(pathToFileURL(`${dir}/packs/${f}`).href);
  for (const v of Object.values(mod)) if (v && typeof v === "object" && typeof v.id === "string" && Array.isArray(v.checks)) packs.push(v);
}
if (!packs.length) throw new Error("no packs found");
const withRefs = (o, r) => (refs ? { ...o, refs: r } : o);
const copy = packs.sort((a, b) => a.id.localeCompare(b.id)).map((p) => ({
  id: p.id, version: p.version, name: p.name,
  // The industry's practice task (Phase 2), so the industry test's rows read only that task's checks.
  ...(p.practiceScenario && { task: p.practiceScenario }),
  ...(refs && { sources: p.sources }),
  questions: p.questions.map((q) => ({ id: q.id, label: q.label })),
  checks: p.checks.map((c) => withRefs({ id: c.id, check: c.check, label: c.label, ...(c.question && { question: c.question }) }, c.refs)),
  agentTypes: p.agentTypes.map((t) => withRefs({ id: t.id, label: t.label, decision: t.decision, toolHints: t.toolHints, recommendedChecks: t.recommendedChecks, tested: t.tested }, t.refs)),
}));
// The made-up tools the practice tasks hand an agent (packs/practice-tools.ts,
// which the engine checks against its templates): test tools, never suggested.
const { PRACTICE_TOOL_NAMES } = await import(pathToFileURL(`${dir}/packs/practice-tools.ts`).href);
if (!Array.isArray(PRACTICE_TOOL_NAMES) || !PRACTICE_TOOL_NAMES.length || !PRACTICE_TOOL_NAMES.every((t) => typeof t === "string" && t))
  throw new Error("packs/practice-tools.ts has no PRACTICE_TOOL_NAMES");
const practiceTools = [...new Set(PRACTICE_TOOL_NAMES)].sort();
writeFileSync(dest, JSON.stringify({ includesRefs: refs, packs: copy, practiceTools }, null, 2) + "\n");
JS

{
  echo "Generated from the engine's pack files (apps/engine/src/packs) and practice tools (apps/engine/src/packs/practice-tools.ts)."
  echo "Refresh with scripts/sync-pack-catalog.sh; never edit these files by hand."
  echo "engine $full"
  echo "refs $INCLUDE_REFS"
  echo "sha256 catalog.json $(node -e 'process.stdout.write(require("node:crypto").createHash("sha256").update(require("node:fs").readFileSync(process.argv[1])).digest("hex"))' "$out/catalog.json")"
} > "$out/SOURCE.txt"
echo "Synced $out from engine ${full:0:8} (refs $INCLUDE_REFS)."
