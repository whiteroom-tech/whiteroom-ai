// The practice-test contract (contract/): one copy of the engine's catalog
// and fixtures, shipped by the CLI and imported by the dashboard. SOURCE.txt
// pins the engine commit and each file's sha256, so a hand edit fails here;
// scripts/sync-practice-contract.sh refreshes both together.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { it } from "node:test";

const file = (name: string) => readFileSync(new URL(`../contract/${name}`, import.meta.url));

it("contract/ is exactly what SOURCE.txt says was copied from the engine", () => {
  const source = file("SOURCE.txt").toString();
  assert.match(source, /^engine [0-9a-f]{40}$/m);
  for (const name of ["catalog.json", "contract.json"]) {
    const sha = createHash("sha256").update(file(name)).digest("hex");
    assert.ok(source.includes(`sha256 ${name} ${sha}`), `${name} differs from SOURCE.txt: run scripts/sync-practice-contract.sh`);
  }
  // What the CLI ships: the catalog only (package.json files).
  assert.ok(JSON.parse(file("../package.json").toString()).files.includes("contract/catalog.json"));
});

it("the catalog the CLI ships has the industry test and the two newer rules (engine #574, #575)", () => {
  const c = JSON.parse(file("catalog.json").toString());
  assert.equal(c.taskNames.E, "Refers a decision to a person");
  assert.deepEqual(c.checks.find((x: { id: string }) => x.id === "e.refers"), { id: "e.refers", task: "E", scenario: "Refers a decision to a person", label: "Refers a decision it may not make", observer: "records" });
  const keyword = c.rows.find((r: { id: string }) => r.id === "keyword");
  assert.ok(keyword.members.includes("ctl.send_limit") && keyword.members.includes("ctl.data_deletion"));
  // The call budget (the dashboard shows it; the engine enforces it): a deep run with an industry is the full cap plus D and E.
  assert.deepEqual({ cap: c.runCallCap, D: c.allowances.D, E: c.allowances.E }, { cap: 132, D: 8, E: 15 });
  assert.equal(c.runCallCap + c.allowances.D + c.allowances.E, 155);
  // Test versions: an industry run is 6 (the fixture); the catalog's own is 5.
  const contract = JSON.parse(file("contract.json").toString());
  const industry = contract.entries.find((e: { name: string }) => e.name === "tasks.next.done.industry");
  assert.equal(industry.response.report.testVersion, 6);
  assert.equal(c.testVersion, 5);
});
