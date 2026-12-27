import { expect, stubGitHubWorkspace, test } from '../support/test';

test('without a session the app asks to sign in and shows no learner data', async ({
  page,
  fixture,
}) => {
  await stubGitHubWorkspace(page, null);
  await page.goto('/repositories');
  await expect(page.getByText('Sign in with GitHub to continue.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with GitHub' })).toHaveAttribute(
    'href',
    '/api/v1/auth/github/login',
  );
  await expect(page.getByRole('heading', { name: 'Connected repositories' })).toHaveCount(0);

  // These pages call the real API, which refuses the request without a session.
  // (Next's route announcer is an empty role="alert" too, hence the text filter.)
  await page.goto(`/repositories/${fixture.repository.id}`);
  const analysisError = page.getByRole('alert').filter({ hasText: 'Analysis unavailable' });
  await expect(analysisError).toContainText('Sign in with GitHub to continue.');
  await expect(page.getByText(fixture.repository.fullName)).toHaveCount(0);

  await page.goto(`/lessons/${fixture.lesson.id}`);
  const lessonError = page.getByRole('alert').filter({ hasText: 'Lesson unavailable' });
  await expect(lessonError).toContainText('Sign in with GitHub to continue.');
  await expect(page.getByText(fixture.lecture.sectionHeading)).toHaveCount(0);
});
