# FantasyTool

An analysis tool for a Sleeper NBA fantasy league. It reads your league
from Sleeper's public read-only API, shows it in a dashboard, and will grow
into a trade idea and analysis tool.

**Status:** milestone 4 of 5 under way. Working: the league dashboard, player
stats scored with your league's settings, rest-of-season projections with a
chart, a My team tab, a Rankings tab (standings, or team strength from 1 to
1000), and a Trades tab that grades
any trade for both managers and finds trades for your team with reasons.
See [Roadmap](#roadmap).

## Run it

You need [Node.js](https://nodejs.org) 20.12 or newer.

```bash
npm install

# See the app with built-in sample data (no network needed)
npm run dev:mock

# Run it against Sleeper
npm run dev
```

Then open http://localhost:5173. On first run, enter your Sleeper username
and pick your league. The choice is remembered in your browser.

To skip the picker, copy `.env.example` to `.env` and set `SLEEPER_LEAGUE_ID`.

### Player stats

Player stats come from [balldontlie](https://www.balldontlie.io) and need an
API key on the ALL-STAR plan or higher. Copy `.env.example` to `.env`, set
`BALLDONTLIE_API_KEY`, and restart the server. Without a key the app still
works and simply shows no stats.

The first time stats load, the server downloads every game of the season so
far, which takes a minute or two. After that it only fetches the last few
days, at most once every six hours.

To confirm the key works and see how many of your league's players were
matched:

```bash
npm run check:stats -- <your_league_id>
npm run check:stats -- <your_league_id> --player "James Harden"   # adds a game log
```

The check also compares the scores Sleeper credited to each starter with this
app's scores for that player's games in the same week, and for each rostered
player without stats it lists similar names in the stats source.

If the dashboard does not load your league, run the connectivity check and
look at what it prints:

```bash
npm run check:sleeper -- <your_league_id>
```

## How it works

```
Browser (React app, src/)
   │  /api/...   (checks in every 2 minutes while open)
   ▼
Backend (server/)  ──►  storage (Postgres on Heroku, .cache/ locally)
   │                                │
   │ league data: every 10 min,     │ box scores: new games only;
   │ 2 min while games are on       │ schedule: 30 min, 3 min live
   ▼                                ▼
Sleeper API                     balldontlie API
```

- The browser never calls Sleeper or balldontlie. It asks the backend, which
  answers from saved data and updates it in the background (see "Keeping data
  fresh").
- Sleeper's full player list is fetched once a day, as their docs ask.
- One league update is about eight requests. Sleeper's limit is 1,000 per
  minute.
- If Sleeper is unreachable, the last saved data is shown with a notice.

The backend turns Sleeper's raw responses into the shapes in
`shared/types.ts`, so the UI does not depend on Sleeper's format.

### How fantasy points are calculated

- Each game line from the stats source is scored with your league's Sleeper
  scoring settings (`server/scoring.ts`). Averages count only finished games
  the player actually played in.
- Games dated before the season's first day (which Sleeper reports) are
  treated as preseason and left out.
- Sleeper and balldontlie use different player IDs, so players are matched by
  name, with the NBA team as a tiebreaker (`server/stats/match.ts`). A name
  that fails to match can be fixed by hand in `server/stats/overrides.ts`.
- Box scores do not include technical or flagrant fouls, so leagues that
  score those will see slightly higher numbers than Sleeper for a few players.
  The app says so when it applies.
- Checked against the owner's league: of 416 scores Sleeper credited to
  starters, 382 equal this app's game score to the cent. Most of the rest are
  technical fouls or a stat the two data sources recorded differently.
- Still assumed, because no checked game has shown it either way: a 50-point
  game earns both the 40+ and 50+ bonus, and a triple-double also earns the
  double-double bonus.

### Why averages differ from the Sleeper app

The season average in Sleeper's app is not the mean of a player's game
scores. Sleeper scores the season totals, so every threshold bonus (40+
points, 50+ points, 20+ rebounds, 15+ assists) is added once as soon as the
season total passes it. In this league that is up to +30 points spread over
the games played: about +2.3 per game after 13 games, shrinking as the
season goes on.

This app shows the true per-game mean, because that is what a locked game is
worth. The player panel also shows the number Sleeper displays
(`sleeperDisplayedAverage` in `server/scoring.ts`), so the two can be compared.
This was worked out from the numbers, not from Sleeper documentation.

### Lock-in value

Players are valued by the score you can expect to lock from them in a week,
not by their average. With three games in a week you can pass on a poor game
and wait, so a player whose scores swing is worth more than a steady player
with the same average. `lockInValue` works this out from a list of game
scores. A player's "weekly value" is this on his own, over weeks of 2 to 4
games, allowing for games he misses.

A team is more than the sum of its players' weekly values, because slots can
rotate players day to day; see Team strength below.

### How the analysis is kept in balance

Every signal is a separate step with a fixed limit on how far it can move a
number, and each reports its size, so none can take over and every result
can be explained. Nothing is a rule about a particular player or position:
needs, depth and pressure are measured by changing a roster and seeing what
happens to its projected weekly score.

| Signal | Where | Limit |
|---|---|---|
| Recent games count more | projection | a game 15 games ago counts half |
| Last season's level | projection | counts like 10 extra games, fading as this season grows |
| Minutes rising or falling | projection | at most 8% either way |
| Game-to-game spread | strength | his own (fitted to his real two-game lock-in value), blended with the typical spread for his level until he has 6 games (spread falls as level rises: about 0.28 for 40+ a game, 0.75 under 15); kept between 10% and 60% of his level |
| Upper outliers (skewed games) | strength, every lock-in value | games drawn half lognormal, half normal, with the same average and spread (`UPPER_TAIL_SHARE` 0.5); about +1% on a typical weekly value, up to +2% for a boom-or-bust player in a four-game week |
| Scattered missed games | availability | a rate, blended with a typical 90% early on |
| Long absence (4+ games in a row) | availability | a current one with no return date is expected to last as long again; finished ones are not held against him |
| Return date buffer (`shared/injury.ts`) | when an injured player is back | none within 7 days; beyond that, 10% of the time away later (4 weeks: about 2 days; 8 weeks: about 5) |
| Re-evaluation date | when an injured player is back | read as the earliest return; the expected return is 40% of the time from the report to the re-evaluation later, at least 7 days (2 weeks off: back in about 3; 8 weeks: about 11) |
| Return window spread | when an injured player is back | at least 25% of the time away, centred on the expected day |
| Injured reserve and waiver pickups | strength, trades | one player per IR slot; open spots filled from the 6 best free agents; the same rule before and after a trade |
| Free upgrades (a trade's what-if only) | trades | for a team the trade opens a roster spot for, every swap of its weakest player for a better free agent worth making (up to 5); none for a team that gets as many players as it sends; made once, on the roster before the trade, and the trade is made on that roster; never below the team as it stands |
| What they see of an injured player they would receive | what they see on averages | his average less the share of weeks he will miss, plus 10% of that; at most 80% off. Their own players (sent or dropped) count at their full average, injured or not (`sumOwn`) |
| Their injured player, judged once back (`TradeSide.held`, `heldInjury`) | what the trade does to their team | when they would send a player out 10+ days and due back this season, their team effect is the change from his return on (the latest return, if several) in place of the whole season; the same +1.25 to -2.0 limit; the builder names him in that part |
| Reluctance to trade at all | chance they accept | fixed: with the premium below, an even trade comes out at about a third |
| Own-player premium (managers overvalue their own players) | what they see on averages | fixed: their players count 8% higher (`OWN_PLAYER_PREMIUM`) |
| What they see on averages (players they would drop subtracted) | chance they accept | +0.8 to -2.0 on the log-odds scale |
| What the trade does to their team (a gain counts 0.75, a loss 1.5) | chance they accept | +1.25 to -2.0 on the log-odds scale |
| Pressure on the other team (absences, record, this week's matchup) | chance they accept | 0 to +0.6 on the log-odds scale |
| How much of its projection a team really scores (`shared/realisation.ts`) | projected weekly and the team charts only: each team's projected weeks by its own rate; ceiling, floor and depth by the league's rate (the real weeks come into ceiling and floor once, below); never strength, grades or trade ideas | between 70% and 110%; a team's own record counts like its weeks (weeks compared with today's projection at half weight) against 8 weeks of the league's rate |
| Real finished weeks (ceiling and floor) | team charts only (`shared/teamProfile.ts`); shown on hover | `weeks / (weeks + 8)` of the middle and the swing (the same weight as a team's own rate), at most 75% |

### Projections

`shared/projection.ts`. A player's rest-of-season level starts from this
season's average and applies the three projection steps above. The player
panel charts his games, then the projected level over the games he is
expected to play, and lists what each step added or removed. A player whose
projection sits well below his average is a sell-high candidate; well above, a
buy-low one.

Last season's stats download once, in the background, after this season's
(several minutes). Until they arrive, projections work without them.

### Team strength (worked out 1 to 1000, shown out of 5)

`shared/strength.ts`. The number behind it is a team's projected weekly score:
the points it is expected to lock in an average week for the rest of the
season. The app plays out 200 imaginary weeks, day by day, the way a lock-in
week is managed:

1. each NBA team plays its real games: imaginary week w is real week w mod
   the weeks left, on the days that team really plays that week (the
   schedule from the stats source, from this Monday to the end of the
   regular season; up to five games, none in a week it does not play, such
   as the All-Star break). A team missing from the schedule, or every team
   when it cannot be loaded, plays made-up weeks of 2, 3 or 4 games
   (`teamSchedule`; `model.schedule` says which). The page waits up to six
   seconds for the schedule before building the model, and builds it again
   if the schedule arrives later. A player plays each game as
   often as he is expected to (see the availability rows above);
2. each game's score is drawn around his projected level, with his own
   game-to-game spread and the skew of real games: a big night runs further
   above his average than a bad night falls below it ("Upper outliers" in the
   balance table). Checked against real games (Nov 2026, 213 players with 10+
   games), the model's three- and four-game lock-in values match each player's
   own within half a percent at every level; before, a symmetric shape and one
   league-wide spread had stars about 2-3% too high and everyone's upper tail
   about 1% too short;
3. each day, the players with a game go into the open starting slots, best
   first, tightest slots first. The lineup set in Sleeper is ignored: the app
   assumes the best lineup every day;
4. after the games, a slot is locked when its score beats what that slot can
   still expect from the rest of the week, from everyone left on the roster.
   A locked slot and its player are done for the week;
5. at the end of the week an open slot keeps the last game played in it.

Because an open slot can take a different player each day, bench players are
extra chances at a big game, not just injury cover. Rankings (Team strength)
shows
how much the bench adds over the best nine alone.

The average is put on a 1 to 1000 scale between two reference rosters from
the same league: the best free agents (1) and the league's best players on one
roster (1000). The app shows it out of 5 stars, one star for every 120 points
(`STRENGTH_PER_STAR`, `formatStrength` in `src/format.ts`, `StrengthStars`):
five stars is 600, three fifths of the way to the all-star roster, and a
change of 12 reads +0.10. It is a fixed scale, chosen once so that in the
owner's league teams rate about 2.7 to 4.6 and above 5 (five gold stars with
a soft glow) is rare; the best players on one roster would rate 8.3. It was a
hundredth of the score until the model moved to the real NBA schedule, when
every team rose about one star and three passed five (most likely because the
all-star roster's games clash on the same nights, so it lost more of its edge
than real teams did).
Only the display changed: grades, chances and the trade search use the 1 to
1000 score as before. Each player sees the same imaginary weeks on any roster, so
before-and-after comparisons are not blurred by luck, and results are
identical on every run. Trade searches rank swaps on a short run of weeks and
re-check the shortlist on all 200.

### Trade grades

`shared/trade.ts`. A trade is judged by the change in each team's projected
weekly score. Rosters keep their size: a team that receives fewer players
picks up the free agent who helps it most, and a team that receives more
drops its least valuable player. Each manager gets:

- a letter grade (from a 1 to 100 score that is not shown, where 50 means no
  real change and +4 points a week is about 73);
- the change in team strength.

### Grades

Each manager gets a letter for how good the trade is for their own team: A a
big win, B a win, C about even, D a loss, F a big loss. Both teams can get an
A. The 1 to 100 number behind the letter is not shown, because a 52 reads like
a failing mark when it means "about even".

### Player value, team effect and fit

Every trade is shown three ways:

- **Player value** (the slider at the top): each player's own weekly value
  above a typical free agent, added up per side, with no team context. Value
  above a free agent, rather than raw value, keeps two-for-ones honest: two
  bench players do not add up to one star, since a roster spot can always be
  filled from waivers.
- **Team effect** (the bar on each team's card): the change in that team's
  strength, the trade in context.
- **Fit**: team effect minus player-value change. Positive fit means the trade
  is worth more to that team than its players' value says, usually because it
  fills a thin position, adds depth, or covers for an injury.

The search also looks for one move on purpose: when another team is thin at
a position where you have a player, it tries him plus one of your spare
players for one of their better players at a position where they have depth.

From these, each trade gets a plain label from the user's side: you get more
player value because your side is worth more to them; win-win; even on paper
but better for your roster; ahead on player value; worth more to your roster
than on paper; costs you; or about even. The label and the points under it
are an explanation only. Grades, chances and the ranking of ideas do not use
the labels. "A real change" in a label means the same as a B- or better.

### Finding trades

**Picking a player to get.** "Get a specific player" uses a type-ahead box
(`PlayerSearch.tsx`, matching in `shared/playerSearch.ts`) instead of a
dropdown. Before anything is typed it lists the best players on other teams.
As you type, matching players appear at once, ranked by how well they match
(exact name, then the start of the first or last name or both, then words in
another order, initials such as "sga", letters inside a name, and last a typo
such as "jokci"), then by weekly value, so the player you mean is usually first
after two or three letters. Accents, case and punctuation are ignored
("doncic", "oneale", "gilgeous alexander"); typos are forgiven only once four
letters are typed and only when nothing matches properly. Matched letters are
in bold. A name on your team or a free agent shows below, greyed out, with the
reason, so a player who "isn't there" explains himself. Arrow keys, Enter
(takes the first match) and Escape work; a tap or click picks. The picked
player becomes a chip that can be cleared or changed. Each player shows how
long he is out ("Out 7 weeks", `outLabel`) where the report says so. When the
player you pick is out with a long injury (`isLongInjury`), the Injured players
switch turns on and locks, as it does for "trade for an injured player", and
the search lets injured players in. On a phone the box moves
up the screen when tapped so the suggestions fit above the keyboard, and rows
are taller to tap.

`findTrades` in `shared/trade.ts`, with `shared/insight.ts`. Trades are ranked
by the weekly points they add for you multiplied by the estimated chance they
are accepted, with any chance of 70% or more counting as 70% (`CHANCE_ENOUGH`:
a fair offer is a toss-up to a manager, so a bigger gain at 60% beats a
smaller one at 85%), in three bands: likely (50% or more), possible (40 to
50%) and long shots (under 40%, in practice a no). The chance's parts are combined on the log-odds scale, so one bad
part (say, the trade clearly hurts their team) pulls it down however fair the
trade looks; the builder shows how many points each part adds or takes away,
and its one-line verdict uses the same chance. On screen the chance carries a
word in seven steps, colored red through yellow to green: Never (under 8%),
Unlikely (under 22%), Probably not (under 40%), Toss-up (under 55%), Maybe
(under 70%), Likely (under 88%) and For sure (`chanceWord`; display only, the
three bands above still sort the ideas). Likely ideas come first; possible ones fill out a short list or
are shown when nothing is likely. For variety, "see the best trades for my
team" always includes at least one plain one-for-one when one has a
realistic chance (40% or better) and is worth it for you, never a package
already shown with a player taken out; it takes the last place if the list
is full (display only: it changes which ideas are shown, not how any is
measured or ranked); long shots appear only when there is
nothing better, at most three, with a plain note saying so. Versions of one offer
(the same team, the same players back and the same main piece sent, with
only the filler changed) count as one idea: only the best version is shown.
When you named a player to trade away, he is the main piece. A player you would
get appears in one idea at most, and one of yours in two at most (a named
player excepted, `limitRepeats`): two versions of a trade for the same star
read as one idea, and the best stays. When you trade away one named player,
at least half the ideas send him alone (one for one or one for two), as long
as enough such offers clear the same bars (worth it to you, not a big loss
for them, nobody dropped on arrival, a realistic chance when the list has
realistic ideas); they take the places of the lowest-ranked packages
(display only).

Injured stars come up often, and for sound reasons: moving an injured player
creates more value than moving a healthy one (Nov 2026, on the owner's
league: a player out a real share of the weeks left was worth a median 36%
more to other teams than he cost his own, against 9% for healthy players),
mostly because a team with an open IR slot carries him for free while he is
out, and his owner, who has his stand-in already, loses only the weeks after
he is back. The search is not tilted toward them beyond that: managers'
small overreaction to injuries changed none of the ideas when tested.

The search runs in layers, like a tree, and goes deeper only when it has to:

1. Swaps and packages. Every one-for-one in a value window (two of yours for
   a named or injured target), packages that fill another team's need, and an
   estimate of every two-team trade of up to two players a side: one-for-two,
   two-for-one and two-for-two with every team. Each estimate pairs the
   players up by what each swap does to both rosters (a short run of 17
   imaginary weeks), so it is cheap enough to cover all of them. The best
   3,000 get a closer look (the whole trade on the same few weeks, both
   sides, since pairing cannot see how two players fit together), and every
   one that holds up there (up to 1,000) is screened properly. Only packages
   that pass the rules there (no received player dropped on arrival) go on.
2. If nothing from layer 1 is likely to be accepted, the 12 most promising
   near-misses (ranked like ideas: your gain times their chance) each grow by
   one player: one of your 5 least valuable players added as a sweetener (you
   refill from waivers), or, for a player you named to trade away, two of
   theirs for him.
3. Still nothing likely: the best of layer 2 grow again (a second sweetener,
   or one of their least valuable players coming back as well).

Every quick read (estimates, closer look, screening) runs a roster through
the same steps as the full measure (`fillRoster`: free upgrades, IR, who
leaves when a player is back, open spots from waivers), only with fewer
weeks and open spots going to the best free agent on his own.

The best of all that, in the order the list uses (likely first by the quick
read, then gain times chance), get a first look: measured in full on 68
weeks, the best 800, plus 6 per idea shown and 12 places for packages. The
best first looks by the same rules (at most two versions of one idea) are
measured on all 200 weeks, 8 per idea shown. Every short run covers whole
rounds of the real weeks left (17 left: estimates on 17 weeks, first looks on
68), since imaginary week w stands for real week w mod the weeks left: a run
that stopped part-way would count a player out now for more than his share. When fewer than 6
of those hold up as realistic (40% or better), the next best first looks are
measured too, up to 24 per idea shown. A dev script,
`npx tsx scripts/audit-trades.ts`, checks the finder against a brute-force
search of every trade of up to two players a side (`--save` and `--load`
keep the slow reference between runs). It runs on the sample league or on a
real one: `npm run fetch:league -- --league <id>` saves the JSON, then pass
`--snapshot .cache/live/league.json --stats .cache/live/stats.json --team
"<name>"`. On the real league (Nov 2026) the finder got about 83% of the
brute-force value over four teams (from 66% before the last tuning), in
about 13 seconds a search.

While it runs, a progress bar (`SearchProgress.tsx`) fills from the search's
own reports (`onProgress` in `findTrades`, sent back from the worker a few
times a second), eased between them so it never sits still, with the step it
is on above it; stand-in cards hold the place of the ideas. Display only: the reports never feed back into the search.

The search runs in a web worker (`src/search.ts`, `src/searchWorker.ts`),
which builds the same model from the same league and stats, so the page
stays usable for the few seconds it takes; Top moves on My team run there
too.

A grown package is kept only if it raises the chance of the offer it grew from by
at least 3 points; growing an offer is meant to make it easier to accept. No
idea that grades as a big loss for the other team (an F) is ever suggested,
and when only long shots exist, the fairest come first. The page says when
packages were built. Naming a player
allows offers that cost you up to a point a week. You can search for the best trades overall, a player at a
position, offers for one of your players, or offers for a named player on
another team (two-for-one packages are tried for a named target). Each idea
lists why it came up: a thin position it fills, depth it draws on, a sell-high
or buy-low gap, and the other team's situation. The chance of acceptance is a
reasoned estimate, not a measured probability.

The Trades tab reads top to bottom: the search ("I want to") and its ideas,
then the builder, then your best nine and position needs. Each idea card
names the other team at the top right (avatar, team, manager, record; a
header line on a phone) and lists what you send in red and what you get in
green, joined with "+". Both builder rosters
start closed; "Open in builder" loads an idea and opens both. When one team
has fewer players (an empty bench or IR spot), its list is padded with empty
slots so the two rosters line up row for row.

### Injuries, IR and waiver pickups

`shared/injury.ts` and `fillRoster` in `shared/strength.ts`. The injury
report comes from the stats source (balldontlie's player injuries, on the
ALL-STAR plan). A return date is read as a window, not a day: a few days away
is taken almost as given; further out, the expected day moves a little later
and the window widens. A "re-evaluated" date is the earliest he could be
back; the expected return is later by 40% of the time from the news to the
check-up (at least a week), since far-off check-ups slip more. The news date
is the earliest dated update in the report's note. "Out for the season" keeps him
out. A player marked out with no date is expected to miss as long again as
he has (half a week if just ruled out). A player who has not played this
season but is on the report with a date is projected at last season's level.

The model's imaginary weeks stand for the real weeks left in the regular
season, in turn, so an injured player plays none of the weeks he is out and
his usual share after: his weekly value is the average over the weeks left.

IR slots come from the league settings (Sleeper's `reserve_slots`; Sleeper
does not list IR among the roster positions), and so do the statuses allowed
on IR (`reserve_allow_out`, `_doubtful`, `_sus`, `_dtd`; out only unless the
league turns the others on). `npm run check:sleeper` prints both. Team
management on a trade card lists IR moves against what Sleeper shows now:
moving a player marked out onto a free IR slot, or a player off IR (no longer
out, or making room for one out longer).

A player's panel keeps its Close button at the top right while it scrolls.
His game log puts fantasy points (Fpts) first, after the date and opponent,
colored red to green against his own season average (`fantasyTone` in
`src/format.ts`). Matching his average is a good game, so the scale leans
left: 85% of his average is yellow, his average itself is mostly green, 130%
or more is full green and 40% or less full red. Display only.

A player's panel shows his injury report entry: the predicted return date as
the report gives it, when the app plans on him being back (later for far-off
dates and re-evaluations), and the report's note behind the info button. His
chart shades the games he is expected to miss and starts the projection when
he is back.

Every roster is run as its manager would: a player marked out goes on IR
(most out first, one per IR slot) and takes no active spot; open spots are
filled with the free agent who helps most; too many active players means
dropping the least valuable. When a player on IR is back, the least valuable
active player (a pickup or not) plays only until then, valued on the weeks
from that return on: a player who is out now but back by then (moved off IR
to make room for someone out longer) waits on the bench and is not the one
to go. Nobody goes for a player out for the season. Rosters are filled the same way before and after
a trade, so a trade is credited only with the spots it opens, and a pickup
the team makes either way is not counted as the trade's. For the same reason
a trade that opens a roster spot for a team is made on its roster after
its free upgrades: every swap of its weakest player for a better free agent
that is worth making (up to five), so the open spot gets only the free agent
left after them. (One swap per spot was not enough: a two-for-one then got
credit for the second swap, about 2 points a week in Nov 2026.) A team that gets as many players
as it sends gets none: every team in the league reaching for the same few
free agents at once is no truer than none of them doing it, and it would
make every bench look as good as the best free agent. A team could make those moves anyway, so a two-for-one that
sends away a player worth less than a free agent is not credited with the
free agent who replaces him. The swaps are made once, before the trade, not
again after it, so a trade never gets credit for a swap that only just
becomes worth making. If the swaps would leave the team weaker once players
come back from IR, the team keeps the roster it has. Team strength itself is
the roster as it stands, without upgrades. Trade cards and Top
moves list these follow-up moves (IR, pickups, drops) under "Team
management", apart from the players in the offer.

Trades with an injured player show two numbers under the team effect: the
weekly change while he is out and after he is back (`tradePhases`). The grade
and ranking use the whole rest of the season. Managers weighing a trade see
an injured player's average scaled down by the share of weeks he will miss
(`seenAverage`, capped), so they part with him more readily. The finder's
"trade for an injured player" looks only at players out at least about two
weeks who are due back this season, one for one or two of yours for one of
theirs (packages are matched to his level once he is back).

A manager holding an injured star does not sell him at his injured price. So
the acceptance chance sees the trade as he does: his own players at their full
average, injured or not (only players he would receive are discounted for
the weeks they miss), and, when he would send a player out 10 days or more who
is due back this season, his team judged on the weeks from that player's
return on (`TradeSide.held`, the team part's label names him). The grades and
your side are unchanged: only his chance of saying yes. Packages for an
injured star then have to match what he is worth once back, or the search
grows them until they do.

The finder's "Injured players" switch is off by default: players with a long
injury are left out of every trade, on both sides. A long injury is about a
week and a half or more (`LONG_INJURY_DAYS`, 10 days; `isLongInjury`), counted
from today on each week's chance he is still out (`daysOut`), so a player
missing one or a few games stays in. A player you name to send or to get is
always allowed. It is a filter on which players the search tries, never a
weight on any trade. Turned on (`includeInjured`), long injuries can be part of
a trade. "Trade for an injured player" turns the switch on and locks it, since
that search is only injured players. A player who is out shows how long beside
his name in the trade ideas and the top moves (`outLabel`: "Out 3 weeks",
"Out 5 days", "Out for season", or the report's status for a game or two).

An injured player's player value counts only the weeks he plays (his value
above a free agent once back, times the share of weeks he plays): while he is
out, an IR slot and a pickup cover his spot. The team effect still counts the
zeros. If your IR slots are full, a received injured player uses a bench spot
while out, and the trade card says who holds the IR slot.

### My team

The roster opens with the team's strength: its rating out of 5 with stars and
its rank, what the team locks in an average week, what its best nine alone
would lock, and what the bench adds by rotating in. Beside them, highlighted,
Expect a week: what the team can expect a week at the share of its projections
it has really scored, the same figure as Week by week's average (see
"Projected points as the league really scores them"); on a phone it sits top
right beside the rating, on wider screens at the right end of the facts. The
Rankings tab's Team strength table shows the same figure as Projected weekly,
with locks a week beside it on wider screens.

The table below is the roster as it is best set for the rest of the season,
not the lineup set in Sleeper (managers shuffle players in on purpose so they
are eligible to lock a big game): the best nine by weekly value in their slots
(`bestNineLineup`, the same nine as "best nine alone"), then the rest of the
active roster by weekly value, then injured reserve. Weekly value is a
player's expected locked score in an average week, missed games and injury
return dates included, so a player out for a long time drops to the bench on
his own. (Full health, which the acceptance chance uses for how much of a
team is out, still picks its nine by what each is worth when fit.) The week's
matchup is no longer shown here (see [Live matchup](#live-matchup)).

### Team charts (My team and Teams)

Above the roster, three cards place your team against the league
(`shared/teamProfile.ts`, `src/components/TeamCharts.tsx`); on a phone they
slide sideways. The Teams tab shows the same three cards for the team you
pick, under its name and above its roster (worded "This team" and "their"
for another team); the profiles are worked out once per model and shared by
both tabs. Each says in one line what stands out, and hovering or
tapping part of a chart gives that figure and its rank. Until the figures
are ready (the finished weeks and the schedule load, then the profiles are
worked out after the page has painted) each card shows its empty frame at
full size with placeholder lines for the note, so nothing moves when the
charts fade in; while newer data is measured the last charts stay on screen.

- **Team shape** (radar): from the same lock-in simulation as team strength,
  run for every team: ceiling and floor (a good week, better than 9 in 10,
  and a bad one, worse than 9 in 10; see below), top three (your three best players' expected locked
  scores), depth (what the bench adds over the best nine), schedule (the real NBA
  games left in the regular season for your ten main players' teams, a week,
  each game weighted by how many fantasy points that opponent gives up
  against the league average, `allowed` in the stats report from
  `pointsAllowed` in `server/stats/summary.ts`, shrunk toward average by
  three average games; averaged by each player's value, so a star's schedule
  counts more; when the schedule cannot be loaded the model's games a week
  stand in), health (share of the
  value of your ten best players when fit that is on hand over the next four
  weeks, injuries only, so a star out for three weeks counts now) and trend
  (projection against their averages).
- **Ceiling and floor** lean on the team's real finished weeks as well as the
  model. The model gives the roster's weeks as this league runs them (its
  simulated weeks less the league's shortfall); the real weeks say where the
  team has actually been. The middle of the team's weeks is a blend of the
  two averages, the real weeks counting `weeks / (weeks + 8)`, the same weight
  a team's own record gets in its scoring rate (below; it is one question: how
  far a few noisy weeks say a team is from what its roster would score in an
  average manager's hands), never more than 75% (`REAL_WEEKS_PRIOR`,
  `MAX_REAL_SHARE`), so the current roster always has its say. The model's
  part uses the league's rate, not the team's own, which already leans on the
  same real weeks and would count them twice. The swing either side is the
  model's, widened or narrowed by how widely the real weeks swung (blended
  the same way). Hovering shows how much the real weeks count. On the owner's
  saved data (weeks 1 to 4: 357, 381, 355 and 448) the ceiling is 403 and the
  floor 316 (model alone: 386 and 310); it rises as more weeks like his week
  5 count. Only finished weeks count: a game in progress never does, here or
  in any average.
- **Scoring mix** (radar): where your points a week come from (scoring,
  threes, boards, playmaking, defense, bonuses): each source's share of your
  ten main players' points a game (each counted as often as he is expected to
  play), applied to your week as this league runs it, so the sources less
  turnovers and fouls add up to that week. The
  split by source is worked out on the server (`fantasySources` in
  `server/scoring.ts`, saved on each player's stats as `sources`); a source
  the league does not score, such as threes in the owner's league, is left
  out.
- **Week by week** (line): your final score in each finished week
  (`/api/league/:id/history`, from `shared/weekScores.ts`; see "Finished
  weeks' scores" below), in a shaded band with solid dots,
  then your projected score in each real week left (lighter line, open dots,
  after a dotted line), against the league's average and range. The range
  reads the same both sides of the line: for a finished week the real high
  and low score, for a week ahead the likely high and low (the best and worst
  of the teams' scores in each imaginary week standing for it, averaged; the
  spread of the teams' averages alone was far narrower than any real week).
  Over weeks 1 to 4 the real high averaged 421 and the low 287; the likely
  high and low ahead come to about 408 and 289. The note gives your average
  and rank so far, and your projected average from here and its rank, as a
  share of your locks a week (the team strength figure under it). The
  projections play each team's real games, so a week's ups and downs are
  real: how many games your players have that week, and who is back from
  injury.

On the radars the dashed shape is the league average, always the middle
ring, and each team sits two rings out (or in) for each typical gap between
teams on that axis (its standard deviation across the league, at least a set
minimum, so a near tie does not look like the whole scale). It used to run
from the league's lowest team (the middle) to its highest (the edge), so one
team at either end moving shifted every team's shape, and a weak team's
shape collapsed into the middle. Now a team's shape moves only when its own
figures move against the league's. The ranks in the notes are unchanged.
Display only: nothing here feeds strength, grades or trade ideas.

### Projected points as the league really scores them

The lock-in simulation plays every team as a manager who rotates the bench
into each open slot every day and locks well. That is what a team can score,
not what most do: over weeks 1 to 4 the owner's league scored about 87% of it
(the owner's team about 97%). So the team charts take off what a team falls
short of a perfectly run week (`shared/realisation.ts`): its average times
one less the share of its projections it really scores, measured from each
finished week's real score against the projection for that week. It is taken
off, not scaled: a team's good and bad weeks swing as widely as the model's
(real weeks 1 to 4 swung by 36 points within a team, the model's by 33), so
scaling would have squeezed the range. The weeks ahead take the team's own
rate (a forecast of its scores; their average is the team's locks a week less
its shortfall, so it ties to the figure on the roster card, and is the
"Projected weekly" in Rankings). The shape's ceiling, floor and depth take
the league's rate, the same for everyone; ceiling and floor then lean on the
team's own real weeks (see "Team charts" above, with the limit there). The server saves every team's
projection once a week (`projections-v1-<league>`, with the same model the
page builds); weeks before it began use today's projection at half weight. A
team's rate starts from the league's as if it had 8 weeks of its own and
leans on its own record as weeks pass, kept between 70% and 110%. Eight,
because a week says little: real weeks swing about 9% around a team's
projection (the games alone account for about 8%), and over weeks 1 to 4 the
teams' rates spread by 4.6%, exactly what that noise gives over four weeks,
so no real difference between managers showed yet. With 2 weeks, as before,
one big week moved a team's projected weekly ahead of rosters several places
better (the owner's 448 in week 4 took his from 7th by roster to 2nd); now a
fifth of the evidence after four weeks, half after ten saved weeks. The notes
under the charts give the rate. Strength, grades and trade ideas keep the
model's numbers: the same rate for every team would change no ranking there.

### Finished weeks' scores

Sleeper's weekly matchup feed cannot be trusted for past weeks in a lock-in
league: it adds up each starter's latest game rather than the game that was
locked, and the figures for a finished week keep changing as rosters change
(check with `npm run check:sleeper -- <league_id> --weeks`). The standings'
points for and against do count locks: they are the sum of each team's final
weekly scores. So the server notes every team's points for and against under
the number of weeks settled (wins + losses + ties, the same for every team)
each time the league loads, in storage (`standings-ledger-v1-<league>`), and a
week's score is the change in points for from the week before
(`shared/weekScores.ts`). A later look at a settled week replaces it when the
change is a stat correction (up to 15 points), never a bigger jump. A week is
caught as long as the app is opened at least once before the next one settles.

Weeks played before the ledger began cannot be split from the season total,
so they are recorded by hand from Sleeper's app in `server/recordedWeeks.ts`
(every team's score and opponent) and checked against the standings: each
team's weeks must add up to its points for, and its opponents' to its points
against; a mismatch is logged. Weeks known neither way are left off the chart.
The season rank on the chart comes straight from points for. The hidden
Matchups view still reads Sleeper's weekly feed.

### Top moves (My team)

`topMoves` in `shared/moves.ts`. The My team tab lists the five moves that
would raise your team's strength most over the rest of the season: the trades
from "see the best trades for my team" (only those with at least a fair chance
of being accepted; long shots are left out; no long injuries, as the finder's
default) and the best waiver pickups, each measured the same way, as the change
in strength from the full projection. A pickup drops the player your roster
would miss least. Pickups compete on merit; when none makes the five, the best
one that still raises your team gets a place so the waiver wire stays in view.
The best trade from "trade for an injured player" that raises your team with
at least a fair chance gets a place too (`forInjured`). Places given this way
come off the bottom; the list is then in order of strength gain. A trade opens
in the builder on the Trades tab. The two searches take a few seconds, so they
run after the page has painted, with the same progress bar as the trade
search (the main search most of it), and are kept until the projections
change (only when the data they read changes, so they run once).

Every trade search's answer is kept per team and options for as long as the
model stands (`src/searchAnswer.ts`), so the top moves' two searches answer
"see the best trades for my team" (switch off) and "trade for an injured
player" on the Trades tab at once: the bar still runs through the search's
steps, for about a second, before the ideas appear. Asked for while the top
moves are still being worked out, "see the best trades" follows their progress
and finishes with them, rather than searching again. Any other search runs in
full the first time.

A fantasy team's name in the trade ideas, the builder's results and the top
moves opens its card (`TeamPanel`, `TeamName`): its charts and roster, a bottom
sheet on a phone and a wide panel on a computer, closed like a player's card.

### Lineup plan (experimental, admin only)

What to lock, start and bench for the rest of the fantasy week, for your
team, worked out from the scores in hand and every game your players still
have (`shared/lineupPlan.ts`; its inputs from the live week in
`shared/lineupInputs.ts`; the view in `src/components/LineupPlan.tsx`). It is
shown only to the admin (last on the desktop bar, in More on a phone) and its
data route is admin only (`GET /api/league/:id/plan`).

How it plans, in steps:

1. **Slots.** Each starting slot is locked, holds a score in hand (his game is
   over and not locked), has a game being played, or is empty (from Sleeper's
   scores, the schedule and box scores, as on Matchups, with your lock marks).
2. **Games.** Every game a rostered player (not on IR) still has to tip this
   week, with his chance of playing it: his usual rate, and the injury report
   (none before his return window opens, rising through it; day-to-day 60%).
3. **What a slot's games are worth** (`laneValue`): played in order, locking
   whenever a game beats what the games after it are worth. That worth is the
   score to lock at. A slot can take a second player's game the same night
   when the first game (taken as 2.5 hours) is over before the second tips.
4. **Which games go where:** first every game in order of tip-off to the slot
   whose games it adds most to (scores in hand left out, so a game that cannot
   beat a score alone may still with the games after it); then single games
   are moved between slots, or out of the plan, while that raises the expected
   total with scores in hand counted. A score in hand goes where its player
   goes: once a later game of his is planned, it is gone.
5. **Locks:** the score in hand whose lock raises the expected total most is
   locked, in the slot where that is best (where he is, or a narrower slot
   that frees his for someone still to play, a swap first; the narrowest on a
   tie), and the games are planned again; until no lock helps. Each lock
   says what waiting on his own games left is worth, and what it adds. A
   score left unlocked says what playing on is worth instead.
6. **Moves:** for each tip-off, who must be in each slot, and the swaps,
   starts and benchings that get there. A change that only matters if an
   earlier game in that slot is not locked says so ("if he finishes with 32.92
   or more, lock him instead").

Its win chance plays your week out following the plan against the other
team's starters (each of their managers locking when a score beats waiting),
3,000 times. Now lists the locks, games being played, scores to leave
unlocked and the moves for the next tip-off; later days follow, and the plan
works itself out again as scores come in.

**Live data.** The view asks the server every 20 seconds while games are on,
every minute when one tips within 90 minutes, and every 5 minutes otherwise,
and at once when the app comes back into view (`PLAN_POLL_MS`). The server
keeps the data that fast on its own (see "Keeping data fresh"): Sleeper's
scores every 30 seconds and the box scores of the day being played every 45
seconds while games are on. The view shows when each kind of data was last
brought up to date, and warns when scores are more than three minutes old
during games. It plans on the server's clock, so a phone whose clock is off
still plans around the real tip-offs. Sleeper does not share locks, so a
score the data cannot settle is treated as unlocked until you press "I
locked it". On Heroku's Eco dyno the server sleeps after 30 minutes without
visits and nothing is refreshed while it sleeps; keep it awake on game nights
with `KEEP_AWAKE_URL` and `KEEP_AWAKE_HOURS` (see "Waking up").

### Last season and live games (player card)

The card's figures end with **Last season**: his fantasy average last season
under the league's scoring (`PlayerDetail.lastSeason`, from the saved box
scores), "Did not play" when he has no games then, or, for a player in his
first season, a Rookie badge alone in the box (no "Last season" label) (`PlayerDetail.rookie`, from Sleeper's years of
experience, which stays on the server).

When he is in a game right now (on the court already), the game log starts
with that game: a red dot, "Live", where the game stands ("3rd Qtr 4:12")
when the stats source says, and his numbers so far (`PlayerDetail.live`, from
the box scores the server keeps up to date while games are on). It is not
counted in his averages until it is final. An open card asks again every 30
seconds while he is playing. With `MOCK_LIVE_GAMES=1` the sample league has
games in progress, for trying it out.

### Missed games (player card)

The player detail lists every game his team finished this season that he did
not play in, a game with no minutes included (`missedGames` in
`server/stats/summary.ts`): his team on a date is the team of his latest game
on or before it, so a traded player's misses count against the team he was on.
The game log shows each as "Out" in red across the stat columns. The chart
gives room only to three or more missed games in a row (`PAST_ABSENCE_GAMES`),
drawn as gray bands where they happened with the line broken across them, so a
game or two of rest stays out of it. When he is out now, the games he has missed
since his last game start the current (amber) absence, which runs on to his
expected return counted from today. The card also shows where he went in this
league's draft, from the draft board saved on the device.

The chart's heading is a season picker with each player's own seasons: this
season (with the projection) back to his first, from Sleeper's years of
experience (`years_exp`, kept on the server only; `careerSeasons` in
`server/stats/service.ts`, at most 25). A rookie has this season only, shown as
a plain heading. The player detail lists them (`seasons`), and
`GET /api/league/:id/players/:playerId?season=2015` gives one (`previous` still
means last season); a year outside his list is never looked up.

- Last season comes from box scores downloaded once and kept in storage, so it
  costs no outside request: the server cuts them to each team's first 82 game
  days (`regularSeasonLines`; the stored lines do not mark the play-in and
  playoffs), worked out once per download.
- An older season is fetched for that player alone the first time anyone picks
  it: his regular-season box scores, then each of his teams' schedules that
  season, so the games he missed show (a game-less line per team game,
  `teamLines`). A few requests through the shared balldontlie queue, ahead of
  the background sync. The result is stored for good under
  `player-season-v1-{id}-{season}` (a finished season does not change; an empty
  one is stored too), kept in memory for the most recent 60, and requests for
  the same season share one fetch.
- The page keeps each player's answer per season for the visit. While a past
  season is shown the depth chart is hidden, since it describes this season's
  rotation.

### Career graph (player card)

The first choice in the season picker (shown for any player with more than one
season; a rookie has no picker) is his career graph (`CareerChart.tsx`, laid out
by `careerLayout` in `shared/career.ts`). One line runs across every game of his
career, whatever its length:

- **Form line:** a centered rolling average of his fantasy scores under the
  league's scoring that never reaches across an offseason. How many games each
  point averages grows with the career (`formWindow`: about 0.6 × √games, 5 to
  25, shown in the legend), so a two-season player shows his form within each
  season and a long career shows his level year to year.
- **Room by team games:** each season gets room for his teams' games while he
  was on them, played or missed, at least 20 games' worth (`MIN_SEASON_ROOM`),
  so a short or current season stays readable and an injury keeps its place.
  The line runs straight across games he missed, from his form before to his
  form after. A season he did not play after his debut is a gray "Out" band.
  Each played season's line runs across its whole room, so the line always goes
  from the left edge to the right one.
- **Missed games color:** the line is colored by the share of his teams' games
  he missed around each point (`missedTone`, the `--chance-*` scale): green for
  none, through yellow, to red at 60% or more (`MISSED_RED_SHARE`). The window
  it looks at grows with the career the same way as the form's (`formWindow`
  on team games), so two seasons show each stretch and a long career shows
  his injury seasons. A missed game is counted the way the game log counts one
  (`missedGames`): a team game while he was on that team that he did not play.
  The summary, each season's note and the table's Missed column give the
  counts.
- **Season averages:** a dashed line per season, labeled where there is room.
  The x axis names the seasons that fit (2015-16, 15-16 or ’15 by room) and the
  y axis is fantasy points per game (on a phone, narrower than 560px, the unit
  sits above the graph instead of along its side); the graph is drawn at the
  card's real width so the labels stay readable on a phone. Hover or tap a season for its
  numbers; the "Career by season" table below lists every season (open one from
  its name) with the career average.

`GET /api/league/:id/players/:playerId/career` never waits on the stats source.
This season and last come from saved box scores. Older seasons are read from
storage (`player-games-v1-{id}-{season}`, or the season view's saved copy).
Any not saved yet are fetched in the background in one paged request for all of
them (`fetchPlayerSeasons`: a long career is about a dozen requests through the
shared queue) and stored for good, an empty season too. Then his teams'
schedules for those seasons, one paged request per team (`fetchTeamSeasons`,
about a page a season), stored for good under `team-season-v1-{team}-{season}`
and shared by every player on that team that season (the season view uses the
same store), so later careers need fewer requests. Until then the answer
says "loading" and the card asks again every 2.5 seconds. So the first look is
not slow either, the server warms careers itself: while no games are on, each
round of the keep-fresh loop fetches one rostered player's career not yet saved
(`warmCareers`, never alongside a visitor's fetch, checking at most 20 players
a round), so within a few hours of a deploy every rostered player's career is
saved, and a player picked up later is saved within minutes. Saved data is
shared by everyone using the app. The season view reuses
those saved games, fetching only the team schedules. Display only.

### Depth chart (player card)

At the bottom of a player's card, his NBA team position by position
(`shared/depthChart.ts`, `src/components/DepthChart.tsx`). Neither Sleeper nor
the stats source publishes a depth chart, so it is worked out from who plays:
everyone on the team (by Sleeper's team) who has played this season or is on
the injury report, taken in order of minutes a game over his last 5 games
played (his season when he has fewer), each placed at the listed position with
the fewest players so far (the first listed on a tie), three a position. The
five who play most usually make up the starters. Each name shows those minutes
a game, colored only when they have moved well away from his season's
(`minutesTone`: more than 2.5 minutes and 10% of his season; light green to
full green for a rise, orange to red for a fall, full at 6 minutes past that),
so regulars with steady minutes read plainly. A player who is out shows how
long (`newsOutText`: "Out 3 weeks", "Out 5 days", "Out for season", or the
report's status for a game or two), the same wording as the trade ideas and
his card's header. Display only: never fed into strength, grades or trade ideas.

### Activity

The league's trades, waiver claims and free agent moves from the last three
weeks, filterable by kind. Each team in a move shows its manager, record and
standings place, the players in and out, and the move's team effect: its
strength with the move made against the same roster with it undone, both
built from today's roster and run through `fillRoster` like a trade
(`moveEffect` in `shared/activity.ts`). Measuring from today's roster keeps it
fair whatever happened since; a player who has since left, or come back, is
marked. It is display only and feeds nothing else. The tab measures a slice
at a time, newest first, so it opens at once.

### Lock-in scoring

This is a lock-in league: each starter counts one game per week. After a
player's game, the manager can lock that score in before the player's next
game; if nothing is locked, the last game of the week counts. Fantasy weeks
run Monday to Sunday (`shared/weeks.ts`).

## The current week

Sleeper's league state names the current week, but it turns over a day or so
after the fantasy week does: on a Monday it can still name the week that
ended on Sunday. Everything that reads the current week (the strength model's
calendar of weeks left, injury return weeks, the schedule ahead, matchups, the
Lineup plan) would then be a week behind; a player due back on Sunday read as
out "next 2 weeks". So the snapshot moves Sleeper's week on to the week the
date is in (`leagueWeek` in `shared/weeks.ts`): never back, and never more than
one week past Sleeper's. The date is the NBA day (`nbaDay`), which turns over at
5 AM Eastern, so Sunday night's games still belong to Sunday. The sample league
keeps its fixed week. How long a player is out ("Out 5 days") counts from
today, not from the day of the injury report.

## Keeping data fresh

There is no Refresh button. The server keeps every source up to date on its
own, within each service's rules: every minute (every 15 seconds while games
are on or about to tip) it looks over the leagues in use (the configured one,
and any opened in the last day) and refreshes whatever has passed its time
below, whether or not anyone is looking (the keep-fresh loop in
`server/index.ts`). So the app opens on current data, and nothing it shows
changes a moment later. Pages are always answered from saved data in memory;
no page request waits on an outside service. "Games on" means an NBA game is
in progress, or past its tip-off with no word yet (from the saved schedule);
"about to tip" means a game tips within 90 minutes (`gamePhase` in
`shared/freshness.ts`), when lineups are set and late scratches come in.

| Data | Source | Fetched again after | Why |
| --- | --- | --- | --- |
| League (rosters, matchups, transactions; about 8 requests) | Sleeper | 5 min, 1 min about to tip, 30 seconds while games are on (`LEAGUE_CACHE_MINUTES`, `PREGAME_LEAGUE_MINUTES`, `LIVE_LEAGUE_SECONDS`) | Sleeper asks to stay under 1,000 requests a minute; this is at most about 16 |
| Player list | Sleeper | 24 hours | Sleeper asks for it at most once a day |
| Draft | Sleeper | 7 days once finished, else as the league | A finished draft never changes |
| A finished week's matchups (one request a week) | Sleeper | 6 hours for last week, 7 days for older weeks | Only Sleeper's stat corrections change them, in the days after a week |
| The rest of the season's NBA schedule, from this Monday, for the strength model and the team charts (about ten requests) | balldontlie | 24 hours | Games are rarely moved |
| A finished week's NBA schedule (one request a week) | balldontlie | 7 days | Every game is final; saved apart from the current week's copy so a game-night copy is never shown as final |
| This week's NBA schedule (one or two requests) | balldontlie | 15 min, 5 min about to tip, 1 min while games are on (`SCHEDULE_CACHE_MINUTES`, `PREGAME_SCHEDULE_MINUTES`, `LIVE_SCHEDULE_MINUTES`) | Scores and game states change on game nights |
| Box scores (the last few days again, about 5 to 10 requests) | balldontlie | 30 min, 5 min while games are on (`STATS_CACHE_MINUTES`, `LIVE_STATS_MINUTES`) | Picks up stat corrections |
| Box scores of the day being played (`keepLiveFresh`, a request or three) | balldontlie | 45 seconds while games are on, and for half an hour after a game ends (`LIVE_BOX_SECONDS`, `liveDates`) | balldontlie's player stats are realtime for games in progress; a game's line is saved once it is final |
| Last season's box scores | balldontlie | Never again | It is over |
| Team logos | NBA | 30 days | They do not change |
| Injury report (one or two requests) | balldontlie | 15 min, 5 min about to tip and while games are on (`INJURY_CACHE_MINUTES`, `PREGAME_INJURY_MINUTES`) | Return dates and notes change a few times a day; late scratches come before tip-off |

At its busiest (games on) that is about 16 Sleeper requests a minute, against
Sleeper's 1,000, and about 8 balldontlie requests a minute on average, against
the ALL-STAR plan's 60. Every balldontlie request still goes through one
queue, at least 1.1 seconds apart (at most about 54 a minute), with requests
someone is waiting on (the schedule) ahead of background downloads. Each sync
re-downloads only the last two days, to pick up stat corrections, and a
routine sync runs behind the numbers already shown (the stats stay "ready").

The stats report (every player's numbers, the biggest answer) is worked out
once per set of inputs and carries a version that changes only when the
numbers do (`StatsReport.version`). The league answer says which version is
current, so the page downloads the report only when it changed, and rebuilds
its projections (and the top moves) only then. The page rebuilds its model
from the league only when something the model reads changes (rosters,
injuries, records, settings, the day: `src/modelInputs.ts`), not on every
refresh of live points.

### Opening the app

- **Saved on the device.** A service worker (`sw/sw.js`, built into
  `dist/sw.js` with the list of this build's files) keeps the app itself on
  the device, and the app keeps the last data it was sent (league, stats,
  schedule, finished weeks, draft) in the browser's storage (`src/saved.ts`).
  So the app opens at once onto that data, even while the server is waking up
  or the phone is offline, with "Updated ... ago" saying how old it is, and
  newer data replaces it as it arrives. Signing out, or switching league,
  clears what is saved. After a deploy, the new version is fetched in the
  background and loads the next time the app is out of sight.
- **Asked for at once.** The sign-in, the settings and the league are asked
  for together, not one after another.
- **Small answers.** The server compresses its answers (brotli or gzip; the
  stats report shrinks to about a sixth), an unchanged answer comes back as
  a short "not modified", and built files are kept by the browser for good
  (their names change with their contents).
- **A trade search waits for current data.** Right after opening, a search
  waits (a few seconds at most, shown as "Getting the latest data") until this
  visit's league, stats and schedule are in, so its ideas are not overtaken a
  moment later.
- **The page checks in** with the server every minute while it is visible, and
  when it comes back into view; the server answers from memory.

## Storage

Everything the server downloads (league snapshots, the player list, box
scores, schedules, logos) is kept between restarts through one storage
interface (`server/storage.ts`):

- **Postgres** when `DATABASE_URL` is set. Heroku sets it, and its disk is
  wiped on every restart, so this is how the hosted app keeps its data. Tables
  are created automatically: `cache_entries` (key, saved time, JSON value),
  `game_lines` (one row per player per game), `stat_datasets` (when each
  season was last synced) and `lock_marks` (your lock corrections, below). A
  sync writes only the games it downloaded.
- **Files in `.cache/`** otherwise, as before.
- **Memory only** in mock mode and tests.

`npm run db:import` copies an existing `.cache/` into the database at
`DATABASE_URL`, so a new database starts full instead of downloading the
season again. Storage tests also run against Postgres when
`TEST_DATABASE_URL` is set.

## Sign-in and roles

The hosted app asks for a password. There are two:

- `ADMIN_PASSWORD`: everything, including marking locks.
- `VIEWER_PASSWORD`: for league mates. Everything except marking locks; the
  lock buttons are not shown.

A sign-in sets a signed cookie (`SESSION_SECRET`) that lasts 30 days. Ten
wrong tries from one address within 15 minutes are refused. With sign-in on
and `SLEEPER_LEAGUE_ID` set, the app serves only that league. Locally, with
no `ADMIN_PASSWORD`, there is no sign-in and you are admin. In production
(`NODE_ENV=production`, which Heroku sets) the server will not start without
`ADMIN_PASSWORD`.

## Deploying to Heroku

The app runs on one Eco dyno ($5 a month for the account's pool of 1,000
dyno hours; it sleeps after 30 minutes without visits and wakes on the next
one) with a Heroku Postgres Essential-0 database ($5 a month). Heroku builds
with `npm run build` (the page, and the server bundled into
`dist-server/index.js`) and starts the `Procfile` (`node
dist-server/index.js`, which starts faster than compiling on the fly). Run
these from the project folder, signed in with `heroku login`:

```bash
# 1. Create the app (the name must be unique on Heroku; it becomes the web address).
heroku create fantasytool-yourname

# 2. Add the database. It takes a minute; `heroku pg:info` shows "Available" when ready.
heroku addons:create heroku-postgresql:essential-0
heroku pg:info

# 3. Set the secrets. Pick your own passwords; the stats key is read from .env.
heroku config:set \
  ADMIN_PASSWORD='your-admin-password' \
  VIEWER_PASSWORD='password-for-league-mates' \
  SESSION_SECRET="$(openssl rand -hex 32)" \
  SLEEPER_LEAGUE_ID=1416212537531211776 \
  BALLDONTLIE_API_KEY="$(grep '^BALLDONTLIE_API_KEY=' .env | cut -d= -f2-)"

# 4. Copy your saved data into Heroku's database, so the app starts full.
DATABASE_URL="$(heroku config:get DATABASE_URL)" npm run db:import

# 5. Deploy. From a branch other than main, push it to Heroku's main.
git push heroku main
#   or, from the database-and-heroku branch:
git push heroku database-and-heroku:main

# 6. Run it on an Eco dyno and open it.
heroku ps:type web=eco
heroku ps
heroku open
```

Later deploys are step 5 again. `heroku logs --tail` shows the server's log,
`heroku config` lists the settings, and `heroku config:set NAME=value`
changes one (the app restarts).

### Waking up

An Eco dyno sleeps after 30 minutes without a visit, and the next visit waits
several seconds while it wakes. The app opens at once anyway (it is saved on
the device, above), but while the dyno sleeps the data cannot be kept fresh.
Two ways to keep it awake:

- **Free, within the Eco hours:** `heroku config:set
  KEEP_AWAKE_URL=https://your-app.herokuapp.com`. The server then visits
  itself every 20 minutes. Around the clock that uses about 744 of the
  account's 1,000 Eco hours a month; if other Eco apps share the pool, limit
  it, for example `heroku config:set KEEP_AWAKE_HOURS=7-24
  KEEP_AWAKE_TZ=America/Denver` (awake 7 a.m. to midnight, about 530 hours).
  When the pool runs out, Eco dynos sleep until the next month, so keep an
  eye on `heroku ps -a your-app` (it shows the hours left).
- **Never sleeps:** a Basic dyno (`heroku ps:type web=basic`, about $7 a
  month instead of the Eco plan).

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Backend on :8787 and React dev server on :5173, live Sleeper data |
| `npm run dev:mock` | Same, with a made-up ten-team league and no network calls |
| `npm test` | Unit tests (cache rules, snapshot assembly) |
| `npm run typecheck` | TypeScript check for the whole repo |
| `npm run check:sleeper` | Confirms Sleeper answers for NBA from your machine |
| `npm run check:stats` | Confirms the stats key works and shows player matching |
| `npm run check:sleeper -- <league_id> --raw-matchup` | Also prints one team's raw matchup entry, to see every field Sleeper sends |
| `npm run check:sleeper -- <league_id> --raw-rosters` | Also lists every roster, league and transaction field, to look for anything that records a lock |
| `npm run check:sleeper -- <league_id> --weeks` | Compares every finished week's matchup scores with the standings' season totals (the official ones) and saves what Sleeper sent to `.cache/sleeper-weeks.json` |
| `npm run check:stats -- <league_id> --schedule` | Prints this week's NBA schedule from the stats source |
| `npm run check:stats -- <league_id> --injuries` | Prints the injury report and how the app reads each return date (add `--player "Name"` for one player's full note) |
| `npm run db:import` | Copies `.cache/` into the database at `DATABASE_URL` |
| `npm run fetch:league -- --league <league_id>` | Signs in to the hosted app (asks for the password, hidden) and saves the league, stats and schedule as JSON in `.cache/live/`, for the scripts below |
| `npm run trades:2for1 -- --team "<name>" --focus "A,B"` | Every trade where you send two players for one, measured as the trade finder does, with the players named in `--focus` marked; also each plain drop to compare (needs `fetch:league` first) |
| `npm run check:logos` | Downloads every team logo and writes a preview page |
| `npm run build` | Builds the React app (with its service worker) into `dist/` and the server into `dist-server/` |
| `npm run serve` | Builds both and serves everything from :8787, as on Heroku |
| `npm start` | Runs the built server, serving the built app (what Heroku runs after building) |

## Live matchup

Matchups is hidden from the navigation for now (`HIDDEN_VIEWS` in
`src/App.tsx`; the code and its server routes stay): Sleeper's own matchup
screen knows which scores are locked and ours has to work it out, so this
view is parked until it can match it.

Opening a matchup shows both lineups slot by slot, modelled on Sleeper's
matchup screen: each starter's counted score, his status, his next game, and
a strip of his NBA team's games this week (opponent logo, then his points or
the day). Your team is on the left.

Sleeper's matchup data has each starter's counted score but no word on
whether it is locked, and the total includes stand-in scores (an unlocked
starter shows his latest game). The status is worked out from the box scores
and the NBA schedule (`shared/matchup.ts`):

| Status | Meaning |
| --- | --- |
| Locked | The score is an earlier game this week; if it were not locked, it would have moved to his newer game. |
| Final | His last game of the week is over. |
| Can lock | The score is his latest game and he has games left. It can still be locked before his next game, or already is (you know; the data does not say). |
| Live | His game is being played. |
| Yet to play | No games yet this week. |
| Checking | The score matches none of his box scores yet (they may still be loading). |
| Probably locked | Other team only: a "can lock" score that beats what waiting is expected to bring, so a manager would usually have locked it. It becomes certain when his next game starts. |

**Marking locks.** Sleeper never says which scores are locked, so any
starter whose score is his latest game can be marked from his card: "Mark
locked" (or "It is locked" / "Not locked" on a probable lock). Marks are
saved through the storage layer for the league and week, so anyone using the
app sees them, and they feed the statuses, totals, lock advice and win chance.
A mark is tied to the score it was made on: if the player's Sleeper score
changes, he played again, so that score was not locked and the mark stops
applying. Scores the data settles by itself (an earlier game, a final game)
ignore marks.

Box scores lack technical and flagrant fouls, so a score a few foul
deductions (from the league's `tf` and `ff` settings) below a game still
matches it. A game his team played without him counts as zero.

The header labels each team's numbers:

- **Expected final**: where the team should end the week (below).
- **Locked or final**: scores we can tell are settled. A latest-game score
  with games still to come may also be locked, but Sleeper does not say, so
  Sleeper's own app can show a higher locked total for the other team.
- **Sleeper's live total**: what Sleeper's API reports, each starter's latest
  game whether locked or not. Mid-week it is not a real score.

"Yet to play" counts starters whose score is not settled and who still have
a game, as Sleeper does. A latest game a player sat out leaves nothing to
lock, so he shows as yet to play.

Injury tags count this week only, by fixed amounts: **out** means he misses
his next game and is half as likely to play later this week; **day-to-day**
makes his next game 40% less likely (`INJURY_EFFECT`). Each card shows his
projected score per game and the slot's expected final.

Sleeper's projected totals are its per-game projections; ours also count the
lock-in choice (keeping the best of several games), so they run higher.

For your starters who can lock, the view says **Lock now** or **Wait**: lock
when the score in hand beats what waiting is expected to bring, which is his
expected locked score from his remaining games, weighted by his chance of
playing each one. The **win chance** and projected finals play out the rest of
the week 4,000 times: settled scores stay, everyone else plays his remaining
games, and each manager locks by the same rule. Starters stay in their slots;
bench swaps are not modelled. These are display only and feed nothing else.

Each game in a card's strip can be selected (his live game, else his next
game, is open to start). A played or live game shows the score, the clock,
his box score line and his fantasy points; a game to come shows his projected
points and, if he might miss it, his chance of playing.

The NBA schedule comes from the stats source (`fetchSchedule` on the
`StatsProvider`). How often it and the box scores update is in "Keeping data
fresh" below. The matchup view reloads every 3 minutes while open.

### Past weeks

The week menu above the matchups lists every week so far. A finished week
shows the final scores and who won, and its matchup page reads the same way
as the current week's, from that week's box scores:

| Status | Meaning in a finished week |
| --- | --- |
| Locked | The score is an earlier game of the week. Without a lock his last game would have counted, so it was locked for certain. |
| Final | The score is his last game of the week, locked or simply left to count; the result is the same. |
| No games left | He did not play that week; nothing counted. |
| Unclear | The score matches none of his box scores, usually a Sleeper stat correction or a foul the box score leaves out. The admin can mark it locked. |

The header shows the final score, the scores locked early (with how many),
and how many are unclear. There is no forecast or lock advice once a week is
over. Marks are saved per week, so marking a past week leaves this week alone.
A player who has changed NBA teams since is matched to the team in his box
scores that week, and a starter dropped since still gets his games.

Each finished week costs one Sleeper request and one balldontlie request,
saved: last week is checked again every 6 hours (for Sleeper's stat
corrections), older weeks weekly. The browser never asks for a week after the
current one.

## Draft board

The Draft tab shows the league's draft the way Sleeper's board does: one
column per draft slot, one row per round, each card labeled with Sleeper's
pick number ("2.12"). Cards are neutral; the bottom third shows the player's
positions in their colors, split evenly when he has two or three. The backend
loads the draft with three requests (`/league/:id/drafts`, `/draft/:id`,
`/draft/:id/picks`), cached like the league.

The board only moves sideways inside its frame; the page itself scrolls down
through the rounds. On a wide screen (1100px and up) the columns share the
width, so all twelve teams fit with no sideways movement and the team names
stay at the top while you scroll. On a phone the board runs edge to edge with
compact cards (pick, first name and team logo, last name, position band), so every
round fits down the page and a swipe moves between teams, stopping on a
column.

Each pick carries a letter grade: F, D, C, B, A, then S in gold, with a minus
or plus for the lower and upper third of D to A. A player's weekly value now
(what he locks in an average week at his projected level, allowing for missed
games) is compared with the median value of the players picked around him,
the nearest round of picks, not counting him (`shared/draft.ts`). So a first
pick is held to what the top of the draft turned into and a last pick to what
the end of it did. The gap is measured in the draft's typical gap (its median
gap, scaled to a standard deviation): C is within 0.4 of the players around
him, each letter after that 0.8 more (`GRADE_STEP`), and S and F are
open-ended. It is a display label only and feeds nothing else.

A card shows one mark: the grade, or a medical cross when the player is out
for a long stretch: about a month or more of the weeks left
(`LONG_INJURY_WEEKS`, 4), or the rest of the season. Hover over it for his
predicted return. A big injury is luck, not the manager's drafting, so that
player is not graded and is not part of anyone else's comparison. A player out
for a shorter while is graded on his value in the weeks he is back
(`gradedValue`), so a short injury never lowers a grade either.

## Look

Positions always appear as colored chips (PG pink, SG orange, G coral, SF
green, PF blue, F teal, C purple, UTIL periwinkle), with the colors set once at
the top of `src/styles.css`. On a computer a slim bar stays across the top: the app's name and week, the
views as tabs (My team and Trades first, with icons, set apart from the
rest), the update time, and a menu behind your team's avatar for
light or dark mode, changing your team, switching league and signing out.
On a phone the app works like an iPhone app: a tab bar along the bottom (My
team, Rankings, Trades set apart in the middle, Draft, and More for the rest
and the settings), bottom sheets for More and the player and team cards, and
the iPhone's safe areas respected. Added to the home screen it opens full
screen as "Fantasy Tool". The sheets behave like an iPhone's
(`src/sheetGestures.ts`): pull one down from its top (or its grabber) and it
follows the finger and closes when let go far or fast enough
(`pullCloses`: 140 px, a quarter of the sheet, or a quick flick), otherwise it
springs back; sideways swipes and scrolling inside are left alone. Back (the
phone's back gesture or the browser's) closes the sheet on top instead of
leaving the app (`useBackToClose`, a history entry per open sheet). Closing a
card or sheet, however it is closed, leaves the page exactly where it was
(`openDialog` in `src/closeDialog.ts`): one opened by a tap lets go of focus
first, so nothing gets focus back on close (an iPhone does not focus a tapped
button, so the browser used to hand focus to a dropdown tapped earlier and
scroll the page to it, or draw a box around the name), one opened from the
keyboard hands focus back to its button, the scroll position is put back, and the app keeps its own scroll position on Back
(`history.scrollRestoration` is manual). The page behind a sheet does not scroll, tapping the tab you are on scrolls back to the
top, buttons and links show a pressed state, a team opened from Standings,
Team strength or Matchups gets a "Back to …" button on Teams (and Back, the
gesture or the browser's, does the same) that returns to that view where it was
scrolled, and the player card's chart is
drawn at the card's real width (`useWidth`) so its labels stay readable. Secondary table columns are hidden,
wide tables keep player names in view while they scroll, notes fold away under
"About these numbers", and the trade rosters start folded so the trade finder
is close at hand.

Next to each player's NBA team abbreviation is the team's logo. Logos come
from the NBA's own image server as SVG files, so every team's logo is equally
sharp. The NBA's files leave very different amounts of empty space around the
drawing (from about 60% to 94% of the frame filled) and range from wide
wordmarks to tall crests, so the backend reframes each one when it downloads
it (`server/logoShape.ts`): it measures what is drawn and puts it in a square
sized so every logo covers about the same area (a round logo fills 86% of its
box, `AREA_FILL`) and none runs past 90% of the box's width or height
(`EDGE_FILL`), so it never touches what sits beside it. A file it cannot
measure safely is served as it came. Each team has a version
drawn for light backgrounds and one for dark backgrounds, and the app shows the
one that matches the theme. The browser asks the backend
(`/api/logos/:team/:light|dark`), which downloads each logo once and caches it
for 30 days; logo files are never stored in the repo. If a logo can't be
downloaded, the abbreviation shows alone. `npm run check:logos` downloads all
60 and writes `.cache/logo-preview.html` so you can see them side by side.

In the trade builder, each team's card lists the players who would join
(green +) and leave (red −), with each one's player value. The trade finder
opens with your best nine starters in Sleeper's slots beside need and cover by
position, with the thinnest spot and the position with the most depth tagged.
These tags use the same rules as the trade explanations, so they always agree.

Standings draw a dashed line under the last playoff spot, using the playoff
start week and team count from the league's Sleeper settings.

## Layout

```
server/   Local backend: Sleeper client, cache, snapshot assembly, mock league
server/stats/  Stats source (balldontlie), player matching, per-player summaries
shared/   Types, lock-in value and lineup analysis used by backend and frontend
src/      React app
scripts/  One-off tools
```

## Roadmap

1. **League dashboard.** Done.
2. **Player stats.** Done. A stats source behind a `StatsProvider` interface,
   matched to Sleeper's player IDs, scored with the league's settings.
3. **Team analysis.** Done: lock-in value, best-lineup search, free-agent
   upgrades, team strength.
4. **Trade analyzer.** In progress. Done: grades and strength change for any
   two-team trade; a trade finder with reasons; projections using last
   season; each team's real schedule in the model. To do: playoff weeks
   (on hold until the owner decides how they should count).
5. **Deeper analysis.** Past seasons as a guide to who is likely to rise or
   fade, and other ways to surface moves that are easy to miss. No chatbot:
   everything is computed from data.

## Notes on Sleeper's API

- It is read-only and needs no login. This tool cannot change your league.
- Sleeper's docs describe NFL only. This tool uses the same endpoints with `nba` as the sport.
- It is free for non-commercial use.
