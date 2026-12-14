import { defineConfig, devices } from '@playwright/test'
import { existsSync } from 'node:fs'

const backendPython = process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python'
const chrome = process.env.PLAYWRIGHT_CHROME_CHANNEL || (process.platform === 'win32' && existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe') ? 'chrome' : undefined)
const external = process.env.HEC_TEST_URL
const pages = process.env.HEC_TEST_PAGES === '1'
const localPages = 'http://127.0.0.1:15174'

export default defineConfig({
  testDir: './e2e', fullyParallel: false, workers: 1, timeout: 90_000,
  testMatch: pages ? '**/pages.spec.ts' : '**/workspace.spec.ts',
  expect: { timeout: 12_000 }, reporter: 'list',
  use: {
    ...devices['Desktop Chrome'], channel: chrome, baseURL: external ?? (pages ? localPages : 'http://127.0.0.1:15173'),
    viewport: { width: 1440, height: 1000 }, trace: 'retain-on-failure',
    launchOptions: { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: external ? undefined : pages ? {
    command: 'npm run preview -- --port 15174 --strictPort', url: localPages, timeout: 30_000,
  } : [
    { command: backendPython + ' -m uvicorn backend.app:app --host 127.0.0.1 --port 18000', cwd: '..',
      url: 'http://127.0.0.1:18000/api/ready', env: { DATABASE_URL: ':memory:', MQTT_HOST: '', MODBUS_PORT: '0' }, timeout: 45_000 },
    { command: 'npm run dev -- --port 15173', url: 'http://127.0.0.1:15173', env: { HEC_API_PORT: '18000' }, timeout: 45_000 },
  ],
})
