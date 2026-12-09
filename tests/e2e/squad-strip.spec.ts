import { expect, test, openIncident } from './fixtures';

// Карточки «Оперативные группы»: лица бойцов, полоса усталости и состояние здоровья из состояния игры.

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('start-shift').click();
  await expect(page.getByTestId('briefing')).toHaveCount(0);
  await page.getByTestId('toggle-pause').click();
});

test('squad cards show member faces with fatigue bars and stay tappable', async ({ page }, info) => {
  const strip = page.getByTestId('squads');
  const cards = strip.locator('[data-testid^="squad-members-"]');
  await expect(cards).toHaveCount(6);
  const members = strip.locator('[data-testid^="squad-member-"]');
  expect(await members.count()).toBeGreaterThanOrEqual(6);
  const first = members.first();
  await expect(first.locator('.portrait img')).toBeVisible();
  await expect(first.locator('.sq-fatigue i')).toHaveAttribute('style', /width: \d+%/);
  await expect(first).toHaveAttribute('title', /—.*усталость \d+%/);
  // Описание состава доступно экранному диктору внутри кнопки отряда.
  await expect(page.getByTestId('squad-axon')).toContainText('Состав:');
  // Лица не выходят за карточку.
  const card = (await page.getByTestId('squad-axon').boundingBox())!;
  const face = (await page.getByTestId('squad-members-axon').locator('.sq-member').first().boundingBox())!;
  expect(face.y + face.height).toBeLessThanOrEqual(card.y + card.height);
  expect(card.height).toBeGreaterThanOrEqual(44);
  // На узкой высокой карточке портреты идут под названием, на широкой — справа.
  const name = (await page.getByTestId('squad-axon').locator('b').boundingBox())!;
  expect(face.x >= name.x + name.width - 1 || face.y >= name.y + name.height - 1).toBe(true);
  expect(face.width).toBeGreaterThanOrEqual(29);
  const commander = page.getByTestId('squad-members-axon').locator('.sq-commander');
  await expect(commander).toHaveCount(1);
  await expect(commander).toHaveAttribute('title', /командир/);
  await expect(commander.locator('.portrait')).toHaveCSS('border-top-width', '2px');
  expect(face.x + face.width).toBeLessThanOrEqual(card.x + card.width);
  await expect(strip.locator('.sq-member.empty')).toHaveCount(0);
  // Касание по карточке (в т. ч. по лицу бойца) по-прежнему выбирает отряд.
  if (info.project.use.hasTouch) await page.getByTestId('squad-members-axon').locator('.sq-member').first().tap();
  else await page.getByTestId('squad-members-axon').locator('.sq-member').first().click();
  await expect(page.getByTestId('squad-axon')).toHaveAttribute('aria-pressed', 'true');
  await strip.screenshot({ path: `test-results/screens/squad-strip-${info.project.name}.png` });
});

test('dispatch window: ready squads show banner and member faces like the main screen', async ({ page }, info) => {
  await openIncident(page, 'missing');
  await page.getByTestId('open-dispatch').click();
  const pick = page.getByTestId('pick-axon');
  await expect(pick.locator('.monogram.banner-axon')).toBeVisible();
  const faces = page.getByTestId('pick-members-axon').locator('[data-testid^="pick-member-"]');
  expect(await faces.count()).toBeGreaterThanOrEqual(1);
  await expect(faces.first().locator('.sq-fatigue i')).toHaveAttribute('style', /width: \d+%/);
  await expect(pick.locator('.sq-commander .sq-command-badge')).toBeVisible();
  const box = (await pick.boundingBox())!;
  const face = (await faces.last().boundingBox())!;
  expect(face.x + face.width).toBeLessThanOrEqual(box.x + box.width);
  expect(box.height).toBeGreaterThanOrEqual(44);
  await pick.click();
  await expect(pick).toHaveAttribute('aria-pressed', 'true');
  await page.screenshot({ path: `test-results/screens/dispatch-squads-${info.project.name}.png` });
});
