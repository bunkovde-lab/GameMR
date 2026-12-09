import { readFileSync } from 'node:fs';
import { expect, testWithMenu as test, openIncident } from './fixtures';

test('sandbox entry, locked district, manual/auto pause and responsive map', async ({ page }, info) => {
  const errors: string[] = [];
  const missing: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('response', (r) => { if (r.status() >= 400) missing.push(`${r.status()} ${r.url()}`); });
  await page.goto('/');
  await page.getByTestId('menu-sandbox').click();
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('sandbox-dock')).toContainText('№418');
  await expect(page.getByTestId('end-shift')).toHaveCount(0);
  await expect(page.locator('[data-locked="true"]')).not.toHaveCount(0);
  await page.screenshot({ path: `test-results/screens/sandbox-map-${info.project.name}.png` });

  await page.getByTestId('nav-investigations').click();
  await expect(page.getByTestId('toggle-pause')).toHaveAttribute('aria-label', 'Продолжить');
  const stopped = await page.getByTestId('clock').textContent();
  await page.waitForTimeout(500);
  expect(await page.getByTestId('clock').textContent()).toBe(stopped);
  await page.getByRole('button', { name: 'Вернуться к карте' }).click();
  await expect(page.getByTestId('toggle-pause')).toHaveAttribute('aria-label', 'Пауза');

  await page.getByTestId('toggle-pause').click();
  await page.getByTestId('nav-investigations').click();
  await page.getByRole('button', { name: 'Вернуться к карте' }).click();
  await expect(page.getByTestId('toggle-pause')).toHaveAttribute('aria-label', 'Продолжить');
  await page.getByTestId('toggle-pause').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(errors).toEqual([]);
  expect(missing).toEqual([]);
});

test('real case operation opens the investigation and sandbox save survives reload', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc-1366', 'Полный оперативный цикл на одном эталонном viewport');
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByTestId('menu-sandbox').click();
  await openIncident(page, 'sandbox-1');
  await expect(page.getByTestId('sandbox-event-brief')).toContainText('Цель выезда');
  await page.getByTestId('open-dispatch').click();
  await expect(page.getByTestId('dispatch-sandbox-goal')).toContainText('Тактику ниже выбираете отдельно');
  await page.getByTestId('pick-axon').click();
  await page.getByTestId('tactic-recon').click(); // сохранение улик без судебного ордера на арест
  await page.screenshot({ path: 'test-results/screens/sandbox-dispatch-pc-1366.png' });
  await page.getByTestId('confirm-dispatch').click();
  await page.getByRole('button', { name: '×4' }).click();

  for (let i = 0; i < 8 && !(await page.getByTestId('operation-report').count()); i++) {
    const decision = page.getByTestId('decision-dialog');
    if (await decision.count()) await decision.locator('[data-testid^="option-"]').first().click();
    else await page.waitForTimeout(500);
  }
  const report = page.getByTestId('operation-report');
  await expect(report).toBeVisible({ timeout: 20_000 });
  await expect(report).toContainText('Пропажа регистратора');
  await report.getByTestId('report-open-case').click();
  if (await page.getByTestId('case-help-close').count()) await page.getByTestId('case-help-close').click();
  await expect(page.getByTestId('case-c1')).toBeVisible();
  await expect(page.getByTestId('sandbox-case-summary')).toContainText('Что произошло');
  await page.screenshot({ path: 'test-results/screens/sandbox-case-pc-1366.png' });

  await page.getByTestId('open-settings').click();
  await page.getByTestId('slot-sandbox-slot1').getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByTestId('slot-sandbox-slot1')).toContainText('Минута');
  await page.getByTestId('to-main-menu').click();
  await page.reload();
  await expect(page.getByTestId('menu-sandbox')).toContainText('Сохранённый сценарий');
  await page.getByTestId('menu-sandbox').click();
  await page.getByTestId('nav-investigations').click();
  if (await page.getByTestId('case-help-close').count()) await page.getByTestId('case-help-close').click();
  await expect(page.getByTestId('case-c1')).toBeVisible();
  expect(errors).toEqual([]);
});


test('ordinary duty call follows a real case operation and supports patrol delegation', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc-1366', 'Полный цикл на эталонном viewport; мобильный срез проверяется изменением размера ниже');
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  await page.getByTestId('menu-sandbox').click();
  await openIncident(page, 'sandbox-1');
  await page.getByTestId('open-dispatch').click();
  await page.getByTestId('pick-axon').click();
  await page.getByTestId('tactic-recon').click();
  await page.getByTestId('confirm-dispatch').click();
  await page.getByRole('button', { name: '×4' }).click();
  for (let i = 0; i < 10 && !(await page.getByTestId('operation-report').count()); i++) {
    const decision = page.getByTestId('decision-dialog');
    if (await decision.count()) await decision.locator('[data-testid^="option-"]').first().click();
    else await page.waitForTimeout(500);
  }
  await expect(page.getByTestId('operation-report')).toBeVisible({ timeout: 20_000 });
  await page.getByTestId('ack-report').click();
  if (await page.getByTestId('toggle-pause').getAttribute('aria-label') === 'Продолжить') await page.getByTestId('toggle-pause').click();

  await expect(page.getByTestId('duty-badge-duty-2')).toBeVisible({ timeout: 40_000 });
  await openIncident(page, 'duty-2');
  await expect(page.getByTestId('toast')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByTestId('duty-brief')).toContainText('К расследованию не относится');
  await expect(page.getByTestId('duty-brief')).toContainText('Передать наряду');
  await expect(page.getByTestId('card-case-link')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/screens/sandbox-duty-card-pc-1366.png' });

  await page.getByTestId('open-dispatch').click();
  await expect(page.getByTestId('dispatch-duty-brief')).toContainText('Чем опасно');
  await page.getByTestId('pick-axon').click();
  await expect(page.getByTestId('tactic-arrest')).toContainText('Осмотр и опрос свидетелей');
  await expect(page.getByTestId('tactic-suppression')).toContainText('Избыточно');
  await expect(page.getByTestId('legal-box')).toHaveCount(0);
  await page.getByTestId('tactic-arrest').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/screens/sandbox-duty-dispatch-pc-1366.png' });

  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByTestId('tactic-arrest').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('dispatch-dialog')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/screens/sandbox-duty-dispatch-phone-844.png' });
  await page.getByTestId('dispatch-dialog').getByRole('button', { name: 'Закрыть', exact: true }).click();
  await expect(page.getByTestId('duty-brief')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: 'test-results/screens/sandbox-duty-card-phone-844.png' });
  await page.getByTestId('delegate-duty').click();
  await expect(page.getByTestId('card-state')).not.toHaveText('Новый');
  expect(errors).toEqual([]);
});

test('sandbox patrol and headquarters run while the first case is deferred', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc-1366' && info.project.name !== 'phone-844', 'ПК и телефон');
  await page.goto('/');
  await page.getByTestId('menu-sandbox').click();
  await page.getByTestId('district-admin').dispatchEvent('click');
  await page.getByTestId('district-patrol').click();
  await expect(page.getByTestId('district-patrol')).toContainText('Снять местный патруль');
  await page.getByTestId('right-panel').getByRole('button', { name: /Закрыть/ }).click();
  await page.getByTestId('sandbox-wait').click();
  await page.getByTestId('sandbox-wait').click();
  await expect(page.getByTestId('clock')).toContainText('Дежурство 2');
  await expect(page.getByTestId('sandbox-dock')).toContainText('№418');
  await page.getByTestId('nav-directorate').click();
  await expect(page.getByTestId('sandbox-funding')).toBeVisible();
  await page.getByTestId('dir-tab-finance').click();
  await expect(page.getByTestId('fin-chart')).toBeVisible();
});


test('sandbox briefing dispatches a routine call and displays new artwork', async ({ page }, info) => {
  test.skip(!['pc-1366', 'phone-844'].includes(info.project.name), 'Иллюстрации проверяются на настольном и мобильном экране');
  const missing: string[] = [];
  page.on('response', (response) => {
    if (response.status() >= 400 && response.url().includes('.webp')) missing.push(response.url());
  });
  await page.goto('/');
  await page.getByTestId('menu-sandbox').click();
  await page.getByTestId('open-settings').click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'sandbox_operations.json',
    mimeType: 'application/json',
    buffer: readFileSync('test-results/fixtures/sandbox_operations.json'),
  });
  await expect(page.getByTestId('settings')).toHaveCount(0);
  await page.getByTestId('sandbox-dock-toggle').click();
  const call = page.getByTestId('sandbox-briefing').getByRole('button', { name: 'Два решения по одному делу', exact: true });
  await call.click();
  const card = page.getByTestId('right-panel');
  await expect(card.getByTestId('inc-hero')).toHaveAttribute('data-art', 'duty_registry');
  await card.getByTestId('open-dispatch').click();
  const dialog = page.getByTestId('dispatch-dialog');
  await dialog.getByTestId('pick-axon').click();
  await dialog.getByText('Собрать группу под задачу').click();
  const formation = dialog.getByTestId('formation-inquiry');
  await expect(formation.locator('img')).toHaveJSProperty('complete', true);
  await expect.poll(() => formation.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  await formation.click();
  await expect(dialog.getByTestId('mode-manual')).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('button', { name: 'Отмена' }).click();
  await card.getByRole('button', { name: /^Отправить «Аксон»/ }).click();
  await expect(card.getByTestId('card-state')).toHaveText('Отряд в пути');
  await card.getByRole('button', { name: /Закрыть/ }).first().click();

  await page.getByTestId('nav-directorate').click();
  await page.getByTestId('dir-tab-infra').click();
  for (const id of ['detention', 'tech']) {
    const art = page.getByTestId(`upgrade-art-${id}`);
    await art.scrollIntoViewIfNeeded();
    await expect.poll(() => art.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  }
  await page.getByTestId('nav-staff').click();
  await page.getByTestId('staff-tab-hiring').click();
  const face = page.getByTestId('candidate-sena_veyr').getByRole('img', { name: 'Портрет: Сена Вейр' });
  await face.scrollIntoViewIfNeeded();
  await expect.poll(() => face.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  expect(missing).toEqual([]);
});

test('the sandbox beta opens the Second Lottery, processes desk work and resolves the case', async ({ page }, info) => {
  test.skip(info.project.name !== 'pc-1366', 'Полный сюжетный маршрут на одном эталонном экране');
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await page.getByTestId('menu-sandbox').click();
  await page.getByTestId('open-settings').click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'sandbox_lottery.json',
    mimeType: 'application/json',
    buffer: readFileSync('test-results/fixtures/sandbox_lottery.json'),
  });
  await expect(page.getByTestId('settings')).toHaveCount(0);
  await page.getByTestId('sandbox-dock-toggle').click();
  await page.getByTestId('brief-current-case').click();
  const card = page.getByTestId('right-panel');
  await expect(card.getByTestId('inc-hero')).toHaveAttribute('data-art', 'lottery_registry');
  await card.getByTestId('open-dispatch').click();
  await page.getByTestId('pick-axon').click();
  await page.getByTestId('tactic-recon').click();
  await page.getByTestId('confirm-dispatch').click();
  await page.getByTestId('sandbox-wait').click();
  await page.getByTestId('report-open-case').click();
  if (await page.getByTestId('case-help-close').count()) await page.getByTestId('case-help-close').click();
  await expect(page.getByTestId('case-c4')).toBeVisible();
  await page.getByTestId('case-mode-actions').click();
  const compare = page.getByTestId('action-start-compare');
  for (let i = 0; i < 3 && await compare.isDisabled(); i++) await page.getByTestId('sandbox-wait').click();
  await compare.click();
  await page.getByTestId('sandbox-wait').click();
  await expect(page.getByTestId('action-compare')).toContainText('Выполнено');
  await page.getByTestId('action-start-terms').click();
  await page.getByTestId('sandbox-wait').click();
  await expect(page.getByTestId('action-terms')).toContainText('Выполнено');
  await page.getByTestId('case-mode-conclusion').click();
  await page.getByTestId('decide-settle').click();
  await page.getByTestId('confirm-decision').click();
  const result = page.getByTestId('sandbox-result');
  await expect(result.getByTestId('art-lottery_court')).toBeVisible();
  await expect(result).toContainText('№462');
  await expect(result).toContainText('Граждан вернут по гарантии Дома');
  await result.getByTestId('ack-sandbox-result').click();
  await expect(page.getByTestId('case-status')).toHaveText('Принять гарантию клиники');
  expect(errors).toEqual([]);
});


test('tablet staff dossier keeps biological tiles and relationship meters in their own columns', async ({ page }, info) => {
  test.skip(info.project.name !== 'tablet-1194', 'Проверка на двух размерах планшета');
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await page.getByTestId('menu-sandbox').click();
  const cards = page.getByTestId('squad-members-axon');
  const faces = cards.locator('.sq-member');
  await expect(faces).toHaveCount(3);
  await expect(cards.getByTestId('squad-member-p1')).toHaveClass(/sq-commander/);
  const boxes = await faces.evaluateAll((items) => items.map((item) => item.getBoundingClientRect().toJSON()));
  const card = (await page.getByTestId('squad-axon').boundingBox())!;
  for (const [i, box] of boxes.entries()) {
    expect(box.width).toBeGreaterThanOrEqual(29);
    expect(box.right).toBeLessThanOrEqual(card.x + card.width);
    expect(box.bottom).toBeLessThanOrEqual(card.y + card.height);
    if (i > 0) expect(box.left).toBeGreaterThan(boxes[i - 1].right);
  }
  await page.getByTestId('nav-staff').click();
  await expect(page.getByTestId('modifications')).toBeVisible();
  await expect(page.getByTestId('relations-table').locator('.rel-row')).not.toHaveCount(0);
  for (const viewport of [{ width: 1280, height: 720 }, { width: 1194, height: 834 }]) {
    await page.setViewportSize(viewport);
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => {
      const overflowing: string[] = [];
      const check = (parentSelector: string, childSelectors: string) => {
        for (const parent of document.querySelectorAll(parentSelector)) {
          const bounds = parent.getBoundingClientRect();
          for (const child of parent.querySelectorAll(childSelectors)) {
            const range = document.createRange();
            range.selectNodeContents(child);
            const rects = child.matches('.skill-node, .skill-badge, .rel-bar')
              ? [child.getBoundingClientRect()] : Array.from(range.getClientRects());
            if (rects.some((rect) => rect.left < bounds.left - 1 || rect.right > bounds.right + 1)) {
              overflowing.push(child.textContent || child.className);
            }
          }
        }
      };
      check('.cab-mods .skill-branch, .cab-dev .skill-branch', 'header b, .skill-caption, .skill-node, .skill-badge');
      check('.rel-meter', 'small, .rel-bar');
      return overflowing;
    });
    expect(overflow, `${viewport.width} × ${viewport.height}`).toEqual([]);
  }
});

test('intershift shows the trade-off, resolves a timed job and restores preferences', async ({ page }) => {
  await page.goto('/');
  await page.getByTestId('menu-sandbox').click();
  await page.getByTestId('toggle-pause').click();
  await page.getByTestId('sandbox-dock-toggle').click();
  const panel = page.getByTestId('intershift');
  await panel.locator('summary').first().click();

  const team = page.getByTestId('intershift-offer-team');
  const lab = page.getByTestId('intershift-offer-lab');
  await expect(team).toContainText('риск группы −1');
  await expect(lab).toContainText('занимает одну ячейку');
  for (const card of [team, lab]) {
    await expect.poll(() => card.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  }
  await expect(panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).resolves.toBe(true);
  await panel.getByRole('checkbox', { name: /Автоотдых в резерве/ }).check();
  await page.getByTestId('intershift-rest').click();
  await expect(page.getByTestId('intershift-order-team')).toContainText('осталось');
  await page.getByTestId('sandbox-wait').click();
  await expect(page.getByTestId('intershift-order-team')).toHaveCount(0);
  await panel.getByText('Последние итоги').click();
  await expect(page.getByTestId('intershift-results')).toContainText('усталость');

  await page.reload();
  await expect(page.getByTestId('menu-sandbox')).toContainText('Сохранённый сценарий');
  await page.getByTestId('menu-sandbox').click();
  await page.getByTestId('sandbox-dock-toggle').click();
  await page.getByTestId('intershift').locator('summary').first().click();
  await expect(page.getByRole('checkbox', { name: /Автоотдых в резерве/ })).toBeChecked();
  await expect(page.getByTestId('intershift-order-team')).toHaveCount(0);
});
