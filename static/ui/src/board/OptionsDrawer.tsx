import { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import Button from '@atlaskit/button/new';
import Drawer, { DrawerCloseButton, DrawerContent, DrawerSidebar } from '@atlaskit/drawer';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import { HeadroomChip } from '../shared/Headroom';

export interface RepairOption {
  id: string;
  kind: 'current' | 'borrow_spare' | 'curfew_exception' | 'spare_chassis' | 'skip_session';
  title: string;
  available: boolean;
  unavailableReason?: string;
  target: { id: string; start: string; label: string } | null;
  readyAt: string | null;
  headroomMin: number | null;
  makesNextSession: boolean;
  costs: { kind: string; text: string; article?: string }[];
  sideEffects: { text: string; article?: string }[];
  recommended: boolean;
  applied: boolean;
}

interface OptionsReply {
  carId: string;
  carNumber: number;
  trackTimeZone: string;
  options: RepairOption[];
}

export interface ApplyResult {
  applied: string;
  commented: string[];
  failed: string[];
}

const tabular = { fontVariantNumeric: 'tabular-nums' } as const;
const time = (iso: string, tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

const cardStyle = xcss({
  width: '280px',
  padding: 'space.200',
  borderColor: 'color.border',
  borderStyle: 'solid',
  borderWidth: 'border.width',
  borderRadius: 'radius.large',
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
});
const recommendedStyle = xcss({ borderColor: 'color.border.selected', borderWidth: 'border.width.selected' });
const mutedStyle = xcss({ backgroundColor: 'color.background.disabled', boxShadow: 'elevation.shadow.overflow' });

export function OptionsDrawer({ carId, onClose, onApplied }: { carId: string | null; onClose: () => void; onApplied: (r: ApplyResult) => void }) {
  const [data, setData] = useState<OptionsReply | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);

  const load = () => {
    if (!carId) return;
    setError(null);
    setData(null);
    invoke('getOptions', { carId })
      .then((r) => setData(r as OptionsReply))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  };
  useEffect(load, [carId]);

  async function apply(o: RepairOption) {
    setApplying(o.id);
    setError(null);
    try {
      const r = (await invoke('applyOption', { carId, optionId: o.id })) as ApplyResult;
      onApplied(r);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setApplying(null);
    }
  }

  const somethingApplied = data?.options.some((o) => o.applied && o.kind !== 'current');

  return (
    <Drawer isOpen={carId !== null} onClose={onClose} width="extended" label={data ? `Options for car ${data.carNumber}` : 'Repair options'}>
      <DrawerSidebar>
        <DrawerCloseButton />
      </DrawerSidebar>
      <DrawerContent>
        <Box paddingBlock="space.300" paddingInlineEnd="space.300">
          <Stack space="space.300">
            <Stack space="space.050">
              <Heading size="large">{data ? `Options for car ${data.carNumber}` : 'Repair options'}</Heading>
              <Text color="color.text.subtle">
                Each option is planned by the same deterministic scheduler. Costs and side effects cite the FIA article they come from.
              </Text>
            </Stack>
            {error && (
              <SectionMessage appearance="error" title="Something went wrong" actions={[<SectionMessageAction key="retry" onClick={load}>Retry</SectionMessageAction>]}>
                <Text>{error}</Text>
              </SectionMessage>
            )}
            {!data && !error && <Spinner label="Working out options" />}
            {data && (
              <Inline space="space.200" shouldWrap alignBlock="stretch">
                {data.options.map((o) => (
                  <OptionCard
                    key={o.id}
                    o={o}
                    tz={data.trackTimeZone}
                    title={o.kind === 'current' && somethingApplied ? 'Go back to the original plan' : o.title}
                    applying={applying}
                    onApply={() => apply(o)}
                  />
                ))}
              </Inline>
            )}
          </Stack>
        </Box>
      </DrawerContent>
    </Drawer>
  );
}

function OptionCard({ o, tz, title, applying, onApply }: { o: RepairOption; tz: string; title: string; applying: string | null; onApply: () => void }) {
  const styles = [cardStyle, ...(o.recommended ? [recommendedStyle] : []), ...(!o.available ? [mutedStyle] : [])];
  return (
    <Box xcss={styles}>
      <Stack space="space.150">
        <Inline space="space.100" shouldWrap>
          {o.recommended && <Lozenge appearance="inprogress" isBold>Recommended</Lozenge>}
          {o.applied && <Lozenge appearance="new">In force</Lozenge>}
          {!o.available && <Lozenge>Not available</Lozenge>}
        </Inline>
        <Heading size="small">{title}</Heading>
        {o.available && o.headroomMin !== null && o.target && (
          <Stack space="space.050">
            <Inline space="space.100" alignBlock="center">
              <HeadroomChip minutes={o.headroomMin} />
              <Text size="small" color="color.text.subtle">
                to {o.target.label}
              </Text>
            </Inline>
            {o.readyAt && (
              <Text size="small">
                Ready <span style={tabular}>{time(o.readyAt, tz)}</span> · {o.target.id} <span style={tabular}>{time(o.target.start, tz)}</span>
              </Text>
            )}
          </Stack>
        )}
        {!o.available && <Text color="color.text.subtle">{o.unavailableReason}</Text>}
        {o.available && (
          <Stack space="space.075">
            <Text size="small" weight="bold">
              Cost
            </Text>
            {o.costs.length === 0 ? (
              <Text size="small">No penalty</Text>
            ) : (
              o.costs.map((c, i) => (
                <Text key={i} size="small">
                  {c.text}
                  {c.article && <Text size="small" color="color.text.subtlest">{` · ${c.article}`}</Text>}
                </Text>
              ))
            )}
            {o.sideEffects.length > 0 && (
              <>
                <Text size="small" weight="bold">
                  Side effects
                </Text>
                {o.sideEffects.map((s, i) => (
                  <Text key={i} size="small">
                    {s.text}
                    {s.article && <Text size="small" color="color.text.subtlest">{` · ${s.article}`}</Text>}
                  </Text>
                ))}
              </>
            )}
          </Stack>
        )}
        {o.available && (
          <Box>
            <Button
              appearance={o.recommended && !o.applied ? 'primary' : 'default'}
              isDisabled={o.applied || applying !== null}
              isLoading={applying === o.id}
              onClick={onApply}
            >
              {o.applied ? 'In force' : 'Apply plan'}
            </Button>
          </Box>
        )}
      </Stack>
    </Box>
  );
}
