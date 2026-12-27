import { expect, test } from '../support/test';

test('a learner goes from their repository to a completed lesson', async ({
  signedIn: page,
  fixture,
}) => {
  const { repository, lesson, lecture } = fixture;

  await test.step('the repository list shows the monitored repository', async () => {
    await page.goto('/repositories');
    await expect(page.getByText(`Signed in as ${fixture.login}`)).toBeVisible();
    const repoLink = page.getByRole('link', { name: repository.fullName });
    await expect(repoLink).toBeVisible();
    await expect(page.getByText('Snapshot e2e0aaa')).toBeVisible();
    await repoLink.click();
  });

  await test.step('the repository page shows the detected phase and the lessons', async () => {
    await expect(page).toHaveURL(`/repositories/${repository.id}`);
    await expect(page.getByRole('heading', { level: 1, name: repository.fullName })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: `Current phase: ${fixture.phaseName}` }),
    ).toBeVisible();
    await expect(page.getByText('Sessions were added recently.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Lessons', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: fixture.otherLesson.title })).toBeVisible();
    const lessonLink = page.getByRole('link', { name: lesson.title, exact: true });
    const item = page.getByRole('listitem').filter({ has: lessonLink });
    // The lesson with a lecture is marked ready; nothing is completed yet.
    await expect(item.getByText('Ready', { exact: true })).toBeVisible();
    await expect(item.getByText('Completed', { exact: true })).toHaveCount(0);
    await lessonLink.click();
  });

  await test.step('the lecture shows its sections, code, diagram and simulation', async () => {
    await expect(page).toHaveURL(`/lessons/${lesson.id}`);
    await expect(page.getByRole('heading', { level: 1, name: lesson.title })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await expect(page.getByRole('heading', { name: lecture.sectionHeading })).toBeVisible();

    const code = page.getByRole('figure').filter({ hasText: lecture.codeLine });
    await expect(code.getByText(`${lecture.codePath}:4–6`)).toBeVisible();
    await expect(code.getByText(lecture.codeLine)).toBeVisible();

    const diagram = page.getByRole('img', { name: lecture.diagramTitle });
    // Mermaid's own SVG (not the loading spinner, which is an SVG too).
    const chart = diagram.locator('svg[aria-roledescription="flowchart"]');
    await expect(chart).toBeVisible();
    await expect(chart).toContainText('Session row');
    await expect(diagram.getByRole('status', { name: 'Rendering diagram' })).toHaveCount(0);

    const simulation = page.getByRole('group', { name: 'Playback' }).locator('..');
    await expect(page.getByRole('heading', { name: 'Reading through a cache' })).toBeVisible();
    await expect(simulation.getByText(/^Ready · \d+ steps$/)).toBeVisible();
    await expect(simulation.getByText('Press Play or Next to start the run.')).toBeVisible();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(simulation.getByText(/^Step 1 of \d+$/)).toBeVisible();
    await expect(simulation.getByText('Request 1 of 3 arrives.')).toBeVisible();
    // The first step is the browser's request to the API handler.
    await expect(simulation.getByText(': GET /users/42')).toBeVisible();
    await expect(simulation.getByRole('listitem').filter({ hasText: 'Browser' })).toHaveAttribute(
      'aria-current',
      'step',
    );
  });

  await test.step('answering the quiz and completing the lesson is saved', async () => {
    const quiz = page.getByRole('group', { name: `1. ${lecture.quiz.question}` });
    await quiz.getByRole('radio', { name: lecture.quiz.correct }).check();
    await page.getByRole('button', { name: 'Check answers' }).click();
    await expect(page.getByText('You got 1 of 1 right.')).toBeVisible();
    await expect(quiz.getByText(/^Correct\./)).toBeVisible();
    await expect(page.getByText('Quiz score 1/1 will be saved.')).toBeVisible();

    await page.getByRole('button', { name: 'Mark as complete' }).click();
    await expect(page.getByText(/^Completed · quiz 1\/1/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark as complete' })).toHaveCount(0);

    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: lesson.title })).toBeVisible();
    await expect(page.getByText(/^Completed · quiz 1\/1/)).toBeVisible();
    // The page header carries a Completed badge too.
    const header = page.locator('header').filter({ has: page.getByRole('heading', { level: 1 }) });
    await expect(header.getByText('Completed', { exact: true })).toBeVisible();
  });

  await test.step('the repository page shows the lesson as completed', async () => {
    await page.getByRole('link', { name: `← ${repository.fullName}` }).click();
    const item = page.getByRole('listitem').filter({
      has: page.getByRole('link', { name: lesson.title, exact: true }),
    });
    await expect(item.getByText('Completed', { exact: true })).toBeVisible();
    await expect(item.getByText('Ready', { exact: true })).toBeVisible();
  });
});
