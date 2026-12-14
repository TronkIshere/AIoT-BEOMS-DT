import { expect, test } from '@playwright/test'

test('energy dashboard opens directly and filters readings by location and range', async ({ page }) => {
  await page.goto('./#dashboard')
  await expect(page.getByRole('heading', { name: 'Energy dashboard', exact: true })).toBeVisible()
  const location = page.getByRole('combobox', { name: 'Location', exact: true })
  await location.selectOption('f2-class-a', { timeout: 45_000 })
  await expect(page.getByRole('heading', { name: 'Classroom 2A', exact: true })).toBeVisible()
  await expect(page.getByText('Classroom 2A branch meter', { exact: true })).toBeVisible()
  await page.getByRole('combobox', { name: 'Range', exact: true }).selectOption('24')
  await expect(page.getByText('24 recorded samples', { exact: true })).toBeVisible()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await page.getByRole('button', { name: 'Locate in Digital Twin' }).click()
  await expect(page.getByTestId('twin-viewport')).toHaveAttribute('data-selection', 'f2-class-a')
})

test('public demo rotates in WebGL and runs the simulator in the browser', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('./#twin')
  const viewport = page.getByTestId('twin-viewport')
  const canvas = viewport.locator('canvas')
  await expect(page.getByRole('heading', { name: 'HEC Digital Twin' })).toBeVisible()
  await expect(canvas).toBeVisible({ timeout: 45_000 })
  await expect(viewport).toHaveAttribute('data-draw-calls', /^[1-9]\d*$/)
  const before = await canvas.screenshot()
  const bounds = await canvas.boundingBox()
  if (!bounds) throw new Error('WebGL view is missing')
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 155, y + 38, { steps: 7 })
  await page.mouse.up()
  const after = await canvas.screenshot()
  expect(after.equals(before)).toBe(false)

  await page.getByRole('button', { name: 'Select Level 02' }).click()
  await expect(viewport).toHaveAttribute('data-selection', 'f2')
  await page.getByRole('button', { name: 'Find room or device' }).click()
  await page.getByRole('searchbox', { name: 'Find room or device' }).fill('Classroom 2A')
  await page.getByRole('button', { name: 'Level 02 · Classroom 2A', exact: true }).click()
  await expect(page.getByRole('complementary', { name: 'Selected object details' })
    .getByRole('heading', { name: 'Classroom 2A' })).toBeVisible()
  await page.getByRole('button', { name: 'Step', exact: true }).click()
  await expect(page.getByText(/08:05 ICT/).first()).toBeVisible()

  await page.getByRole('link', { name: 'Scenarios', exact: true }).click()
  await page.getByRole('combobox', { name: 'Scenario', exact: true }).selectOption('voltage-deviation')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: 'Load scenario' }).click()
  await expect(page.getByText('Voltage deviation', { exact: true }).first()).toBeVisible()
  await page.getByRole('link', { name: 'Anomaly Detection' }).click()
  await expect(page.getByText('Human review requested')).toBeVisible()
  await page.getByRole('link', { name: 'DataMate' }).click()
  await page.getByLabel('Question').fill('How much electricity did the building consume today?')
  await page.getByRole('button', { name: 'Ask DataMate' }).click()
  await expect(page.getByRole('heading', { name: 'Ok', exact: true })).toBeVisible()
  await expect(page.getByText('Validated query plan')).toBeVisible()

  await page.getByRole('link', { name: 'Reports & Export' }).click()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Download CSV' }).click(),
  ])
  expect(download.suggestedFilename()).toBe('hec-hec.csv')
  expect(errors).toEqual([])
})
