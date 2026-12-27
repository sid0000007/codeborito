import { test as base, type Page } from '@playwright/test';
import { WEB_ORIGIN, readFixture } from './env';
import type { Fixture } from './seed';

/**
 * The e2e API runs without a GitHub App (it would need real GitHub), so GET /github/workspace —
 * the only endpoint that talks to GitHub — is answered in the browser. Everything else, including
 * the repository list on the same page, comes from the real API and database.
 */
export async function stubGitHubWorkspace(page: Page, fixture: Fixture | null) {
  await page.route('**/api/v1/github/workspace', (route) =>
    fixture
      ? route.fulfill({
          json: {
            data: {
              login: fixture.login,
              projectId: fixture.projectId,
              installUrl: 'https://github.com/apps/codeborito-e2e/installations/new',
              installations: [],
              groups: [],
            },
          },
        })
      : // What the API answers without a session cookie, before it ever calls GitHub.
        route.fulfill({
          status: 401,
          json: { error: { code: 'UNAUTHORIZED', message: 'Sign in with GitHub to continue.' } },
        }),
  );
}

export const test = base.extend<{ fixture: Fixture; signedIn: Page }>({
  // eslint-disable-next-line no-empty-pattern
  fixture: async ({}, use) => use(readFixture()),
  signedIn: async ({ page, context, fixture }, use) => {
    await context.addCookies([
      {
        name: 'elp_session',
        value: fixture.sessionToken,
        url: `${WEB_ORIGIN}/api/v1`,
        httpOnly: true,
        sameSite: 'Lax',
      },
    ]);
    await stubGitHubWorkspace(page, fixture);
    await use(page);
  },
});

export { expect } from '@playwright/test';
