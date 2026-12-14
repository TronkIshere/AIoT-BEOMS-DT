import { expect, test, type Page } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const evidence = resolve('..', '.local', 'verification')

async function capture(page: Page, file: string) {
  await mkdir(evidence, { recursive: true })
  await page.screenshot({ path: resolve(evidence, file + '.png'), animations: 'disabled' })
}

async function pageLink(page: Page, name: string) {
  await page.getByRole('navigation').getByRole('link', { name, exact: true }).click()
}

async function scenario(page: Page, name: string) {
  await pageLink(page, 'Scenarios')
  await page.getByRole('combobox', { name: 'Scenario', exact: true }).selectOption(name, { timeout: 10_000 })
  page.once('dialog', dialog => dialog.accept())
  await Promise.all([
    page.waitForResponse(res => res.url().endsWith('/api/simulation') && res.request().method() === 'POST' && res.ok()),
    page.getByRole('button', { name: 'Load scenario' }).click(),
  ])
}

test('normal operation, actual WebGL views, keyboard and mobile layout', async ({ page, request }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const start = Date.now()
  await request.post('/api/simulation', { data: { action: 'scenario', scenario: 'normal', seed: 42 } })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Energy overview' })).toBeVisible()
  await expect(page.getByText('Live building demand')).toBeVisible()
  await expect(page.getByText('Building energy today')).toBeVisible()
  await expect(page.locator('.recharts-area').first()).toBeVisible()
  const dashboardMs = Date.now() - start
  await capture(page, '01-overview')
  await page.getByRole('button', { name: 'Step', exact: true }).click()
  await expect(page.getByText(/08:05 ICT/)).toBeVisible()
  await page.getByRole('button', { name: 'Explore digital twin' }).click()
  const viewport = page.getByTestId('twin-viewport')
  await expect(viewport.locator('canvas')).toBeVisible()
  await expect(viewport).toHaveAttribute('data-mode', 'architecture')
  await expect(viewport).toHaveAttribute('data-selection', 'hec')
  const sceneMs = Date.now() - start - dashboardMs
  const rendering: Record<string, { drawCalls: string | null; geometries: string | null }> = {}
  const recordMode = async (mode: string) => {
    rendering[mode] = { drawCalls: await viewport.getAttribute('data-draw-calls'), geometries: await viewport.getAttribute('data-geometries') }
  }
  await recordMode('architecture')
  await capture(page, '02-twin-isometric')
  await page.getByLabel('Camera view').selectOption('front')
  await page.waitForTimeout(450)
  await capture(page, '03-twin-front')
  await page.getByLabel('Camera view').selectOption('rear')
  await page.waitForTimeout(450)
  await capture(page, '04-twin-rear')
  await page.getByRole('button', { name: 'Reset camera' }).click()
  for (const [name, id, file] of [['Electrical', 'electrical', '05-twin-electrical'], ['Exploded', 'exploded', '06-twin-exploded'], ['X-Ray', 'xray', '07-twin-xray'], ['Heatmap', 'heatmap', '08-twin-heatmap']]) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(viewport).toHaveAttribute('data-mode', id)
    await page.waitForTimeout(350)
    await recordMode(id)
    await capture(page, file)
  }
  await page.getByRole('button', { name: 'Select Level 02', exact: true }).click()
  await expect(viewport).toHaveAttribute('data-selection', 'f2')
  await page.getByRole('button', { name: 'Find room or device' }).click()
  await page.getByRole('searchbox', { name: 'Find room or device' }).fill('Classroom 2A')
  const result = page.getByRole('button', { name: 'Level 02 · Classroom 2A', exact: true })
  await expect(result).toBeVisible()
  await result.focus()
  await result.press('Enter')
  await expect(viewport).toHaveAttribute('data-selection', 'f2-class-a')
  const inspector = page.getByRole('complementary', { name: 'Selected object details' })
  await expect(inspector.getByRole('heading', { name: 'Classroom 2A', exact: true })).toBeVisible()
  await expect(inspector.getByText('Environmental sensors')).toBeVisible()
  await capture(page, '09-twin-room')
  await page.getByRole('button', { name: 'Electrical', exact: true }).click()
  await page.getByRole('button', { name: 'Find room or device' }).click()
  await page.getByRole('searchbox', { name: 'Find room or device' }).fill('wire-meter-f2-f2-class-a')
  await page.getByRole('button', { name: 'AC · meter-f2 → f2-class-a', exact: true }).click()
  await expect(inspector.getByText('Electrical branch', { exact: true })).toBeVisible()
  await expect(inspector.getByText('SDM120CTM branch meter')).toBeVisible()
  await capture(page, '17-twin-branch')
  await pageLink(page, 'Forecasting')
  await expect(page.getByRole('heading', { name: 'Forecast intervals' })).toBeVisible()
  await capture(page, '10-forecast')
  expect(errors).toEqual([])

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/#overview')
  await expect(page.getByRole('heading', { name: 'Energy overview' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('button', { name: 'Open menu' }).click()
  await expect(page.getByRole('navigation')).toBeVisible()
  await page.getByRole('button', { name: 'Close menu' }).click()
  await capture(page, '11-overview-mobile')
  await page.getByRole('button', { name: 'Explore digital twin' }).click()
  await expect(viewport.locator('canvas')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await capture(page, '16-twin-mobile')
  await writeFile(resolve(evidence, 'browser-timing.json'), JSON.stringify({ viewport: '1440x1000', dashboardMs, sceneMs, rendering, errors }, null, 2))
})

test('faults, recovery, evidence-grounded DataMate, and matched energy comparison', async ({ page, request }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Energy overview' })).toBeVisible()
  await scenario(page, 'voltage-deviation')
  const alerts = await (await request.get('/api/anomalies')).json()
  expect(alerts.some((alert: { code: string }) => alert.code === 'voltage_deviation')).toBeTruthy()
  await pageLink(page, 'Anomaly Detection')
  await expect(page.getByRole('heading', { name: 'EnergyMonitoring assessment' })).toBeVisible()
  await expect(page.getByText('Human review requested')).toBeVisible()
  await expect(page.getByText('evidence reference').first()).toBeVisible()
  await capture(page, '12-anomalies')
  await page.getByRole('button', { name: 'Locate in twin' }).first().click()
  await expect(page.getByTestId('twin-viewport').locator('canvas')).toBeVisible()
  await page.getByRole('button', { name: 'Electrical', exact: true }).click()
  await expect(page.getByTestId('twin-viewport')).toHaveAttribute('data-mode', 'electrical')
  await capture(page, '13-twin-fault')

  await scenario(page, 'meter-offline')
  await pageLink(page, 'Devices & Gateway')
  await expect(page.getByRole('row').filter({ hasText: 'Level 02 meter' })).toContainText('Offline')
  await scenario(page, 'normal')
  await pageLink(page, 'Devices & Gateway')
  await expect(page.getByRole('row').filter({ hasText: 'Level 02 meter' })).toContainText('Online')
  await pageLink(page, 'DataMate')
  await page.getByLabel('Question').fill('How much electricity did the building consume today?')
  await page.getByRole('button', { name: 'Ask DataMate' }).click()
  await expect(page.getByRole('heading', { name: 'Ok', exact: true })).toBeVisible()
  await expect(page.getByText('Validated query plan')).toBeVisible()
  await expect(page.getByText(/kWh/).first()).toBeVisible()
  await capture(page, '14-datamate')
  await scenario(page, 'lights-after-hours')
  await pageLink(page, 'Optimization')
  await expect(page.getByText('Estimated difference')).toBeVisible()
  const comparison = (await (await request.get('/api/optimization')).json()).comparison
  expect(comparison.estimated_savings_kwh).toBeGreaterThan(0)
  expect(comparison.optimized_kwh + comparison.estimated_savings_kwh).toBeCloseTo(comparison.baseline_kwh, 4)
  await capture(page, '15-optimization')
  const health = await (await request.get('/api/health')).json()
  expect(health.model_default).toBe('deterministic')
  expect(errors).toEqual([])
})
