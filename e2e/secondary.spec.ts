import { expect, test, type Page } from '@playwright/test';

async function openScreen(page: Page, name: string) {
  await page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name, exact: true })).toBeVisible();
}

async function checkViewport(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
}

test.beforeEach(async ({ page }) => {
  await page.route('https://api.open-meteo.com/**', (route) => route.abort());
  await page.clock.setFixedTime(new Date('2026-07-14T09:45:00Z'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Switch to English' }).click();
  await page.getByRole('button', { name: 'Try demo immediately' }).click();
  await expect(page.getByRole('navigation')).toBeVisible();
});

test('inspects an hour in today, tomorrow and seven-day forecasts', async ({ page }) => {
  const simulatedHour = Number((await page.locator('.flow-clock > span').innerText()).split(':')[0]);
  await openScreen(page, 'Forecast');
  await expect(page.getByRole('slider')).toHaveValue(String(simulatedHour));
  await expect(page.getByText('Demo weather', { exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Tomorrow', exact: true }).click();
  await expect(page.getByRole('slider')).toHaveValue('0');
  await page.getByRole('button', { name: '7 days', exact: true }).click();
  await page.getByLabel('Chart metric').selectOption('irradiance');
  await page.getByRole('slider').focus();
  await page.getByRole('slider').press('End');
  await expect(page.getByRole('heading', { name: /Hourly details · 23:00/ })).toBeVisible();
  await expect(page.getByText('Conservative–optimistic range')).toBeVisible();
  await checkViewport(page);
});

test('edits demand and requests the fastest virtual heating plan', async ({ page }) => {
  await openScreen(page, 'Schedule');
  await page.getByRole('button', { name: 'Add window' }).click();
  const secondWindow = page.locator('.secondary__window').nth(1);
  await expect(secondWindow).toBeVisible();
  const monday = secondWindow.getByRole('button', { name: 'Monday', exact: true });
  await monday.click();
  await expect(monday).toHaveAttribute('aria-pressed', 'false');
  await secondWindow.getByLabel('Target water temperature (°C)').fill('57');
  await secondWindow.getByLabel('Target water temperature (°C)').press('Tab');
  await expect(secondWindow.getByLabel('Target water temperature (°C)')).toHaveValue('57');
  await secondWindow.getByRole('button', { name: 'Remove window' }).click();
  await expect(secondWindow).toHaveCount(0);

  await page.getByRole('button', { name: 'I need hot water now', exact: true }).click();
  const result = page.locator('dl[aria-label="Priority heating plan"]');
  await expect(result).toBeVisible({ timeout: 15_000 });
  await expect(result.getByText('Estimated readiness')).toBeVisible();
  await expect(result.getByText('Additional electricity')).toBeVisible();
  await expect(result.getByText('Planned heat sources')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel priority request' }).click();
  await expect(page.getByRole('button', { name: 'I need hot water now', exact: true })).toBeVisible();
  await checkViewport(page);
});

test('controls the simulation clock, virtual tank and a preset without real devices', async ({ page }) => {
  await openScreen(page, 'Settings');
  await page.getByRole('button', { name: /Open Simulation Lab/ }).click();
  await expect(page.getByRole('heading', { name: 'Simulation Lab', exact: true })).toBeVisible();
  await page.getByRole('combobox', { name: 'Scenario', exact: true }).selectOption('missedDeadline');
  await page.getByRole('button', { name: 'Load scenario' }).click();
  await expect(page.locator('time')).toHaveText('19:30');
  await page.getByRole('button', { name: '120×', exact: true }).click();
  await expect(page.getByRole('button', { name: '120×', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();

  await page.getByLabel('Outdoor temperature (°C)').fill('5.8');
  await page.getByRole('button', { name: 'Apply weather' }).click();
  await expect(page.getByRole('button', { name: 'Clear override' })).toBeVisible();
  await page.getByRole('button', { name: 'Advance 15 min' }).click();
  await expect(page.locator('time')).toHaveText('19:45', { timeout: 15_000 });
  await page.getByLabel('Upper layer (°C)').fill('42');
  await page.getByRole('button', { name: 'Set tank temperature', exact: true }).click();
  await expect(page.getByText('42°C', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Simulate draw' }).click();
  await expect(page.getByText('40 L queued for the next step.')).toBeVisible();
  await page.getByRole('button', { name: 'Advance 15 min' }).click();
  await expect(page.locator('time')).toHaveText('20:00', { timeout: 15_000 });
  await expect(page.getByText('40 L queued for the next step.')).toHaveCount(0);
  await page.getByRole('button', { name: 'Return to household setup' }).click();
  await expect(page.getByRole('button', { name: 'Return to household setup' })).toHaveCount(0);
  await page.getByRole('combobox', { name: 'Scenario', exact: true }).selectOption('solarUncertainty');
  await page.getByRole('button', { name: 'Load scenario' }).click();
  const projections = page.getByRole('region', { name: 'Forecast scenarios', exact: true });
  await expect(projections.locator('[data-weather-scenario]')).toHaveCount(3);
  await expect(projections.getByText('Adverse conditions', { exact: true })).toBeVisible();
  await expect(projections.getByText('Milder or sunnier', { exact: true })).toBeVisible();
  await checkViewport(page);
});

test('compares controllers and shows water service beside consumption', async ({ page }) => {
  test.setTimeout(75_000);
  await expect(page.getByRole('navigation').getByRole('link', { name: 'Insights', exact: true })).toHaveCount(0);
  await page.getByText('Why this decision?', { exact: true }).click();
  await page.getByRole('button', { name: 'Compare strategies' }).click();
  await expect(page.getByRole('heading', { name: 'Scenario comparison' })).toBeVisible();
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Week', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Run comparison' }).click();
  await expect(page.getByRole('heading', { name: 'With HelioPilot' })).toBeVisible({ timeout: 55_000 });
  await expect(page.getByRole('heading', { name: 'Conventional', exact: true })).toBeVisible();
  await page.getByText('Other strategies and metrics', { exact: true }).click();
  const baseline = page.getByLabel('Baseline strategy');
  await expect(baseline).toBeVisible({ timeout: 55_000 });
  await baseline.selectOption('electric');
  await expect(page.getByText('Simulated electricity savings')).toBeVisible();
  const strategies = page.locator('.secondary__comparison-rows details');
  await expect(strategies).toHaveCount(6);
  await expect(strategies.last()).toContainText('of demand met');
  await strategies.last().locator('summary').click();
  await expect(strategies.last().getByText('Predicted shortfall')).toBeVisible();
  await expect(strategies.last().getByText('Equipment · Solar collector + Heat pump + Electric resistance')).toBeVisible();
  await checkViewport(page);
});

test('persists virtual equipment, dark theme and Greek localization', async ({ page }) => {
  await openScreen(page, 'Settings');
  await page.getByLabel('Theme').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByLabel('Tank capacity (L)', { exact: true }).fill('220');
  await page.getByLabel('Tank capacity (L)', { exact: true }).press('Tab');
  await page.getByRole('combobox', { name: 'Language', exact: true }).selectOption('el');
  await expect(page.getByRole('heading', { name: 'Ρυθμίσεις', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Ρυθμίσεις', exact: true })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByLabel('Χωρητικότητα δοχείου (L)', { exact: true })).toHaveValue('220');
  await checkViewport(page);
});

test('Glisse keeps link history, labels and the opaque accessibility option', async ({ page }) => {
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(navigation).toHaveClass(/lg-tab-bar/);
  // The fifth tab (box projection) only appears on a shared installation.
  await expect(navigation.getByRole('link')).toHaveCount(4);
  await navigation.getByRole('link', { name: 'Forecast' }).focus();
  await page.keyboard.press('Enter');
  await expect(navigation.getByRole('link', { name: 'Forecast' })).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(navigation.getByRole('link', { name: 'Home' })).toHaveAttribute('aria-current', 'page');
  await openScreen(page, 'Settings');
  const opaque = page.getByRole('switch', { name: /transparency/i });
  await opaque.click();
  await expect(page.locator('html')).toHaveAttribute('data-reduce-transparency', 'true');
  const glass = navigation.locator('.lg-tab-bar-glass');
  await expect(glass).toHaveCSS('backdrop-filter', 'none');
  await checkViewport(page);
});

test('imports dynamic retail tariffs and keeps replay provenance across reload', async ({ page }) => {
  await openScreen(page, 'Settings');
  await page.getByText('Time-of-use and dynamic prices', { exact: true }).click();
  await page.getByLabel('Import retail prices (CSV or JSON)').setInputFiles({
    name: 'rates.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('startAt,endAt,rateEURPerKWh\n2026-07-14T12:00:00+03:00,2026-07-14T14:00:00+03:00,0.12'),
  });
  await expect(page.getByText(/Imported retail prices · 1 periods/)).toBeVisible();
  await page.getByText('Advanced settings', { exact: true }).click();
  await page.getByText('Import a replay file', { exact: true }).click();
  await page.getByLabel('Data origin').selectOption('simulated');
  await page.getByLabel('Observations (CSV or JSON)').setInputFiles({
    name: 'replay.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('startAt,endAt,upperStartC,upperEndC,outdoorC,tiltedWm2,drawL,heatPumpMinutes,resistanceMinutes\n2026-07-14T00:00:00+03:00,2026-07-14T01:00:00+03:00,51,50.7,20,0,0,0,0'),
  });
  await page.getByRole('button', { name: 'Run calibration replay' }).click();
  await expect(page.getByText('Simulated replay · Calibrating')).toBeVisible();
  await expect(page.getByText('Logged observation hours', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByText('Time-of-use and dynamic prices', { exact: true }).click();
  await expect(page.getByText(/Imported retail prices · 1 periods/)).toBeVisible();
  await page.getByText('Advanced settings', { exact: true }).click();
  await expect(page.getByText('Simulated replay · Calibrating')).toBeVisible();
  await page.getByText('Import a replay file', { exact: true }).click();
  await page.getByLabel('Data origin').selectOption('imported');
  const firstObservation = Date.parse('2026-07-14T00:00:00+03:00');
  const day = Array.from({ length: 96 }, (_, index) => ({
    startAt: firstObservation + index * 900_000, endAt: firstObservation + (index + 1) * 900_000,
    upperStartC: 28 + Math.min(index, 10) * 2, upperEndC: 28 + Math.min(index + 1, 10) * 2,
    outdoorC: 11, tiltedWm2: 0, drawL: 0, heatPumpMinutes: index < 10 ? 15 : 0, resistanceMinutes: 0,
  }));
  await page.getByLabel('Observations (CSV or JSON)').setInputFiles({
    name: 'first-day.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(day)),
  });
  await page.getByRole('button', { name: 'Run calibration replay' }).click();
  await expect(page.getByText('First 24 hours assessed.', { exact: false })).toBeVisible();
  await page.getByText('Applied model adjustments', { exact: true }).click();
  await expect(page.getByText('Warm-up rate from one tank sensor', { exact: true })).toBeVisible();
  await checkViewport(page);
});
