# Ferma — Project Brief

Codegeist 2026 entry (Atlassian Forge hackathon on Devpost).
Category: Apps for Specialized Industries (motorsport).
Author: Abdullah Bin Saad
Deadline: Dec 22, 2026, 12:00 pm PT (Dec 23, 1:00 am Pakistan time).

## One-line pitch

Ferma turns a race weekend's car-fault list in Jira Service Management into a repair schedule that beats the next session start, inside the FIA curfew and parc fermé rules.

## The problem

- An F1 team logs roughly 300 to 350 car faults per race weekend in Jira Service Management, each linked to a part in Assets.
- Nothing turns that list into a plan: which jobs to do first, who does them, which spare they need, and whether the car will be ready for the next session.
- Time windows are hard limits: overnight curfew periods (with a few exceptions per season), parc fermé limits from qualifying onwards, and fixed session start times.
- Wrong calls cost sessions and races: missed qualifying, spare-chassis penalties, wasted curfew exceptions.
- The same problem exists in Formula E, endurance racing and airline line maintenance (fixing defects within the ground time before departure).

## What the app does

1. Reads open faults from JSM. Each fault is linked to a car and a part asset.
2. Turns each fault into repair jobs from templates: duration, crew skill, required spare, and precedence (for example floor off before diffuser).
3. Schedules jobs across each car's mechanics as a resource-constrained scheduling problem, with time windows from the session timetable and curfew periods. Deterministic, explainable scheduler. No LLM in the scheduling path.
4. Answers: will this car make the next session start? If not, compares options with cost, penalty and ready time:
   - spend a curfew exception
   - switch to the spare chassis (and its penalty)
   - skip a session
   - borrow a shared spare from the other car (and show the exposure it creates)
5. Shows a countdown timeline to session start with curfew bands and the critical path. Re-plans when a new fault is logged.
6. Learns job durations from resolved faults (history), replacing template estimates over time.
7. Rovo agent plus actions ("If car 2 takes the spare floor, what happens to car 23's cover?"). The same actions are exposed through a rovo:mcp module.

## User interface

Ferma is judged on design (20%), so the UI must feel like a finished product, not a dashboard of widgets. Build on Atlassian Design System tokens and components (`@atlaskit/tokens`, `@atlaskit/*`) so it looks native in Jira and works in light and dark mode.

### Principles

- One number leads every screen: **headroom**, the time between a car's predicted ready time and the next session start. Positive is green ("+6 min"), within 10 minutes is amber, negative is red ("−18 min"). Nothing else uses those three colours.
- Time always runs left to right, with "now" and the session start as the two fixed lines.
- Every scheduled job can explain itself: hover or click shows why it sits where it does (waiting for a mechanic, a spare, a preceding job, or a curfew window).
- Tabular figures for all times and durations. Times shown in track local time, with the team's home time on hover.
- No real team names, logos, liveries or drivers. Demo team: Meridian Racing, cars 2 and 23.

### Screen 1: Weekend Board (Jira global page, the main screen)

- **Header bar:** event name, current session state (for example "FP3 running"), next session and a live countdown to its start, curfew status ("Curfew opens in 3h 12m", or "In curfew until 07:00"), and curfew exceptions left this season ("4 of 6").
- **Car cards (one per car, side by side):** car number, chassis ID, headroom chip, open fault count, critical-path length, and the single biggest blocker in one line ("Waiting for rear floor spare, ETA 13:40").
- **Timeline (the hero):** one lane per mechanic, grouped under each car. Jobs are bars coloured by state (planned, in progress, done, blocked). Curfew periods are hatched bands nobody can schedule into. A vertical line marks the session start; the critical path is outlined. Zoom from the full weekend to the next three hours.
- **Fault inbox (left rail):** new faults from JSM not yet planned, newest first, each with car, part and severity. New arrivals animate in, and the plan re-calculates within seconds with a short "Re-planned: car 23 now −18 min" toast.
- **Options drawer (opens automatically when any car's headroom goes negative):** side-by-side option cards, each with ready time, resulting headroom, cost (curfew exception used, grid or pit-lane penalty, session skipped) and side effects ("Car 2 loses floor cover until Sunday"). One primary button per card: "Apply plan". Applying writes the chosen plan back to Jira and logs who chose it and when.

### Screen 2: Fault panel (JSM issue panel on each fault)

- Where this fault sits in the plan: its jobs, assigned mechanics, start and finish times, and the spare it needs with that spare's location (garage, truck, in transit, factory).
- Whether it is on the critical path for the next session, shown as a clear badge.
- Duration estimate and its source: "Template: 45 min" or "Learned from 12 similar faults: 38 min (range 31 to 52)".

### Screen 3: Options compare (full view)

- Same option cards as the drawer, plus a mini timeline per option, so the trade-off is visible, not just described.

### Screen 4: Rules

- Every rule the scheduler obeys, in plain words, with its FIA article reference and a link to the regulation PDF. Shows the rules file version. Judges should be able to check any constraint here.

### Screen 5: Setup (admin page)

- Session timetable for the event (with sprint-format support), mechanics and their skills, job templates per fault type, and which Assets object types map to cars, parts and spares.
- **"Load demo weekend" button:** seeds Meridian Racing, both cars, parts, spares, mechanics, templates, a fault history for learned durations, and a live FP3 scenario. Judges must reach the hero demo in one click after installing.

### States to design

Empty (no faults: "Both cars clear"), loading, error with a retry, no permission, and an install-incomplete state that points to Setup.

## Rules must come from the FIA text, not memory

Source: FIA 2026 F1 Regulations, Section B (Sporting), latest issue:
https://api.fia.com/system/files/documents/fia_2026_f1_regulations_-_section_b_sporting_-_iss_07_-_2026-06-25.pdf

Encode as a versioned rules file (for example `src/rules/fia-2026-sporting.json`), every rule carrying its article reference:

- Curfew restricted periods (reported: RP1 from 42h to 29h before FP1; RP2 from 18h to 4h before FP1; RP3 before FP3). Verify against the text.
- Number of curfew exceptions per season per period. Reports conflict (six vs four). Settle from the text.
- Parc fermé start (when the car leaves the pit lane for qualifying) and Appendix B2, Parc Fermé Permitted Works.
- Spare chassis use and its consequence (pit-lane start under parc fermé).
- Race-morning working window.

## Platform

- Atlassian Forge, Node.js 22.x or 24.x LTS, TypeScript.
- Jira Service Management (faults as requests), Assets (cars, parts, spares, chassis), Jira work items for repair jobs if useful.
- Forge SQL for schedules, durations history and plans. Forge storage for settings.
- Custom UI (React) for the timeline view; UI Kit where simpler.
- Modules: jira global page (Ferma board), JSM issue panel (fault's slot in the plan), event triggers on issue created/updated (re-plan), scheduled trigger if needed, rovo:agent + action modules, rovo:mcp.
- Teamwork Graph integration only if API access works on the dev site by day 7.
- Keep data inside Atlassian (no external egress) to stay eligible for "Runs on Atlassian" style judging.

## Data model (first pass)

- Car: id, chassis asset, driver number, assigned mechanics.
- Part asset: part number, car installed on, spare count at track, location (garage, truck, in transit, factory).
- Fault: JSM request, car, part asset, severity, logged time, status.
- Job template: fault type to jobs; each job has duration estimate, skill, spare required, predecessors.
- Mechanic: skills, car assignment, shift availability.
- Session timetable: FP1, FP2, FP3, Qualifying, Race (and sprint format), per event, in track local time.
- Plan: scheduled jobs (start, end, mechanic), ready time per car, critical path, chosen option, explanation per job.

## Demo story (video under 5 minutes)

Fictional team "Meridian Racing". No real team branding, logos or names.

1. Saturday, FP3: car 23 hits the wall. Faults arrive in JSM.
2. Ferma re-plans live: the car misses qualifying by 18 minutes on the current plan.
3. Options panel: borrow car 2's spare floor (ready with 6 minutes spare, leaves car 2 without cover) or switch to the spare chassis (pit-lane start).
4. The team picks one; the timeline updates; mechanics see their jobs.
5. Rovo agent question about the trade-off.

## Judging criteria (20% each)

Technological implementation, design, potential impact, innovation, presentation.
Judges install the app on their own test site, so a one-click demo-data seeder and clear setup steps are mandatory.

## Repository rules

- Keep an `AGENTS.md` at the repo root for any coding agent working on this project. It must cover: what Ferma is (two lines), repo layout, how to install, build, test, deploy (`forge deploy`), install on the dev site (`forge install`), run `forge tunnel`, the coding conventions, where the FIA rules file lives and that every rule needs an article reference, the scheduler's no-LLM rule, the UI principles above, and the commit rules below. Update it whenever any of those change.

- GitHub user: Abdullah49645. Repo name: ferma.
- MIT license, copyright Abdullah Bin Saad.
- No co-author lines in commits and no AI-tool mentions anywhere in the repo.
- When handing over an update, chain install, test, commit and push in one command.

## 10-day plan

1. Dec 13: read the FIA rules and write the rules file. Forge scaffold, dev site with JSM and Assets.
2. Dec 14: data model in Assets and JSM; demo weekend generator with realistic fault history.
3. Dec 15: scheduler with unit tests against hand-checked cases.
4. Dec 16: options engine (curfew exception, spare chassis, skip session, borrow spare).
5. Dec 17: countdown timeline view with curfew bands and critical path; live re-plan on new faults.
6. Dec 18: learned durations; JSM issue panel.
7. Dec 19: Rovo agent and actions, rovo:mcp; Teamwork Graph if available.
8. Dec 20: judge install path, one-click demo data, README, design polish.
9. Dec 21: record the video.
10. Dec 22: Devpost submission and final checks.
