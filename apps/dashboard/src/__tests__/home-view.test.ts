import { describe, it, expect, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Window } from "happy-dom";

// The plan banner and Home's connect-line caveat read the signed-in account: none here.
vi.mock('@/auth', () => ({ auth: async () => null, signIn: vi.fn(), signOut: vi.fn(), handlers: {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => {} }) }));

import { HomeView } from "@/components/home/HomeContent";
import type { AgentInfo, FleetReport } from "@/lib/whiteroom/types";
import type { ChangeRow } from "@/lib/home-changes";

const REPORT: FleetReport = {
  fleetId: "acme", agentCount: 1, holds: {},
  status: { working: [], resting: [], idle: ["code-reviewer"], handover_out: [] },
  totals: { workMinutes: 0, tokens: 0, tasks: 0, handovers: 0 },
  energySavings: { compressionRatio: 0, estimatedTokensSaved: 0, estimatedCostSaved: "$0", totalCostSaved: "$12.3100", estimatedEnergySaved: "0 kWh", formula: "" },
  compliance: { allAgentsWithinLimits: true, restingAgentsCount: 0, laborScore: "100%" },
};
const AGENT: AgentInfo = { agentId: "code-reviewer", status: "idle", currentShift: null, lastShift: { watchNumber: 4, tasksCompleted: 6, tokensUsed: 0, minutesWorked: 0 } };
const tally = (blocks: number, wouldBlocks: number) => ({ blocks, wouldBlocks, paused: 0, stopped: 0, toldYou: 0 });
const WEEK = {
  calls: 10, costUsd: 3.17, partial: false, rules: tally(0, 120),
  agents: { "code-reviewer": { input: 412_000, saved: 225_800, rules: tally(0, 60), score: { agentId: "code-reviewer", calls: 4, completeRate: 100, costDiligence: null, speedScore: 57, score: 8 } } },
};

const home = (over: Partial<Parameters<typeof HomeView>[0]> = {}) => renderToStaticMarkup(createElement(HomeView, {
  report: REPORT, agents: [AGENT], changes: [], today: { calls: 0, costUsd: 0 }, failing: false, view: "cards", onViewChange: () => {}, liveFeed: null,
  week: WEEK, todayRules: tally(0, 0), flaggedToday: 0, lastActive: { day: "2026-10-24", runs: 47 }, ...over,
})).replace(/<!-- -->/g, "");
/** The rendered text, as a reader sees it (parsed, not regex-stripped). */
const text = (html: string) => { const el = new Window().document.createElement("div"); el.innerHTML = html; return el.textContent ?? ""; };

describe("Home (mockup parity)", () => {
  it("on a busy day with nothing on hold or flagged, the line says so in one part", () => {
    const t = text(home({ today: { calls: 5, costUsd: 0.1 }, todayRules: tally(1, 4) }));
    expect(t).toMatch(/\S+Nothing on hold or flagged today · Last 7 days →/);
    // Today's rule counts are on the Control activity tile, not in the line.
    expect(t).not.toContain("rules caught");
    expect(t).not.toContain("Nothing needs you");
    // Only the part the engine reports.
    expect(text(home({ today: { calls: 5, costUsd: 0.1 }, flaggedToday: null }))).toMatch(/\S+No agents on hold · Last 7 days →/);
    expect(text(home({ today: { calls: 5, costUsd: 0.1 }, report: { ...REPORT, holds: undefined } }))).toMatch(/\S+Nothing flagged today · Last 7 days →/);
  });

  it("calls the top-right tile Control activity, with today's counts", () => {
    const el = new Window().document.createElement("div");
    el.innerHTML = home({ today: { calls: 5, costUsd: 0.1 }, todayRules: tally(2, 3) });
    const tiles = [...el.querySelectorAll(".wr-home-strip > *")].map((t) => t.textContent ?? "");
    expect(tiles[3]).toMatch(/^Control activity/);
    expect(tiles[3]).toContain("2 blocked · 3 would have acted");
    expect(text(el.innerHTML)).not.toMatch(/Rule activity\d/);
  });

  it("names held agents in the fact line, with a link each", () => {
    const held = { ...AGENT, hold: { state: "paused" as const, by: "user:u1", reason: null, at: "2026-10-27T10:00:00Z" } };
    const html = home({ agents: [held], report: { ...REPORT, holds: { "code-reviewer": held.hold } } });
    expect(text(html)).toContain("1 agent on hold: code-reviewer (paused)");
    expect(html).toContain('href="/agents/code-reviewer"');
  });

  it("on a quiet day the lead line is the quiet part and the week link; the week's figures are on the This week row", () => {
    const el = new Window().document.createElement("div");
    el.innerHTML = home({ week: { ...WEEK, rules: tally(12, 399), partial: true, days: {} } });
    expect(el.querySelector(".wr-home-facts__line")!.textContent).toBe("Quiet today · last activity Sat, Oct 24 (47 runs) · Last 7 days →");
    expect(text(el.innerHTML)).not.toMatch(/This week:|Open Audit → · Last 7/);
    expect(text(el.innerHTML)).toContain("0 model calls · $3.17+ spent · 12 blocked");
    expect(text(el.innerHTML)).not.toContain("would have acted 399");
    // Last activity unknown: the quiet part alone, with no stray separator before it.
    const bare = text(home({ report: { ...REPORT, holds: undefined }, flaggedToday: null, lastActive: null, week: null }));
    // The heading's caption ends in the viewer's zone, whatever it is; the line starts right after it.
    expect(bare).toMatch(/\S+Quiet today · Last 7 days →/);
    expect(bare).not.toMatch(/[·.] Quiet today/);
  });

  it("Today is one block: the heading, one lead line, then the tiles; the quiet box is gone", () => {
    const el = new Window().document.createElement("div");
    el.innerHTML = home();
    const today = el.querySelector("section[aria-labelledby=home-today]")!;
    expect(today.querySelector("h2#home-today")).not.toBeNull();
    expect(today.querySelectorAll(".wr-home-facts__line")).toHaveLength(1);
    expect(el.querySelectorAll(".wr-home-facts__line")).toHaveLength(1);
    expect(el.querySelector(".wr-home-quiet")).toBeNull();
    const kids = [...today.children].map((c) => c.className.split(" ")[0] || c.tagName);
    expect(kids).toEqual(["wr-home-today__title", "wr-home-facts", "wr-home-strip"]);
  });

  it("on a busy day on hold and flagged come first; only the on-hold words are amber and a held agent's link is its page", () => {
    const hold = { state: "paused" as const, by: "user:u1", reason: null, at: "2026-10-27T10:00:00Z" };
    const held = { ...AGENT, hold };
    const html = home({ agents: [held], report: { ...REPORT, holds: { "code-reviewer": hold, "old-scraper": hold } }, flaggedToday: 2, todayRules: tally(2, 47), today: { calls: 173, costUsd: 2.37 }, fleet: { fleetId: "acme" } });
    const el = new Window().document.createElement("div");
    el.innerHTML = html;
    const line = el.querySelector(".wr-home-facts__line")!;
    expect(line.textContent).toBe("2 agents on hold: code-reviewer (paused), old-scraper (removed, paused) Resume · 2 flagged runs today · Last 7 days →");
    expect([...line.querySelectorAll("[style*=warn]")].map((x) => x.textContent)).toEqual(["2 agents on hold:"]);
    // A held agent is a link to its page (its Resume there asks about a held call); only the removed one has a Resume here.
    expect(line.querySelector('a[href="/agents/code-reviewer"]')).not.toBeNull();
    expect([...line.querySelectorAll("button")].map((b) => b.textContent)).toEqual(["Resume"]);
    expect(line.querySelector('a[href="/runs?show=flagged&range=today"]')!.textContent).toBe("2 flagged runs today");
    expect(text(html)).not.toContain("Quiet today");
    expect(text(html)).not.toContain("Nothing on hold");
  });

  it("the table says the owner on the name's line, in the three forms; cards keep it under the name", () => {
    const owners = { owners: { "code-reviewer": { label: "Dana Okafor", eligible: true } }, partial: false };
    const el = new Window().document.createElement("div");
    el.innerHTML = home({ view: "table", owners });
    const cell = el.querySelector("td.wr-home-table__agent")!;
    expect(cell.textContent).toBe("code-reviewer Owner: Dana Okafor");
    expect(cell.querySelector("span.wr-home-table__owner[data-owner]")).not.toBeNull();
    expect(cell.querySelector("div")).toBeNull();
    expect(text(home({ view: "table", owners: { owners: {}, partial: false } }))).toContain("code-reviewer Owner: you");
    expect(text(home({ view: "table", owners: { owners: {}, partial: true } }))).toContain("code-reviewer Owner not checked");
    expect(text(home({ view: "table", owners: { owners: { "code-reviewer": { label: "Dana Okafor", eligible: false } }, partial: false } }))).toContain("code-reviewer Owner: Dana Okafor, no longer eligible");
    expect(text(home({ view: "table", owners: null }))).not.toContain("Owner");
    el.innerHTML = home({ view: "cards", owners });
    expect(el.querySelector(".wr-agent-card [data-owner]")!.getAttribute("style")).toContain("flex-basis:100%");
  });

  it("an agent card has a score ring, a link to its last run, and its week", () => {
    const html = home();
    expect(html).toContain('aria-label="Score 8 out of 10"');
    expect(html).toContain('href="/runs/code-reviewer~4"');
    expect(text(html)).toContain("Last run #4 · 6 tasks · waiting for work");
    expect(text(html)).toContain("412K input sent · 226K input saved · 60 would have acted");
    expect(text(html)).toContain("Waiting");
  });

  it("the table has a Last run column, the ring with speed, and real links", () => {
    const html = home({ view: "table" });
    expect(text(html)).toContain("Last run");
    expect(html).toContain('href="/runs/code-reviewer~4"');
    expect(html).toContain('href="/agents/code-reviewer"');
    expect(text(html)).toContain("Speed 5.7");
  });

  it("lists latest changes as links, says Loading before the first read and when there are none", () => {
    const rows: ChangeRow[] = [{ key: "1", time: "10:30 am", text: "Loop breaker rule added by R Haque", href: "/controls?rule=gr_1" }];
    expect(home({ changes: rows })).toContain('href="/controls?rule=gr_1"');
    expect(text(home({ changes: null }))).toContain("Loading…");
    expect(text(home({ changes: null, changesFailing: true }))).toContain("Couldn’t load changes. Retrying…");
    expect(text(home({ changes: [] }))).toContain("No rule or agent changes yet.");
  });

  it("closes with Open Audit and Check audit trail, and says nothing about how WhiteRoom works", () => {
    const t = text(home());
    expect(t).toContain("Calls through WhiteRoom are recorded · Open Audit → · Check audit trail →");
    expect(home()).toContain('href="/runs?view=trail"');
    // The all-time figure is plain text: Performance opens on 7 days and would show a different number.
    expect(t).toContain("$12.31 saved all time, est.");
    expect(t).not.toContain("saved all time, est. →");
    expect(t).toContain("no calls yet today");
    expect(t).toContain("1 waiting for work");
    expect(t).not.toMatch(/break|handover|notes|resting|saving progress/i);
  });

  it("the This week row says spend and rules each when known", () => {
    const row = (w: Record<string, unknown>) => { const el = new Window().document.createElement("div"); el.innerHTML = home({ week: { ...WEEK, days: {}, ...w } as never }); return text(el.innerHTML) ?? ""; };
    // One line beside Latest changes: blocked only; would have acted is in the chart and on Performance.
    expect(row({ rules: tally(12, 399) })).toContain("0 model calls · $3.17 spent · 12 blocked");
    expect(row({ rules: tally(12, 399) })).not.toContain("399");
    expect(row({ costUsd: null, rules: tally(2, 0) })).toContain("0 model calls · 2 blocked");
    expect(row({ rules: null })).toContain("0 model calls · $3.17 spent");
    expect(row({})).not.toMatch(/spent ·/);
  });
});
