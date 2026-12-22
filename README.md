# Ferma

**Turns a race weekend's car-fault list in Jira Service Management into a repair schedule that beats the next session start, inside the FIA curfew and parc fermé rules.**

Codegeist 2026 entry. Category: Apps for Specialized Industries (motorsport). Built on Atlassian Forge; runs entirely on Atlassian (no external egress).

![The Weekend Board: car 23 misses Qualifying by 18 minutes on the current plan](docs/board.png)

---

## The problem

An F1 team logs a few hundred car faults over a race weekend, each tied to a part. The list says what is broken. It does not say what to fix first, who fixes it, which spare it needs, or whether the car will be ready when the pit lane opens.

The deadlines are hard. The FIA forbids garage work during overnight Restricted Periods, apart from a few exceptions per season. From qualifying onwards, parc fermé limits what may be touched. Sessions start on time whether the car is ready or not. A wrong call costs a qualifying run, a pit-lane start or a curfew exception the team cannot get back.

## What Ferma does

1. **Reads the faults** from a JSM service project. Cars, chassis, part types and spares live in Assets.
2. **Turns each fault into repair jobs** from templates: duration, crew skill, required spare and order (for example "floor off" before "diffuser").
3. **Schedules every job** across the mechanics. It respects spare arrival times, crew skills and the FIA Restricted Periods, and finds the critical path.
4. **Leads with one number: headroom.** That is the next session start minus the predicted ready time. Green "+6 min", amber within 10 minutes, red "−18 min".
5. **When a car is late, compares options**, each re-planned by the same scheduler: borrow the other car's spare, spend a curfew exception, build up the spare chassis, or skip the session. Every cost and side effect cites the FIA article it comes from. "Apply plan" records who chose it and writes an internal note on each of the car's fault requests.
6. **Re-plans live.** A new request in the fault project is parsed into a fault and the plan updates. Jobs already started keep their slot.
7. **Learns durations.** With 5 or more past jobs of a kind, Ferma plans at the 80th percentile of what they took. That keeps the plan on time four times in five; a median would be late half the time. Otherwise it uses the template, and every job shows which source it used.
8. **Answers questions in Rovo.** The Ferma agent and an MCP server expose the same read-only actions, such as "If car 23 takes car 2's spare floor, what happens to car 2's cover?". The agent reads the scheduler's numbers and never computes them itself.

**The scheduler is deterministic and explainable. There is no LLM anywhere in the scheduling path.** The same inputs always give the same plan. Every job records why it sits where it does: waiting for a mechanic, a spare, a preceding job or a curfew window.

![The options for car 23: borrowing car 2's spare floor makes Qualifying with 6 minutes in hand](docs/options.png)

## Screens

| Screen | Where | What it shows |
| --- | --- | --- |
| **Weekend Board** | Jira › Apps › Ferma | Car cards with headroom, blocker and critical path. A timeline with one lane per mechanic, curfew bands, "now" and the session start lines, plus a hover explanation for every job. The options drawer opens by itself when a car goes negative. |
| **Rules** | Board › Rules tab | Every FIA rule Ferma uses, in plain words, with its article, page, a link into the regulation PDF and how Ferma uses it (enforced, options, reference). Ambiguous text is listed with the interpretation used. |
| **Fault panel** | On each JSM request | The fault's jobs, mechanics, times and spare, whether it is on the critical path, and its duration source ("Learned from 13 similar faults: 19 min (range 14 to 20)"). |
| **Ferma setup** | Jira settings › Apps › Ferma setup | Demo load and reset, fault project picker, timetable and curfew windows, crew, job templates (template vs planned duration), Assets mapping. |
| **Ferma agent** | Rovo Chat | Weekend status, a car's options, what-if borrow, explain a fault, find FIA rules. |

![The timeline after the borrow: every job on car 23 finishes before Qualifying](docs/timeline.png)

## Install and try it (judges)

You need a Jira Cloud site with **Jira Service Management** (with Assets) and, for the agent, **Rovo**. The free Codegeist development site (`forge site provision`) has all of these.

1. **[Install Ferma](https://developer.atlassian.com/console/install/9a184d5d-115c-4915-acac-cdab29fda180?signature=AYABePAdeu3XxQp7w%2Bx0hkEyAwUAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBkN6DW5gvP9g5Xn6h%2BYTuwAAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDGwg3f7Yjc0UD%2BL72QIBEIA7qOw11fcsonRm6Aq%2B%2F%2FNc5nu7NJAIh7zXvNQJSd%2B0abeFERUUdPc1IQGApwPIxDc8Ib7Av9qOhMZK%2FaIAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgH%2FWH0TDpSShd7xb7eWFVJTAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMKNClUxaB0s8oKAXUAgEQgDudrKaupHBYBsvlaCjyyQxOZrqF6TWxpaGXTPxLpG26K6%2FW2Ff2%2FNrFDuA28%2FY9FKx9Ui3kYtRy3ukGvgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAd2yy1PkTl%2BCCsllR6srJcYAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxBd9cuad4BoTXyXwECARCAO%2Bu%2FoAQAN92wl8aLeNXu7CA833KAKz%2B7kd2wocN39Sf%2BZP2wE6iW2tkxEIqH6v%2ByezHRGCh%2BE3MGtVOoAgAAAAAMAAAQAAAAAAAAAAAAAAAAAPW1D%2F2Ypp5w1279BhEdkar%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIJqKo8EOY23YntLuGH2TrFaUVcV5760oxLPOiwtsHbgxn4anbaiaOMHV%2Fo34Y2OKseuZg5r4P9U%2BuVsmavtFtLoXg%3D&product=jira)**. Choose your Jira site.
2. **Create a service project for the faults** (recommended): Jira › Create space › Service management › *Basic IT service management*, named **Ferma Race Faults**. Ferma picks a project named "Ferma…" by itself. You can also pick any existing service project on the board.
3. **Open the board:** Jira › Apps › **Ferma**. If Jira asks, click **Allow access**. On some sites only Jira administrators may create Assets schemas, and Ferma then creates its schema as you.
4. **Click "Load demo weekend".** It runs in about a minute, with a progress bar. It creates:
   - an Assets schema "Ferma" (chassis, cars, part types, parts and spares)
   - the open faults as requests in your project
   - the fictional team **Meridian Racing** mid-FP3 at the Valmont Grand Prix, with a fault history for learned durations

   It is safe to run again.

### The demo story (about 3 minutes)

1. **Car 23 crashed in FP3.** Its card reads **−18 min** to Qualifying on the current plan, and the options drawer opens by itself.
2. **Compare the options.** Borrowing car 2's spare floor gives **+6 min**. The side effect is that car 2 has no floor cover until the spare in transit arrives at 14:56. The spare chassis and skipping Qualifying are there too, with their FIA costs.
3. **Click "Apply plan"** on the borrow. The timeline re-plans, and an internal note appears on each of car 23's requests.
4. **Hover any bar on the timeline** to see why it sits there.
5. **Open a fault request** (for example the floor damage) to see the Ferma plan panel and its learned duration.
6. **Click "Log a test fault for car 2"** on the board. A real JSM request is created, and the board shows the new plan within 30 seconds (or click "Re-plan now").
7. **Open Rovo Chat**, choose the **Ferma** agent and ask: *"If car 23 takes car 2's spare floor, what happens to car 2's cover?"*
8. **Open the Rules tab** to check any constraint against the FIA text.

To start over: **Ferma setup › Reset the demo to its start** (Jira admins).

## How Ferma meets the Codegeist requirements

| Requirement | How |
| --- | --- |
| Built on Forge | A single Forge app (`manifest.yml`), runtime `nodejs22.x`, with Custom UI (React and Atlassian Design System). |
| Forge modules | `jira:globalPage` (board), `jira:issuePanel` (fault panel), `jira:adminPage` (setup, also the configure page), `jira:entityProperty` (indexed fault link), `trigger` on `avi:jira:created:issue` / `avi:jira:updated:issue` (live re-plan), `rovo:agent` with 5 `action` modules, and `rovo:mcp` exposing the same 5 actions as tools. |
| Atlassian products | Jira Service Management (faults as requests, internal notes on apply), Assets (cars, chassis, part types, parts and spares via the Assets REST API), Jira (global page, issue properties, triggers), Rovo (agent and MCP). |
| Runs on Atlassian | No external egress: all data stays in Forge storage, Jira, JSM and Assets. `forge deploy` reports the app as eligible for the Runs on Atlassian program. |
| Not a hard-coded demo | The scheduler plans whatever faults, crew, spares and timetable it is given. The demo weekend is generated from a seed. New requests are parsed and planned live. The 84 unit tests include hand-built cases for crew contention, curfew windows, missing spares and dependency cycles. |

## How it works

```
JSM request ──▶ intake trigger ──▶ parseFault ──▶ faults ─┐
Assets (cars, parts, spares) ─────────────────────────────┤
Job templates, crew, timetable ───────────────────────────┼──▶ scheduler ──▶ plan ──▶ board / fault panel / Rovo
FIA rules file (curfew windows) ──────────────────────────┤        ▲
Resolved-job history ──▶ learned durations ───────────────┘        │
                                       options engine ─────────────┘ (re-runs the scheduler with one change)
```

- **Scheduler** (`src/scheduler/schedule.ts`): serial list scheduling. The eligible job with the longest remaining chain goes next. It starts at the earliest time when its predecessors are done, its spare is at the car, enough skilled mechanics are free for the whole job, and it overlaps no Restricted Period without an exception. A job that cannot be placed is reported with its reason, never dropped silently.
- **Options engine** (`src/options/options.ts`): each option is a full re-plan with one change. Costs and side effects carry the FIA article; a test checks that each one exists in the rules file.
- **FIA rules** (`src/rules/fia-2026-sporting.json`): taken from the FIA 2026 F1 Sporting Regulations, Section B, Issue 9 (2026-10-01). The file records the PDF's URL and SHA-256, and every rule carries its article and page. Where the text is unclear, the file records the interpretation Ferma uses and the FIA Technical Delegate reports that support it.
- **Rovo** (`src/assistant/answers.ts`): pure functions over the same scheduler. The agent's prompt forbids it from computing times itself, and it cannot apply options; people apply them on the board.

All demo data is fictional: Meridian Racing, cars 2 and 23, the Valmont Grand Prix. No real teams, drivers, logos or liveries.

## Development

Requirements: Node 24 (see `.nvmrc`), an Atlassian account and a Jira site with JSM and Assets.

```bash
nvm use
npm install            # also installs static/ui
npm test               # Vitest
npm run typecheck
npm run build          # builds the three Custom UI bundles
npx forge deploy -e development
npx forge install -e development --product jira --site <your-site>.atlassian.net
```

For a free site with Rovo: `npx forge site provision`, then `npx forge install --demo-site -e development --product jira`.

The backend, scheduler, options engine and rules file are in `src/`; the Custom UI is in `static/ui/`. Tests sit next to the code as `*.test.ts`.

## Privacy and terms

Ferma stores data only on Atlassian's platform in your site and sends nothing outside Atlassian. See [PRIVACY.md](PRIVACY.md) and [TERMS.md](TERMS.md).

## License

[MIT](LICENSE) © 2026 Abdullah Bin Saad
