import { test, expect } from '@playwright/test'
import { defaultConfig } from '../src/core/config'

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-06T09:00:00Z'))
  await page.route(/https:\/\/(?:api|geocoding-api)\.open-meteo\.com\//, (route) => route.abort())
})

test.describe('live household', () => {
  test.use({ serviceWorkers: 'block' })

  test('styles the live home on a fresh visit and keeps its controls in view', async ({ page, request, baseURL }, info) => {
    const now = Date.UTC(2026, 11, 6, 9)
    const errors: string[] = []
    page.on('pageerror', error => errors.push(error.message))
    if (info.project.use.isMobile) await page.setViewportSize({ width: 320, height: 640 })
    // Exercise the shared-setup entry point while serving the build and fixture APIs locally.
    await page.route('https://household.example/**', async route => {
      const { pathname, search } = new URL(route.request().url())
      if (pathname === '/api/admin/setup') return route.fulfill({ json: { config: defaultConfig, revision: 'fixture' } })
      if (pathname === '/api/admin/heating-plan') return route.fulfill({ json: {
        state: 'planned', checkedAt: now, tankC: 43, feasible: true, heatPumpArmed: true,
        targetAt: now + 3_600_000, targetEndAt: now + 7_200_000, firstHeatPumpAt: now,
        solar: { samples: 3, bands: 0, kWh: 1.85, lastObservation: { at: now - 7_200_000, radiation: 480, riseC: 2 } },
      } })
      if (pathname === '/api/controller/status') return route.fulfill({ json: { status: 'live', enabled: false,
        lastReadAt: now, heatPump: { status: 'live', tankC: 43, targetC: 55, dhwEnabled: false } } })
      if (pathname.startsWith('/api/')) return route.fulfill({ status: 404 })
      return route.fulfill({ response: await request.get(`${baseURL}${pathname}${search}`) })
    })
    await page.goto('https://household.example/')
    await expect(page.getByRole('heading', { name: 'Επισκόπηση ενέργειας' })).toBeVisible()
    const plan = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Πλάνο θέρμανσης στο box' }) })
    await expect(plan.getByText('Τελευταία μέτρηση για τον ηλιακό')).toBeVisible()
    await expect(plan.getByText('Helios AI 1.0', { exact: true })).toBeVisible()
    await expect(plan).toHaveCSS('display', 'grid')
    await expect(plan.locator('dl')).toHaveCSS('display', 'grid')
    const navigation = page.getByRole('navigation')
    await expect(navigation.getByRole('link')).toHaveCount(5)
    const pause = page.getByRole('button', { name: 'Τελείωσαν τα μπάνια σήμερα' })
    await pause.scrollIntoViewIfNeeded()
    await expect(pause).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth))
    const tank = page.getByTestId('flow-tank')
    await expect(tank.getByTestId('tank-temperature')).toContainText('43')
    await tank.click()
    await expect(page.getByRole('dialog')).toBeInViewport({ ratio: .9 })
    await page.getByRole('button', { name: 'Κλείσιμο' }).click()
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(errors).toEqual([])
  })
})

test('Greek demo synchronizes tank measurements, animation and simulation clock', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'el')
  await page.getByRole('button', { name: 'Άμεση δοκιμή επίδειξης' }).click()
  await expect(page.getByRole('heading', { name: 'Επισκόπηση ενέργειας' })).toBeVisible()
  const step = page.getByRole('button', { name: 'Προώθηση 15 λεπτών' })
  await expect(step).toBeEnabled()
  await expect(page.getByTestId('flow-solar')).toHaveAttribute('data-active', 'true')
  await expect(page.locator('animateMotion')).not.toHaveCount(0)
  const tank = page.getByTestId('flow-tank')
  const temperature = tank.getByTestId('tank-temperature')
  await expect(tank.locator('text.tank-temperature')).toHaveCount(1)
  await expect(temperature).toHaveCSS('fill', 'rgb(255, 112, 102)')
  await expect(tank).toHaveAccessibleName(/Αισθητήρας δοχείου της αντλίας.*Εικονικές μετρήσεις/)
  await tank.focus()
  await page.keyboard.press('Enter')
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  const sensorReading = sheet.getByText('Αισθητήρας δοχείου της αντλίας', { exact: true }).locator('..').locator('dd')
  await expect(temperature).toHaveText(await sensorReading.innerText())
  await expect(sheet.locator('dd').filter({ hasText: /°C$/ })).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await step.click()
  await expect(page.locator('.flow-clock')).toContainText('11:15')
  await tank.click()
  await expect(temperature).toHaveText(await sensorReading.innerText())
  await page.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)
  await expect(page.getByTestId('decision')).toBeVisible()
  await page.getByText('Γιατί αυτή η απόφαση;', { exact: true }).click()
  await expect(page.getByText('Προβλεπόμενο ρεύμα', { exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth))
  expect(errors).toEqual([])
})

test('minimal setup researches an exact model and saves its temperature window', async ({ page }) => {
  const candidate = {
    id: 'test-model', manufacturer: 'Example Heat', model: 'HP9-TEST', sourceUrl: 'https://example.com/fixture',
  }
  const profile = {
    ...candidate, retrievedAt: '2026-12-06T09:00:00Z', confidence: 'high', specs: {},
    missing: [], assumptions: [],
    sources: [{ id: 'test', title: 'Test fixture', url: candidate.sourceUrl, kind: 'manufacturer', retrievedAt: '2026-12-06T09:00:00Z' }],
    points: [{ outdoorC: 7, waterC: 55, outputKW: 6, inputKW: 2, sourceId: 'test', method: 'published' }],
  }
  await page.route('**/api/hardware/search?*', (route) => route.fulfill({ json: [candidate] }))
  await page.route('**/api/hardware/profile?*', (route) => route.fulfill({ json: profile }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await page.getByRole('button', { name: 'Set up my household' }).click()
  await expect(page.getByRole('heading', { name: 'Your equipment' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled()
  await page.getByLabel('Tank capacity (L)', { exact: true }).fill('230')
  const search = page.getByRole('combobox', { name: 'Heat pump make and model' })
  await search.fill('Example Heat HP9-TEST')
  await expect(page.getByRole('option', { name: 'Example Heat HP9-TEST' })).toBeVisible()
  await search.press('ArrowDown')
  await search.press('Enter')
  await expect(page.getByText('Researched equipment profile')).toBeVisible()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'When should the water be ready?' })).toBeVisible()
  await page.getByLabel('Target water temperature (°C)').fill('54')
  await page.getByLabel('Target water temperature (°C)').press('Tab')
  await page.getByRole('button', { name: 'Begin simulation' }).click()
  await expect(page.getByRole('heading', { name: 'Energy overview' })).toBeVisible()
  await expect(page.getByTestId('readiness-value')).toHaveText('54°C')
  await page.waitForFunction(async () => {
    const request = indexedDB.open('heliopilot-simulation', 1)
    return new Promise<boolean>((resolve) => {
      request.onerror = () => resolve(false)
      request.onsuccess = () => {
        const database = request.result
        if (!database.objectStoreNames.contains('household')) { database.close(); resolve(false); return }
        const saved = database.transaction('household').objectStore('household').get('current')
        saved.onsuccess = () => { database.close(); resolve(saved.result?.onboarded === true && saved.result?.preferences.language === 'en') }
        saved.onerror = () => { database.close(); resolve(false) }
      }
    })
  })
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Energy overview' })).toBeVisible()
  await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click()
  await expect(page.getByText('Example Heat HP9-TEST', { exact: true })).toBeVisible()
  await expect(page.getByLabel('Tank capacity (L)', { exact: true })).toHaveValue('230')
})

test('stores solar and resistance settings without a heat pump', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await page.getByRole('button', { name: 'Set up my household' }).click()
  await page.getByRole('switch', { name: 'Solar thermal collectors' }).check()
  await page.getByLabel('Collector area (m²)').fill('4')
  await page.getByRole('switch', { name: 'Electric heating element' }).check()
  await page.getByLabel('Element power (kW)').fill('2')
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Begin simulation' }).click()
  await expect(page.getByRole('heading', { name: 'Energy overview' })).toBeVisible()
  await expect.poll(() => page.evaluate(() => new Promise(resolve => {
    const request = indexedDB.open('heliopilot-simulation', 1)
    request.onsuccess = () => {
      const db = request.result
      const saved = db.transaction('household').objectStore('household').get('current')
      saved.onsuccess = () => { db.close(); resolve(saved.result?.config) }
    }
  }))).toMatchObject({ solar: { enabled: true, areaM2: 4 }, resistance: { enabled: true, powerKW: 2 }, heatPump: { enabled: false } })
})

test('unverified equipment remains excluded when online research has no match', async ({ page }) => {
  await page.route('**/api/hardware/search?*', (route) => route.fulfill({ json: [] }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await page.getByRole('button', { name: 'Set up my household' }).click()
  await page.getByRole('combobox', { name: 'Heat pump make and model' }).fill('Unmatched HP000')
  await page.getByRole('button', { name: 'Keep this exact model name' }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Begin simulation' }).click()
  await expect(page.getByText('Heat pump specifications unavailable', { exact: true })).toBeVisible()
  await expect(page.getByTestId('flow-pump')).toHaveAttribute('data-active', 'false')
})

test('learns solar gain automatically from the box log in household setup', async ({ page }) => {
  const start = Date.UTC(2026, 11, 4)
  const hour = 3_600_000
  const samples = Array.from({ length: 16 }, (_, index) => {
    const startAt = start + index * 2 * hour
    return {
      startAt, endAt: startAt + hour / 2, upperStartC: 42, upperEndC: 41.9, lowerStartC: 35, lowerEndC: 35.7,
      outdoorC: 24, tiltedWm2: 550, drawL: 0, heatPumpMinutes: 0, resistanceMinutes: 0,
    }
  })
  await page.route('**/api/controller/observations', (route) => route.fulfill({
    contentType: 'text/plain', body: JSON.stringify(samples),
  }))
  await page.route('**/api/hardware/search?*', (route) => route.fulfill({ json: [] }))
  await page.goto('/')
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await page.getByRole('button', { name: 'Set up my household' }).click()
  await page.getByRole('combobox', { name: 'Heat pump make and model' }).fill('Unmatched HP000')
  await page.getByRole('button', { name: 'Keep this exact model name' }).click()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await page.getByRole('button', { name: 'Begin simulation' }).click()
  await page.getByRole('navigation').getByRole('link', { name: 'Settings' }).click()
  await page.getByText('Advanced settings', { exact: true }).click()
  const solar = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Solar collector', exact: true }) })
  await solar.getByRole('switch', { name: 'Enable virtual equipment' }).check()
  await expect(page.getByText(/Measured observations ·/)).toBeVisible()
  await page.getByText('Applied model adjustments', { exact: true }).click()
  await expect(page.getByText('Solar gain by weather and tank temperature')).toBeVisible()
  await expect(page.getByText('16 intervals', { exact: true })).toBeVisible()
})

test('installable app reloads offline, restores local state and honors reduced motion', async ({ context, page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await page.getByRole('button', { name: 'Try demo immediately' }).click()
  await expect(page.getByRole('heading', { name: 'Energy overview' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Advance 15 minutes' })).toBeEnabled()
  await expect(page.locator('animateMotion')).toHaveCount(0)
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
  const manifestUrl = await page.locator('link[rel="manifest"]').getAttribute('href')
  expect(manifestUrl).toBeTruthy()
  const manifest = await page.request.get(manifestUrl!)
  expect((await manifest.json()).display).toBe('standalone')
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.getRegistration())?.active)
  await page.evaluate(() => {
    const root = document.documentElement
    const update = ServiceWorkerRegistration.prototype.update
    ServiceWorkerRegistration.prototype.update = function () {
      root.dataset.updateChecked = 'true'
      return update.call(this)
    }
  })
  await page.clock.setFixedTime(new Date('2026-12-06T09:02:00Z'))
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(page.locator('html')).toHaveAttribute('data-update-checked', 'true')
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Energy overview' })).toBeVisible()
  await page.getByRole('link', { name: 'Forecast', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Forecast', exact: true })).toBeVisible()
})
