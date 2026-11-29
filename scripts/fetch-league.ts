// Saves the hosted app's league data as JSON, for the dev scripts that run on a real league
// (two-for-one.ts, audit-trades.ts). It signs in the same way the app does: you type the
// password here (hidden), it is sent only to the app, and nothing is stored but the data.
//
//   npm run fetch:league -- --league <league_id>
//   npm run fetch:league -- --league <league_id> --url https://your-app.herokuapp.com --out .cache/live
//
// The league can also come from SLEEPER_LEAGUE_ID in .env, the address from FANTASYTOOL_URL, and
// the password from FANTASYTOOL_PASSWORD (otherwise it asks). Writes league.json, stats.json and
// schedule.json to --out (default .cache/live, which git ignores). Three requests, all to the app.

import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

try {
  process.loadEnvFile(".env");
} catch {
  // No .env file is fine.
}

const arg = (name: string, fallback = "") => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? (process.argv[index + 1] ?? fallback) : fallback;
};
const base = (arg("url") || process.env.FANTASYTOOL_URL || "https://fantasytool-alex-e9d67f6a7a25.herokuapp.com").replace(/\/+$/, "");
const leagueId = arg("league") || process.env.SLEEPER_LEAGUE_ID?.trim() || "";
const out = arg("out", ".cache/live");
if (!leagueId) {
  console.error("Which league? Pass --league <league_id> (or set SLEEPER_LEAGUE_ID in .env).");
  process.exit(1);
}

/** Reads a line without echoing it. */
function askHidden(question: string): Promise<string> {
  const stdin = process.stdin;
  if (!stdin.isTTY) {
    console.error("No terminal to ask for the password in: set FANTASYTOOL_PASSWORD instead.");
    process.exit(1);
  }
  process.stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  let value = "";
  return new Promise((resolve) => {
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === "\r" || char === "\n" || char === "\u0004") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          resolve(value);
          return;
        }
        if (char === "\u0003") {
          stdin.setRawMode(false);
          process.stdout.write("\n");
          process.exit(130);
        }
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else value += char;
      }
    };
    stdin.on("data", onData);
  });
}

async function signIn(): Promise<string> {
  const session = await fetch(`${base}/api/session`);
  if (!session.ok) throw new Error(`${base} answered ${session.status}. Is the address right?`);
  if (!((await session.json()) as { authRequired?: boolean }).authRequired) return "";
  const password = process.env.FANTASYTOOL_PASSWORD || (await askHidden("FantasyTool password: "));
  const response = await fetch(`${base}/api/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `Sign-in failed (${response.status}).`);
  }
  const cookie = response.headers.getSetCookie().map((line) => line.split(";")[0]!).find((pair) => pair.startsWith("ft_session="));
  if (!cookie) throw new Error("Signed in, but the app sent no session cookie.");
  return cookie;
}

try {
  const cookie = await signIn();
  await mkdir(out, { recursive: true });
  const league = encodeURIComponent(leagueId);
  const files: [string, string][] = [
    ["league.json", `/api/league/${league}`],
    ["stats.json", `/api/league/${league}/stats`],
    ["schedule.json", `/api/league/${league}/schedule-ahead`],
  ];
  for (const [name, path] of files) {
    const response = await fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} });
    const text = await response.text();
    if (!response.ok) throw new Error(`${path} answered ${response.status}: ${text.slice(0, 200)}`);
    JSON.parse(text); // Fails loudly on anything that is not JSON.
    await writeFile(join(out, name), text);
    console.log(`Saved ${join(out, name)} (${Math.round(text.length / 1024)} KB)`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
