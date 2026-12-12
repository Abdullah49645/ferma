import { useState } from 'react';
import { router } from '@forge/bridge';
import Button from '@atlaskit/button/new';
import Heading from '@atlaskit/heading';
import Lozenge from '@atlaskit/lozenge';
import SectionMessage, { SectionMessageAction } from '@atlaskit/section-message';
import Spinner from '@atlaskit/spinner';
import { Box, Inline, Stack, Text, xcss } from '@atlaskit/primitives';
import { useInvoke } from '../shared/useStatus';

type Usage = 'enforced' | 'options' | 'reference';

interface RulesView {
  version: string;
  source: { title: string; issue: number; issueDate: string; url: string; sha256: string; pages: number; previousIssueNote: string };
  sections: {
    id: string;
    title: string;
    summary: string;
    items: { id: string; title: string; plain: string; article: string; page: number | null; usage: Usage; how: string; formats?: string[]; details?: string[] }[];
  }[];
  ambiguities: { id: string; article: string; issue: string; interpretationUsed: string; status: string; resolution: string | null; evidence: { id: string; event: string; url: string }[] }[];
}

const USAGE: Record<Usage, { label: string; appearance: 'inprogress' | 'new' | 'default' }> = {
  enforced: { label: 'Scheduler enforces', appearance: 'inprogress' },
  options: { label: 'Used in options', appearance: 'new' },
  reference: { label: 'Reference only', appearance: 'default' },
};

const ruleStyle = xcss({
  paddingBlock: 'space.150',
  borderBlockEndColor: 'color.border',
  borderBlockEndStyle: 'solid',
  borderBlockEndWidth: 'border.width',
});

const sourceStyle = xcss({ padding: 'space.200', borderRadius: 'radius.large', backgroundColor: 'color.background.neutral.subtle' });

/** Every rule the scheduler obeys, in plain words, with its FIA article and a link to the regulation PDF. */
export function RulesPage() {
  const view = useInvoke<RulesView>('getRulesView');
  const [filter, setFilter] = useState<Usage | 'all'>('all');

  if (view.state === 'loading') return <Spinner label="Loading the rules" />;
  if (view.state === 'error')
    return (
      <SectionMessage appearance="error" title="Couldn't load the rules" actions={[<SectionMessageAction key="retry" onClick={view.retry}>Retry</SectionMessageAction>]}>
        <Text>{view.message}</Text>
      </SectionMessage>
    );
  const r = view.data;
  const openPdf = (page?: number | null) => router.open(page ? `${r.source.url}#page=${page}` : r.source.url);

  return (
    <Stack space="space.400">
      <Box xcss={sourceStyle}>
        <Stack space="space.100">
          <Inline space="space.150" alignBlock="center" shouldWrap>
            <Heading size="medium">FIA rules Ferma plans with</Heading>
            <Lozenge>Rules file v{r.version}</Lozenge>
          </Inline>
          <Text>
            {r.source.title}, Issue {r.source.issue} ({r.source.issueDate}), {r.source.pages} pages. Rules are paraphrased from the text; every one cites its article and page.
          </Text>
          <Text size="small" color="color.text.subtle">
            SHA-256 of the PDF: <span style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{r.source.sha256}</span>
          </Text>
          <Text size="small" color="color.text.subtle">
            {r.source.previousIssueNote}
          </Text>
          <Box>
            <Button onClick={() => openPdf()}>Open the regulation PDF</Button>
          </Box>
        </Stack>
      </Box>

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Text weight="medium">Show</Text>
        {(['all', 'enforced', 'options', 'reference'] as const).map((u) => (
          <Button key={u} spacing="compact" appearance={filter === u ? 'primary' : 'subtle'} onClick={() => setFilter(u)}>
            {u === 'all' ? 'All rules' : USAGE[u].label}
          </Button>
        ))}
      </Inline>

      {r.sections.map((s) => {
        const items = s.items.filter((i) => filter === 'all' || i.usage === filter);
        if (!items.length) return null;
        return (
          <Stack key={s.id} space="space.100">
            <Heading size="small">{s.title}</Heading>
            <Text color="color.text.subtle">{s.summary}</Text>
            <Stack>
              {items.map((i) => (
                <Box key={i.id} xcss={ruleStyle}>
                  <Stack space="space.075">
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Text weight="bold">{i.title}</Text>
                      <Lozenge appearance={USAGE[i.usage].appearance}>{USAGE[i.usage].label}</Lozenge>
                      {i.formats?.map((f) => (
                        <Lozenge key={f}>{f}</Lozenge>
                      ))}
                    </Inline>
                    <Text>{i.plain}</Text>
                    {i.details?.map((d) => (
                      <Text key={d} size="small" color="color.text.subtle">
                        {d}
                      </Text>
                    ))}
                    <Text size="small" color="color.text.subtle">
                      Ferma: {i.how}
                    </Text>
                    <Inline space="space.100" alignBlock="center">
                      <Text size="small" weight="medium">
                        {i.article}
                        {i.page ? `, page ${i.page}` : ''}
                      </Text>
                      <Button appearance="subtle" spacing="compact" onClick={() => openPdf(i.page)}>
                        View in PDF
                      </Button>
                    </Inline>
                  </Stack>
                </Box>
              ))}
            </Stack>
          </Stack>
        );
      })}

      {filter === 'all' && (
        <Stack space="space.100">
          <Heading size="small">Where the text was unclear</Heading>
          <Text color="color.text.subtle">
            Each point records the interpretation Ferma uses and how it was settled, with FIA Technical Delegate reports where they exist.
          </Text>
          {r.ambiguities.map((a) => (
            <Box key={a.id} xcss={ruleStyle}>
              <Stack space="space.075">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Text weight="bold">{a.article}</Text>
                  <Lozenge appearance={a.status === 'open' ? 'new' : 'default'}>{a.status}</Lozenge>
                </Inline>
                <Text>{a.issue}</Text>
                <Text size="small">
                  <Text size="small" weight="medium">
                    Ferma uses:
                  </Text>{' '}
                  {a.interpretationUsed}
                </Text>
                {a.resolution && (
                  <Text size="small" color="color.text.subtle">
                    {a.resolution}
                  </Text>
                )}
                {a.evidence.length > 0 && (
                  <Inline space="space.050" shouldWrap>
                    {a.evidence.map((e) => (
                      <Button key={e.id} appearance="subtle" spacing="compact" onClick={() => router.open(e.url)}>
                        {e.event}
                      </Button>
                    ))}
                  </Inline>
                )}
              </Stack>
            </Box>
          ))}
        </Stack>
      )}
    </Stack>
  );
}
