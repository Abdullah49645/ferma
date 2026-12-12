import { view } from '@forge/bridge';
import '@atlaskit/css-reset';

/** Follows the user's Jira light/dark theme so @atlaskit/tokens resolve correctly. */
export async function enableJiraTheme(): Promise<void> {
  await view.theme.enable();
}
