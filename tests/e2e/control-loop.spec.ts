import { test, expect } from '@playwright/test';

// Dedicated client IP so signup does not share a rate-limit bucket with other specs.
test.use({ extraHTTPHeaders: { 'x-forwarded-for': '10.111.1.99' } });

test('control-loop full flow: profile, blueprint, daily/weekly/bi-weekly check-ins, and dashboard', async ({
  page,
}) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  // 1. Sign up as a fresh user.
  await page.goto('/signup');
  await page.getByLabel('Name').fill('Control Loop E2E');
  await page.getByLabel('Email').fill(`e2e-cl-${Date.now()}@test.dev`);
  await page.getByLabel('Password').fill('supersecret');
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL('/');

  // 2. Profile setup (height, sex, timezone) + verify wearable mode card on /settings.
  await page.goto('/settings');
  await expect(page.getByText('Wearable integration mode')).toBeVisible();
  await expect(page.getByText('Muse Orchestrated (MCP)')).toBeVisible();
  await expect(page.getByText('Provisioned (inactive)')).toBeVisible();

  await page.getByLabel('Height (cm)').fill('180');
  await page.getByLabel('IANA Timezone').fill('Asia/Kolkata');

  const sexTrigger = page.locator('label:has-text("Sex")').locator('..').getByRole('combobox');
  await sexTrigger.click();
  await page.getByRole('option', { name: 'Male', exact: true }).click();

  await page.getByRole('button', { name: 'Save' }).first().click();
  await expect(page.getByText('Profile updated.')).toBeVisible();

  // Verify settings persists after reload.
  await page.reload();
  await expect(page.getByLabel('Height (cm)')).toHaveValue('180');
  await expect(page.getByLabel('IANA Timezone')).toHaveValue('Asia/Kolkata');

  // 3. Create Goal & Phase on /control-loop/blueprint.
  await page.goto('/control-loop/blueprint');
  await page.getByLabel('Goal name').fill('Lean Cut E2E');
  await page.getByLabel('Target weight (kg)').fill('76');
  await page.getByLabel('Phase name').fill('Cut Block 1');
  await page.getByLabel('Daily kcal').fill('2200');
  await page.getByLabel('Protein (g)').fill('170');
  await page.getByLabel('Carbs (g)').fill('220');
  await page.getByLabel('Fat (g)').fill('70');
  await page.getByRole('button', { name: 'Create blueprint' }).click();

  await expect(page.getByText('Goal and phase blueprint created.')).toBeVisible();
  await expect(page.getByText('Lean Cut E2E')).toBeVisible();
  await expect(page.getByText('Cut Block 1')).toBeVisible();
  await expect(page.getByText('2200 kcal / day')).toBeVisible();

  // 4. Daily weight, nutrition, recovery, and context tag check-in.
  await page.goto('/control-loop/check-in');
  await page.getByLabel('Weight (kg)').fill('80.5');
  await page.getByLabel('Calories').fill('2150');
  await page.getByLabel('Protein (g)').fill('172');
  await page.getByLabel('Carbs (g)').fill('210');
  await page.getByLabel('Fat (g)').fill('68');
  await page.getByLabel('Sleep (mins)').fill('455');
  await page.getByLabel('HRV RMSSD (ms)').fill('68');
  await page.getByLabel('Resting HR (bpm)').fill('55');
  await page.getByLabel('Steps').fill('9800');
  await page.getByLabel('Energy (1-5)').fill('4');
  await page.getByLabel('Sleep quality (1-5)').fill('4');

  const tagTrigger = page.getByLabel('Day context tag');
  await tagTrigger.click();
  await page.getByRole('option', { name: 'TRAVEL' }).click();

  await page.getByRole('button', { name: 'Save daily check-in' }).click();
  await expect(page.getByText('Daily check-in saved.')).toBeVisible();

  // 5. Weekly Navy tape check-in with live BF% preview.
  await page.getByRole('button', { name: 'Weekly', exact: true }).click();
  await page.getByLabel('Waist at navel (cm)').fill('84');
  await page.getByLabel('Neck (cm)').fill('38');
  await expect(page.getByText(/Estimated Navy BF%:/)).toBeVisible();
  await page.getByRole('button', { name: 'Save weekly tape' }).click();
  await expect(page.getByText('Weekly Navy tape saved.')).toBeVisible();

  // 6. Bi-weekly muscle size check-in.
  await page.getByRole('button', { name: 'Bi-Weekly', exact: true }).click();
  await page.getByLabel('Chest (cm)').fill('104');
  await page.getByLabel('Left arm (cm)').fill('38');
  await page.getByLabel('Right arm (cm)').fill('38.2');
  await page.getByRole('button', { name: 'Save muscle check' }).click();
  await expect(page.getByText('Bi-weekly muscle check saved.')).toBeVisible();

  // 7. Verify /control-loop dashboard renders computed metrics & context tag cleanly.
  await page.goto('/control-loop');
  await expect(page.getByText('Compliance vs. Calibration')).toBeVisible();
  await expect(page.getByText('Adaptive TDEE')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'EWMA Weight Trend' })).toBeVisible();
  await expect(page.getByText('Navy BF% & LBM')).toBeVisible();
  await expect(page.getByText('Adjustment Ledger')).toBeVisible();
  await expect(page.getByText(/TRAVEL/)).toBeVisible();
  await expect(page.getByRole('status')).toBeVisible();

  // 8. Re-check /control-loop/blueprint target history.
  await page.goto('/control-loop/blueprint');
  await page.getByRole('button', { name: /Target Version History/ }).click();
  await expect(page.getByText('v1')).toBeVisible();

  // Zero console or runtime page errors.
  expect(consoleErrors).toEqual([]);
  expect(pageErrors).toEqual([]);
});
