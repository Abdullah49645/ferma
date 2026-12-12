import { view } from '@forge/bridge';
import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';
import '@atlaskit/css-reset';

/**
 * Follows the user's Jira light/dark theme and loads the spacing, shape and typography token themes.
 * view.theme.enable() only provides colour; without the others, xcss spacing and radii resolve to nothing.
 */
export async function enableJiraTheme(): Promise<void> {
  await view.theme.enable();
  const mode = document.documentElement.getAttribute('data-color-mode');
  await setGlobalTheme({
    colorMode: mode === 'dark' ? 'dark' : mode === 'light' ? 'light' : 'auto',
    light: 'light',
    dark: 'dark',
    spacing: 'spacing',
    shape: 'shape',
    typography: 'typography',
  });
}
