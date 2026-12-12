import Resolver from '@forge/resolver';
import { summarizeRules } from './rules/rules';

const resolver = new Resolver();

resolver.define('getStatus', async () => ({
  app: 'Ferma',
  rules: summarizeRules(),
  serverTime: new Date().toISOString(),
}));

resolver.define('getFaultContext', async ({ context }) => {
  const issue = (context.extension as { issue?: { key?: string; type?: string } } | undefined)?.issue;
  return {
    issueKey: issue?.key ?? null,
    issueType: issue?.type ?? null,
    rules: summarizeRules(),
  };
});

export const handler = resolver.getDefinitions();
