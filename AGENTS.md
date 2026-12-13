# AGENTS.md

Guide for any coding agent working on this repo. Keep it current: update it in the same commit whenever the layout, commands, conventions, rules file, UI principles or commit rules change.

## What Ferma is

Ferma is an Atlassian Forge app (Codegeist 2026) that turns a race weekend's car-fault list in Jira Service Management into a repair schedule.
The schedule beats the next session start while obeying the FIA curfew (Restricted Periods) and parc fermé rules.

Full product brief: [BRIEF.md](BRIEF.md). Deadline: Dec 22, 2026, 12:00 pm PT.

## Repo layout

```
manifest.yml              Forge manifest: modules, resources, permissions
.nvmrc                    Node version for local work and the Forge CLI
static/icons/             Icon for the issue panel
PRIVACY.md, TERMS.md      Privacy policy and terms linked from the installation page
package.json              Backend deps and all npm scripts (run everything from the root)
tsconfig.json             TypeScript config for the backend (src/)
src/
  index.ts                Forge resolver entry (functions the UI calls via @forge/bridge) and the `intake` trigger handler
  live.ts                 Storage keys, demo clock, re-planning and the JSM issue created/updated handling (Forge side)
  domain/
    types.ts              Domain model: event, sessions, cars, chassis, parts/spares, mechanics, job templates, faults, history
  demo/
    meridian.ts           Master data for the fictional demo team (part types, mechanics, fault types and job templates)
    generateWeekend.ts    Deterministic demo weekend (seeded): timetable, spares, Friday faults, live FP3 crash, history
    rng.ts                Seeded PRNG
  atlassian/
    client.ts             Product REST client (asApp / asUser) with ApiError
  seed/
    assetsModel.ts        Assets schema Ferma creates: Chassis, Car, Part Type, Part (+ "Ferma ID" for idempotency)
    seedDemo.ts           "Load demo weekend": short idempotent steps (Assets schema, types, objects, chosen JSM project, requests, storage)
    seedDemo.test.ts      Runs the seeder against an in-memory fake of the Assets and JSM APIs
  scheduler/
    schedule.ts           Deterministic scheduler: open faults -> jobs -> plan (start, mechanics, spare, why), ready time, headroom, critical path
    curfew.ts             Restricted Period windows for an event, from the rules file
    replan.ts             Re-plan state: jobs started before the re-plan keep their slot (`locked`), the rest is planned again
    learned.ts            Learned durations: 80th percentile of past jobs once there are 5 or more, else the template
    types.ts              Plan types and options (forced spares, curfew exceptions, learned durations)
    schedule.test.ts      Demo story (-18 / +6), hand-built cases for contention, curfew, missing spares, cycles
  intake/
    parseFault.ts         Deterministic parser: JSM request text -> Fault (field lines first, then keywords; unreadable requests go to triage)
  options/
    options.ts            Options engine: current plan, borrow a cover spare, curfew exception, spare chassis, skip the session; ready time, headroom, costs and side effects with FIA articles
    applied.ts            Applied choices per car (stored in Forge storage `plan:choices`, log in `plan:log`), merged into the team plan; Jira comment text
  assistant/
    answers.ts            What the Rovo actions return: weekend status, car options, what-if borrow, explain a fault, find rules (pure, re-runs the scheduler)
    answers.test.ts       Checks the answers against the demo story
  rules/
    fia-2026-sporting.json  FIA rules the scheduler obeys (see "FIA rules" below)
    rules.ts              Typed loader for the rules file
    rules.test.ts         Checks article references, evidence and ambiguity links
    rulesView.ts          Rules screen data: every rule in plain words, its article and page, and how Ferma uses it (enforced, options, reference)
static/ui/                Custom UI (React + Vite + TypeScript), one project, three builds (vite --mode board | fault-panel | setup)
  src/board/              Weekend Board (jira:globalPage): tabs Weekend (car cards, Timeline.tsx, OptionsDrawer.tsx) and Rules (RulesPage.tsx)
  src/setup/              Ferma setup (jira:adminPage, also the app's configure page): demo load/reset, fault project, timetable, crew, job templates, Assets mapping
  src/fault-panel/        Fault panel (jira:issuePanel, shown on JSM requests)
  src/shared/             Shared components and helpers (SetupDemo.tsx: the Load demo weekend flow, used by the board and Setup)
  build/board/            Build output (git-ignored), served as Forge resource "board"
  build/fault-panel/      Build output (git-ignored), served as Forge resource "fault-panel"
  build/setup/            Build output (git-ignored), served as Forge resource "setup"
```

Where data lives: cars, chassis, parts and spares in Assets; faults as JSM requests; templates, mechanics, timetable, plans and duration history in Forge SQL; settings in Forge storage.

Seeder notes (learned on the dev site):
- Assets is called through `requestJira` at `/jsm/assets/workspace/{workspaceId}/v1/...`; workspace id from `/rest/servicedeskapi/assets/workspace`.
- Attribute codes: type 0 with defaultTypeId (0 Text, 1 Integer, 6 DateTime, 10 Select); type 1 = reference (typeValue = target object type id, additionalValue = reference type id).
- Object type descriptions are limited to 70 characters.
- `icon/global` and `config/referencetype` return 401 for the app; the seeder falls back to icons and reference types used by existing schemas.
- The app does not create JSM projects: `POST /rest/api/3/project` failed on the dev site (templates missing; one made a service_desk project with no service desk). Setup shows a picker of service projects (`listServiceProjects` resolver); the choice is saved in Forge storage (`settings:faultProjectKey`). With no choice it uses key FERMA, a project named "Ferma…", or the only service project; otherwise `seedStep` returns `{ needsProject }` and the UI asks. Dev site project: "Ferma Race Faults", key FRM.
- Request type preference for faults: fault, broken hardware, problem, incident, report, issue, help.
- Assets lets only Jira administrators create object schemas. Where the app's group (atlassian-addons-admin) lacks "Administer Jira" (the Codegeist dev site), Assets calls fall back to the admin who clicked (`withFallbackOn403`, remembered as `assetsAsUser`); if no user token is available either, the seeder says which permission to grant.
- Fault requests carry an indexed `ferma` issue property (manifest `jira:entityProperty`) so the seeder can find them again.

Live re-planning: the `ferma-fault-intake` trigger (avi:jira:created/updated:issue) adds new requests in the fault project as faults and resolves faults whose request is done, then re-plans at the demo time. The plan state (`plan:state`: plannedAt + locked jobs) lives in Forge storage; reloading the demo weekend clears it with choices, events and triage. The board polls every 30 s and has "Re-plan now" and "Log a test fault for car 2" (creates a real JSM request).

Setup page: "Reset the demo to its start" (`resetDemo`, Jira admins only) regenerates the weekend with the seeded request keys, restarts the demo clock and clears choices, plan state, events and triage; requests added later stay open in Jira and are listed. `setFaultProject` (admins only) saves `settings:faultProjectKey`. The page is read-only for timetable, mechanics, templates and Assets; editing them is not built.

Rovo: `rovo:agent` "Ferma" with five read-only `action` modules (`ferma-weekend-status`, `ferma-car-options`, `ferma-what-if-borrow`, `ferma-explain-fault`, `ferma-find-rules`), each a function `rovo-*` exported from `src/index.ts`. The same actions are the tools of the `rovo:mcp` module `ferma-mcp`. `app.rovo` (tag, description, keywords) is required with `rovo:mcp`. Actions return the scheduler's numbers; the agent prompt forbids computing them and cannot apply options (people apply them on the board). Rovo must be activated on the site for the agent to appear; it is on the Codegeist dev site (one-atlas-lwxc.atlassian.net, until 2027-03-12, fault project FRM).

Distribution: production is shared with anyone via the installation link in the developer console (Manage > Distribution, Jira). The link installs the latest production deployment, so redeploy production after every change judges should see. Support contact, privacy policy and terms point to the GitHub repo (issues, PRIVACY.md, TERMS.md); those links work once the repo is public.

Planned (not built yet): Forge SQL migrations, editing setup data.

## Commands

All from the repo root. Node version is pinned in `.nvmrc` (24.24.0): run `nvm use` first. The Forge CLI (a dev dependency, used via `npx forge`) refuses Node older than 24.22.1. The deployed functions run on the Forge `nodejs22.x` runtime set in `manifest.yml`.

| Task | Command |
| --- | --- |
| Install | `npm install` (also installs `static/ui` via `postinstall`) |
| Build UI | `npm run build` |
| Type-check | `npm run typecheck` |
| Test | `npm test` |
| Lint manifest | `npx forge lint` |
| Log in (once per machine, needs an Atlassian API token, done by a human) | `npx forge login` |
| Register app (once, writes the app id into manifest.yml) | `npx forge register` |
| Deploy to development | `npm run build && npx forge deploy -e development` |
| Install on the dev site | `npx forge install -e development --product jira --site <your-site>.atlassian.net` |
| Upgrade an install after adding scopes | `npx forge install --upgrade -e development --product jira --site <your-site>.atlassian.net` |
| Deploy for judges (the installation link installs production) | `npm run build && npx forge deploy -e production` |
| Codegeist dev site (free, with Rovo, 90 days) | `npx forge site provision`, then `npx forge install --demo-site -e development --product jira` |
| Tunnel (live backend reload) | `npx forge tunnel` (UI: `npm run dev:board` in a second terminal, then reload Jira) |

`forge deploy` must run after `npm run build`: Forge uploads `static/ui/build/*` as it is.

## Coding conventions

- TypeScript everywhere, `strict: true`. No `any` without a comment explaining why.
- Backend code in `src/`, UI code in `static/ui/src/`. The UI talks to the backend only through `@forge/bridge` `invoke()` calls to resolvers in `src/index.ts`.
- Pure logic (scheduler, options engine, rules evaluation) has no Forge imports, so it runs in plain unit tests.
- Times are stored and computed in UTC (ISO 8601 or epoch ms). Convert to track local time only for display.
- Durations are integer minutes.
- No external egress: no calls outside Atlassian. Data stays in Forge SQL, Forge storage, Jira, JSM and Assets.
- Tests sit next to the code as `*.test.ts` (Vitest).
- Demo data uses only the fictional team Meridian Racing, cars 2 and 23, at the fictional Valmont Grand Prix. No real team names, logos, liveries or drivers.
- The demo weekend is generated by `generateDemoWeekend(seed)`: same seed, same data. Its `expectedDemoOutcome` (car 23: −18 min on the current plan, +6 min borrowing car 2's spare floor) is the target the scheduler's tests must reproduce. If you change templates, spare ETAs or the generated history, keep that test green (the story is computed with learned durations).
- The demo runs on a demo clock that starts at the generator's `now` (FP3 + 35 min) when "Load demo weekend" is clicked, so the story plays the same on any date.

## FIA rules

- File: [src/rules/fia-2026-sporting.json](src/rules/fia-2026-sporting.json). Source: FIA 2026 F1 Sporting Regulations, Section B, Issue 9 (2026-10-01), the latest issue. The URL and SHA-256 of the PDF are in the file. When the FIA publishes a new issue, diff the cited articles and update pages.
- `evidence` lists FIA Technical Delegate reports used to settle unclear text; reference them with `evidenceRefs`.
- Every rule must carry an `article` reference (and a `page`). `npm test` fails if one is missing.
- Rules come from the FIA text, never from memory or press reports. Paraphrase; don't paste long quotes.
- If the text is unclear, add an entry to `ambiguities` with the interpretation used, `status: "open"` and `needsDecision: true`. Don't guess silently. Settled entries keep their history with `status` resolved, decided or noted.
- Bump `rulesFileVersion` on every change. The Rules screen shows it.

## Scheduler: no LLM

The scheduling path (job ordering, mechanic assignment, ready times, critical path, options and their costs) is deterministic and explainable. No LLM call anywhere in it. The same inputs always give the same plan, and every scheduled job records why it sits where it does (waiting for a mechanic, a spare, a preceding job, or a curfew window). Rovo may read the plan and call actions (`src/assistant/answers.ts`), but never computes it.

How it works (`src/scheduler/schedule.ts`): serial list scheduling. The eligible job with the longest remaining chain goes next (ties: severity, logged time, id). It starts at the earliest time when its predecessors are done, its spare is at the car, enough mechanics with the skill are free for the whole job (own crew first, then shared) and it overlaps no Restricted Period not covered by an exception. Jobs are not split. Spares: earliest-available free part of the type; another car's cover only through `spareAssignments`. A job that can't be placed goes to `unscheduled` with a reason and the car's headroom is null. The plan is made at `plannedAt` (the demo clock's start, or the last re-plan) so it does not drift as the clock runs; started jobs are locked on re-plan.

Durations: `ScheduleInput.history` (resolved past jobs) feeds `learnDurations`. With 5 or more samples a job is planned at the 80th percentile of what it took (on time four times in five; a median would be late half the time), otherwise at the template. An applied option's `durations` still wins. Every scheduled job carries `duration` (source, samples, range, text), shown in the fault panel, the timeline and Setup. The demo history is tuned so the learned plan gives the −18 / +6 story; rear suspension stays on its template (4 samples) on purpose.

Options (`src/options/options.ts`) re-run the scheduler with one change, or apply a rule from the rules file; every cost and side effect that comes from a rule carries its `article` (a test checks they exist in the rules file). The recommendation is the available option that makes the next session with the fewest costs. Applying an option (`applyOption` resolver) stores it, logs who chose it, and writes an internal note on each of the car's open fault requests. The board's options drawer opens by itself once when a car's headroom is negative. The spare chassis build time is team data (`Team.spareChassisBuildMin`), not a rule.

## UI principles

- Build on Atlassian Design System: `@atlaskit/tokens` and `@atlaskit/*` components. It must look native in Jira, in light and dark mode. Use tokens, not hard-coded colours.
- Custom UI needs `permissions.content.styles: ['unsafe-inline']` in the manifest (Atlassian components inject styles) and `enableJiraTheme()` from `static/ui/src/shared/theme.ts` (colour from Jira plus spacing, shape and typography tokens). Without either, layouts collapse.
- One number leads every screen: **headroom** = next session start minus predicted ready time. Positive is green ("+6 min"), within 10 minutes is amber, negative is red ("−18 min"). Nothing else uses those three colours (severity, status and other lozenges use neutral appearances: default, new, inprogress).
- Time runs left to right, with "now" and the session start as the two fixed lines.
- Every scheduled job can explain itself on hover or click.
- Tabular figures for all times and durations. Show track local time, with the team's home time on hover.
- Design every state: empty ("Both cars clear"), loading, error with retry, no permission, install incomplete (points to Setup).

## Commit rules

- GitHub: `Abdullah49645/ferma`. License: MIT, copyright Abdullah Bin Saad.
- No co-author lines in commits. No mentions of AI tools anywhere in the repo (code, comments, docs, commit messages).
- When handing over an update, chain install, test, commit and push in one command, for example:

  ```bash
  npm install && npm test && git add -A && git commit -m "message" && git push
  ```
