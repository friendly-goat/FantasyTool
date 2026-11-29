// Every 2-for-1 trade where your team sends two players and gets one back, measured the same way
// the trade finder measures (evaluateTrade, acceptanceChance): for when you need to open a roster
// spot (a player back from IR) and would rather trade two for one than drop someone. Also shows
// how the team projects after simply dropping each player, to compare.
//
//   npm run fetch:league -- --league <league_id>        (saves .cache/live/*.json)
//   npm run trades:2for1 -- --team "<team name>" --focus "Player A,Player B"
//
// --focus marks players you would like to send; --dir reads the JSON from another folder;
// --mock runs on the sample league. A development tool, never part of the app: numbers here
// come from the same shared functions as the app's, nothing is computed differently.
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { fetchFromMock, MOCK_LEAGUE_ID } from "../server/mock.ts";
import { buildSnapshot, loadPlayers } from "../server/snapshot.ts";
import { createMockStats } from "../server/stats/mock.ts";
import { StatsService } from "../server/stats/service.ts";
import { teamSituations } from "../shared/insight.ts";
import { buildModel, fillRoster, leagueStrength, projectedWeekly, strengthScore, type ModelPlayer } from "../shared/strength.ts";
import {
  acceptanceChance,
  BIG_LOSS,
  chanceFrom,
  droppedOnArrival,
  evaluateTrade,
  freeUpgrades,
  ideaRank,
  isInjuredTarget,
  isLongInjury,
  likelihood,
  OPEN_SCREEN_WEEKS,
  players,
  quickRosterAfter,
  quickRosterBefore,
  rosterIds,
  sumAverage,
  type TradeOffer,
} from "../shared/trade.ts";
import { formatStrength, formatStrengthChange } from "../src/format.ts";
import type { LeagueSnapshot, ScheduleAhead, StatsReport } from "../shared/types.ts";

const arg = (name: string, fallback = "") => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : fallback;
};
const MOCK = process.argv.includes("--mock");
const DIR = arg("dir", ".cache/live");
const SHORTLIST = Number(arg("shortlist", "500"));
const focusNames = arg("focus").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

async function load(): Promise<{ snapshot: LeagueSnapshot; report: StatsReport; schedule: ScheduleAhead | null }> {
  if (!MOCK) {
    if (!existsSync(join(DIR, "league.json"))) {
      console.error(`No ${join(DIR, "league.json")}: run npm run fetch:league first (or pass --mock).`);
      process.exit(1);
    }
    const read = (f: string) => JSON.parse(readFileSync(join(DIR, f), "utf8"));
    return {
      snapshot: read("league.json"),
      report: read("stats.json"),
      schedule: existsSync(join(DIR, "schedule.json")) ? read("schedule.json") : null,
    };
  }
  const raw = (await fetchFromMock("/players/nba")) as Record<string, unknown>;
  const allPlayers = await loadPlayers(fetchFromMock);
  const snapshot = await buildSnapshot(MOCK_LEAGUE_ID, fetchFromMock, allPlayers);
  const service = new StatsService(createMockStats(raw), { storage: null });
  await service.sync("2026");
  return { snapshot, report: await service.report(snapshot, allPlayers), schedule: null };
}

const { snapshot, report, schedule } = await load();
const t0 = Date.now();
const model = buildModel(snapshot, report, undefined, schedule);
const situations = teamSituations(snapshot, model, leagueStrength(snapshot, model));
const urgency = (id: number) => situations.get(id)?.urgency ?? 0;
const teamName = (id: number) => snapshot.teams.find((team) => team.rosterId === id)?.teamName ?? String(id);
const wanted = arg("team").trim().toLowerCase();
const me = wanted
  ? snapshot.teams.find((team) => team.teamName.toLowerCase() === wanted || team.managerName.toLowerCase() === wanted)
  : MOCK
    ? snapshot.teams[0]
    : undefined;
if (!me) {
  console.error(`Pick your team with --team. Teams: ${snapshot.teams.map((team) => `"${team.teamName}"`).join(", ")}`);
  process.exit(1);
}
const missing = focusNames.filter((name) => ![...model.players.values()].some((player) => player.name.toLowerCase() === name));
if (missing.length > 0) console.warn(`Not found (check spelling): ${missing.join(", ")}`);
const mine = rosterIds(snapshot, me.rosterId);
const myPlayers = players(model, mine);
const isFocus = (p: ModelPlayer) => focusNames.includes(p.name.toLowerCase());
const fmt = (n: number) => (n >= 0 ? "+" : "") + n.toFixed(2);

console.log(`Team: ${teamName(me.rosterId)} (roster ${me.rosterId}); model built in ${Date.now() - t0} ms`);
console.log("Roster (expected weekly worth, average, IR-eligible, out share):");
for (const p of [...myPlayers].sort((a, b) => b.expected - a.expected))
  console.log(`  ${p.name.padEnd(24)} exp ${p.expected.toFixed(2).padStart(6)}  avg ${p.average.toFixed(2).padStart(6)}  ${p.irEligible ? "IR-eligible" : ""} out ${p.outShare.toFixed(2)}`);

// The plain drop: how the team projects after dropping each focus player (or each player).
const now = fillRoster(model, mine);
console.log(`\nAs it stands, the model drops: ${now.drops.map((p) => p.name).join(", ") || "nobody"}; leaving later: ${now.leaving.map((l) => l.player.name).join(", ") || "nobody"}`);
const base = projectedWeekly(model, now.ids);
console.log(`Projected weekly: ${base.toFixed(2)}  stars ${formatStrength(strengthScore(model, base))}`);
console.log("Drop one player, then fill (projected weekly, change vs the model's own choice):");
for (const p of myPlayers.filter((x) => focusNames.length === 0 || isFocus(x) || x.expected < 30)) {
  const ids = fillRoster(model, mine.filter((id) => id !== p.id)).ids;
  const proj = projectedWeekly(model, ids);
  console.log(`  drop ${p.name.padEnd(24)} ${proj.toFixed(2)}  ${fmt(proj - base)}/wk  stars ${formatStrengthChange(strengthScore(model, proj) - strengthScore(model, base))}`);
}

// Every 2-for-1: two of mine for one of theirs.
const allowed = (p: ModelPlayer) => !isLongInjury(model, p);
const givers = myPlayers.filter((p) => p.games > 0 && allowed(p));
const giveSets: ModelPlayer[][] = [];
for (let i = 0; i < givers.length; i++) for (let j = i + 1; j < givers.length; j++) giveSets.push([givers[i]!, givers[j]!]);
const weeks = OPEN_SCREEN_WEEKS;
const myBefore = projectedWeekly(model, quickRosterBefore(model, mine, freeUpgrades(2, 1)), weeks);
const quick: { offer: TradeOffer; rank: number }[] = [];
let considered = 0;
for (const team of snapshot.teams) {
  if (team.rosterId === me.rosterId) continue;
  const theirs = rosterIds(snapshot, team.rosterId);
  const byValue = players(model, theirs).sort((a, b) => a.expected - b.expected);
  const theirBefore = projectedWeekly(model, quickRosterBefore(model, theirs, freeUpgrades(1, 2)), weeks);
  const targets = players(model, theirs).filter((p) => (p.games > 0 || isInjuredTarget(p)) && allowed(p));
  for (const get of targets) {
    for (const gives of giveSets) {
      considered++;
      const g = projectedWeekly(model, quickRosterAfter(model, mine, gives.map((p) => p.id), [get]), weeks) - myBefore;
      if (g < -1) continue;
      const theirGain = projectedWeekly(model, quickRosterAfter(model, theirs, [get.id], gives), weeks) - theirBefore;
      const dropped = byValue.filter((p) => p !== get).slice(0, 1);
      const chance = chanceFrom(theirGain, sumAverage(gives) - sumAverage(dropped), sumAverage([get]), urgency(team.rosterId));
      if (chance < 0.08) continue;
      quick.push({ offer: { teamA: me.rosterId, teamB: team.rosterId, aGives: gives.map((p) => p.id), bGives: [get.id] }, rank: ideaRank(g, chance) + (gives.some(isFocus) ? 0.05 : 0) });
    }
  }
}
quick.sort((a, b) => b.rank - a.rank);
// Measure the best by quick rank, plus the best few for each player you could get and each focus player sent.
const chosen = new Set(quick.slice(0, SHORTLIST));
const perGet = new Map<string, number>();
const perFocus = new Map<string, number>();
for (const c of quick) {
  const key = c.offer.bGives[0]!;
  if ((perGet.get(key) ?? 0) < 2) {
    perGet.set(key, (perGet.get(key) ?? 0) + 1);
    chosen.add(c);
  }
  for (const id of c.offer.aGives) {
    const p = model.players.get(id)!;
    if (isFocus(p) && (perFocus.get(id) ?? 0) < 60) {
      perFocus.set(id, (perFocus.get(id) ?? 0) + 1);
      chosen.add(c);
    }
  }
}
console.log(`\n2-for-1 trades considered ${considered}, screened ${quick.length}, measured in full ${chosen.size}`);
const measured = [...chosen].map(({ offer }) => {
  const result = evaluateTrade(model, snapshot, offer);
  const chance = acceptanceChance(result.b, urgency(offer.teamB));
  return { offer, result, chance, rank: ideaRank(result.a.teamChange, chance) };
});
const ok = measured
  .filter((m) => m.result.b.grade >= BIG_LOSS && !droppedOnArrival(m.result.a) && !droppedOnArrival(m.result.b))
  .sort((a, b) => b.rank - a.rank);

const show = (m: (typeof ok)[number]) => {
  const a = m.result.a;
  const b = m.result.b;
  const gives = a.gives.map((p) => (isFocus(p) ? `*${p.name}*` : p.name)).join(" + ");
  console.log(
    `  ${gives} -> ${a.gets.map((p) => p.name).join(" + ")} [${teamName(m.offer.teamB)}]\n` +
      `      you ${fmt(a.teamChange)}/wk (stars ${formatStrength(a.strengthBefore)} -> ${formatStrength(a.strengthAfter)}, ${a.letter}), them ${fmt(b.teamChange)}/wk (${b.letter}), chance ${(m.chance * 100).toFixed(0)}% ${likelihood(m.chance)}` +
      `; you add ${a.adds.map((p) => p.name).join(", ") || "-"}, drop ${a.drops.map((p) => p.name).join(", ") || "-"}; they drop ${b.drops.map((p) => p.name).join(", ") || "-"}` +
      `; value you ${fmt(a.valueChange)}`,
  );
};
console.log("\nBest 2-for-1 trades overall (your gain x chance):");
ok.slice(0, 15).forEach(show);
console.log("\nBest with a focus player sent:");
ok.filter((m) => m.result.a.gives.some(isFocus)).slice(0, 15).forEach(show);
console.log("\nMost likely to be accepted with a real gain (>= 0.3/wk):");
ok.filter((m) => m.result.a.teamChange >= 0.3).sort((a, b) => b.chance - a.chance).slice(0, 10).forEach(show);
console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
