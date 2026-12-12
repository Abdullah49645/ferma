import { useMemo, useState } from 'react';
import { token } from '@atlaskit/tokens';
import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import Tooltip from '@atlaskit/tooltip';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';

export interface TimelineJob {
  id: string;
  carId: string;
  issueKey: string | null;
  name: string;
  start: string;
  end: string;
  mechanicIds: string[];
  critical: boolean;
  explanation: string;
  /** "Template: 45 min" or "Learned from 12 similar faults: 38 min (range 31 to 52)". */
  duration: string;
  spare: string | null;
}

export interface TimelineData {
  jobs: TimelineJob[];
  unscheduled: { id: string; carId: string; name: string; reason: string }[];
  mechanics: { id: string; name: string; carId: string | null; skills: string[] }[];
  curfewWindows: { id: string; start: string; end: string; article: string; excepted: boolean }[];
}

type Zoom = 'next3h' | 'session' | 'weekend';

const LABEL_W = 170;
const LANE_H = 30;
const MIN = 60_000;

const tabular = { fontVariantNumeric: 'tabular-nums' } as const;

/**
 * The hero view: one lane per mechanic, grouped under each car. Time runs left to right; "now" and the next
 * session start are the two fixed lines. Curfew periods are hatched. Critical-path jobs are outlined.
 */
export function Timeline({
  data,
  cars,
  sessions,
  now,
  plannedAt,
  nextSession,
  tz,
  homeTz,
}: {
  data: TimelineData;
  cars: { id: string; number: number }[];
  sessions: { id: string; start: string; end: string }[];
  now: string;
  plannedAt: string;
  nextSession: { id: string; start: string } | undefined;
  tz: string;
  homeTz: string;
}) {
  const [zoom, setZoom] = useState<Zoom>('session');
  const [selected, setSelected] = useState<string | null>(null);

  const nowMs = Date.parse(now);
  const [from, to] = useMemo(() => {
    const lastEnd = Math.max(nowMs, ...data.jobs.map((j) => Date.parse(j.end)));
    if (zoom === 'next3h') return [nowMs - 15 * MIN, nowMs + 180 * MIN];
    if (zoom === 'weekend') return [Date.parse(sessions[0].start) - 120 * MIN, Date.parse(sessions[sessions.length - 1].end) + 60 * MIN];
    const start = Math.min(nowMs, Date.parse(plannedAt)) - 15 * MIN;
    const end = Math.max(lastEnd, nextSession ? Date.parse(nextSession.start) : lastEnd) + 30 * MIN;
    return [start, end];
  }, [zoom, data.jobs, nowMs, plannedAt, nextSession, sessions]);

  const pct = (t: number) => ((t - from) / (to - from)) * 100;
  const visible = (s: number, e: number) => e > from && s < to;
  const clampPct = (t: number) => Math.min(100, Math.max(0, pct(t)));
  const time = (iso: string | number, zone = tz) =>
    new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', ...(zoom === 'weekend' ? { weekday: 'short' } : {}) }).format(new Date(iso));

  const groups = [
    ...cars.map((c) => ({ key: c.id, title: `Car ${c.number}`, mechanics: data.mechanics.filter((m) => m.carId === c.id) })),
    { key: 'shared', title: 'Shared', mechanics: data.mechanics.filter((m) => m.carId === null) },
  ];
  const carNumber = (carId: string) => cars.find((c) => c.id === carId)?.number;
  const ticks = makeTicks(from, to);
  const selectedJob = data.jobs.find((j) => j.id === selected) ?? null;

  const overlays = (
    <>
      {data.curfewWindows
        .filter((w) => visible(Date.parse(w.start), Date.parse(w.end)))
        .map((w) => (
          <div
            key={w.id + w.start}
            title={`${w.id} curfew ${time(w.start)}–${time(w.end)} (${w.article})${w.excepted ? ', exception in use' : ''}`}
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: `${clampPct(Date.parse(w.start))}%`,
              width: `${clampPct(Date.parse(w.end)) - clampPct(Date.parse(w.start))}%`,
              background: w.excepted
                ? 'transparent'
                : `repeating-linear-gradient(135deg, ${token('color.background.neutral.hovered')} 0 6px, transparent 6px 12px)`,
              borderInline: `1px dashed ${token('color.border')}`,
              pointerEvents: 'none',
            }}
          />
        ))}
      {nextSession && Date.parse(nextSession.start) >= from && Date.parse(nextSession.start) <= to && (
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${pct(Date.parse(nextSession.start))}%`, borderLeft: `2px dashed ${token('color.border.bold')}`, pointerEvents: 'none' }} />
      )}
      {nowMs >= from && nowMs <= to && (
        <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${pct(nowMs)}%`, borderLeft: `2px solid ${token('color.border.brand')}`, pointerEvents: 'none' }} />
      )}
    </>
  );

  return (
    <Stack space="space.150">
      <Inline space="space.200" alignBlock="center" spread="space-between" shouldWrap>
        <Heading size="small">Timeline</Heading>
        <Inline space="space.050">
          {(
            [
              ['next3h', 'Next 3 hours'],
              ['session', nextSession ? `To ${nextSession.id}` : 'Plan'],
              ['weekend', 'Weekend'],
            ] as [Zoom, string][]
          ).map(([z, label]) => (
            <Button key={z} appearance={zoom === z ? 'primary' : 'subtle'} spacing="compact" onClick={() => setZoom(z)}>
              {label}
            </Button>
          ))}
        </Inline>
      </Inline>
      <Inline space="space.200" shouldWrap>
        <Legend swatch={stateStyle('in_progress')} label="In progress" />
        <Legend swatch={stateStyle('planned')} label="Planned" />
        <Legend swatch={stateStyle('done')} label="Done" />
        <Legend swatch={{ ...stateStyle('planned'), boxShadow: `inset 0 0 0 2px ${token('color.border.discovery')}` }} label="Critical path" />
        <Legend swatch={{ background: `repeating-linear-gradient(135deg, ${token('color.background.neutral.hovered')} 0 4px, transparent 4px 8px)`, border: `1px dashed ${token('color.border')}` }} label="Curfew" />
        <Legend swatch={{ borderLeft: `2px solid ${token('color.border.brand')}` }} label="Now" />
        {nextSession && <Legend swatch={{ borderLeft: `2px dashed ${token('color.border.bold')}` }} label={`${nextSession.id} start`} />}
      </Inline>

      <div style={{ border: `1px solid ${token('color.border')}`, borderRadius: token('radius.large'), overflow: 'hidden', background: token('elevation.surface') }}>
        {/* Axis: sessions and time ticks */}
        <div style={{ display: 'flex', borderBottom: `1px solid ${token('color.border')}` }}>
          <div style={{ width: LABEL_W, flexShrink: 0 }} />
          <div style={{ position: 'relative', flex: 1, height: 44 }}>
            {sessions
              .filter((s) => visible(Date.parse(s.start), Date.parse(s.end)))
              .map((s) => (
                <div
                  key={s.id}
                  title={`${s.id} ${time(s.start)}–${time(s.end)}`}
                  style={{
                    position: 'absolute',
                    top: 4,
                    height: 16,
                    left: `${clampPct(Date.parse(s.start))}%`,
                    width: `${clampPct(Date.parse(s.end)) - clampPct(Date.parse(s.start))}%`,
                    background: token('color.background.accent.gray.subtlest'),
                    borderRadius: token('radius.small'),
                    font: token('font.body.small'),
                    color: token('color.text.subtle'),
                    paddingInline: 4,
                    overflow: 'hidden',
                    whiteSpace: 'nowrap',
                  }}
                >
                  {s.id}
                </div>
              ))}
            {ticks.map((t) => (
              <div key={t} style={{ position: 'absolute', top: 24, left: `${pct(t)}%`, transform: 'translateX(-50%)', font: token('font.body.small'), color: token('color.text.subtlest'), ...tabular }}>
                {time(t)}
              </div>
            ))}
          </div>
        </div>

        {groups.map((g) => (
          <div key={g.key}>
            <div style={{ display: 'flex', background: token('color.background.neutral.subtle'), borderBottom: `1px solid ${token('color.border')}` }}>
              <div style={{ width: LABEL_W, flexShrink: 0, padding: '4px 8px', font: token('font.heading.xxsmall') }}>{g.title}</div>
              <div style={{ flex: 1 }} />
            </div>
            {g.mechanics.map((m) => (
              <div key={m.id} style={{ display: 'flex', borderBottom: `1px solid ${token('color.border')}` }}>
                <div
                  title={m.skills.join(', ')}
                  style={{ width: LABEL_W, flexShrink: 0, padding: '0 8px', height: LANE_H, display: 'flex', alignItems: 'center', font: token('font.body.small'), color: token('color.text.subtle'), overflow: 'hidden', whiteSpace: 'nowrap' }}
                >
                  {m.name}
                </div>
                <div style={{ position: 'relative', flex: 1, height: LANE_H }}>
                  {ticks.map((t) => (
                    <div key={t} style={{ position: 'absolute', top: 0, bottom: 0, left: `${pct(t)}%`, borderLeft: `1px solid ${token('color.border')}`, opacity: 0.4 }} />
                  ))}
                  {overlays}
                  {data.jobs
                    .filter((j) => j.mechanicIds.includes(m.id) && visible(Date.parse(j.start), Date.parse(j.end)))
                    .map((j) => {
                      const s = Date.parse(j.start);
                      const e = Date.parse(j.end);
                      const state = e <= nowMs ? 'done' : s <= nowMs ? 'in_progress' : 'planned';
                      const left = clampPct(s);
                      const width = Math.max(0.6, clampPct(e) - left);
                      return (
                        <Tooltip
                          key={j.id}
                          content={
                            <span>
                              <strong>{j.name}</strong> · car {carNumber(j.carId)}
                              {j.issueKey ? ` · ${j.issueKey}` : ''}
                              <br />
                              {time(j.start)}–{time(j.end)} track ({time(j.start, homeTz)}–{time(j.end, homeTz)} home)
                              <br />
                              {j.explanation}
                              <br />
                              {j.duration}
                            </span>
                          }
                        >
                          <button
                            onClick={() => setSelected(j.id === selected ? null : j.id)}
                            aria-label={`${j.name}, ${time(j.start)} to ${time(j.end)}`}
                            style={{
                              position: 'absolute',
                              top: 4,
                              height: LANE_H - 8,
                              left: `${left}%`,
                              width: `${width}%`,
                              ...stateStyle(state),
                              boxShadow: j.critical ? `inset 0 0 0 2px ${token('color.border.discovery')}` : undefined,
                              outline: selected === j.id ? `2px solid ${token('color.border.focused')}` : undefined,
                              outlineOffset: 1,
                              borderRadius: token('radius.small'),
                              border: 'none',
                              padding: '0 4px',
                              font: token('font.body.small'),
                              textAlign: 'left',
                              overflow: 'hidden',
                              whiteSpace: 'nowrap',
                              textOverflow: 'ellipsis',
                              cursor: 'pointer',
                            }}
                          >
                            {j.name}
                          </button>
                        </Tooltip>
                      );
                    })}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>

      {selectedJob && (
        <Box xcss={detailStyle}>
          <Stack space="space.050">
            <Text weight="bold">
              {selectedJob.name} · car {carNumber(selectedJob.carId)}
              {selectedJob.issueKey ? ` · ${selectedJob.issueKey}` : ''}
              {selectedJob.critical ? ' · on the critical path' : ''}
            </Text>
            <Text>
              <span style={tabular}>
                {time(selectedJob.start)}–{time(selectedJob.end)}
              </span>{' '}
              · {selectedJob.mechanicIds.map((id) => data.mechanics.find((m) => m.id === id)?.name ?? id).join(', ')}
              {selectedJob.spare ? ` · spare ${selectedJob.spare}` : ''}
            </Text>
            <Text color="color.text.subtle">{selectedJob.explanation}</Text>
            <Text size="small" color="color.text.subtle">
              Duration: {selectedJob.duration}
            </Text>
          </Stack>
        </Box>
      )}

      {data.unscheduled.length > 0 && (
        <Stack space="space.050">
          <Text weight="bold">Can't be scheduled</Text>
          {data.unscheduled.map((u) => (
            <Text key={u.id}>
              Car {carNumber(u.carId)}: {u.name}. {u.reason}
            </Text>
          ))}
        </Stack>
      )}
    </Stack>
  );
}

const detailStyle = xcss({
  padding: 'space.150',
  borderRadius: 'radius.medium',
  backgroundColor: 'color.background.neutral.subtle',
});

/** Job colours. Green, amber and red stay reserved for headroom. */
function stateStyle(state: 'done' | 'in_progress' | 'planned'): React.CSSProperties {
  switch (state) {
    case 'done':
      return { background: token('color.background.neutral'), color: token('color.text.subtlest') };
    case 'in_progress':
      return { background: token('color.background.information.bold'), color: token('color.text.inverse') };
    case 'planned':
      return { background: token('color.background.accent.blue.subtler'), color: token('color.text') };
  }
}

function Legend({ swatch, label }: { swatch: React.CSSProperties; label: string }) {
  return (
    <Inline space="space.075" alignBlock="center">
      <span style={{ display: 'inline-block', width: 18, height: 12, borderRadius: 2, ...swatch }} />
      <Text size="small" color="color.text.subtle">
        {label}
      </Text>
    </Inline>
  );
}

/** Tick marks on round times: 30 min up to 4 h, hourly up to 16 h, every 6 h beyond. */
function makeTicks(from: number, to: number): number[] {
  const span = (to - from) / MIN;
  const step = (span <= 240 ? 30 : span <= 960 ? 60 : 360) * MIN;
  const out: number[] = [];
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) out.push(t);
  return out;
}
