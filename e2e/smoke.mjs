import { chromium } from 'playwright-core'
import { audits } from './audits.mjs'
import { offlineExample, example } from './offline-example.mjs'
import { randomUUID } from 'node:crypto'
import { strict as assert } from 'node:assert'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { start } from '../server/src/bootstrap.js'
import { replica } from '../server/scripts/mongo.js'

// Strictly local. Neither the account nor the database is reused by the app.
await mkdir('results', { recursive: true })
process.env.MONGOMS_DOWNLOAD_DIR ||= resolve('../server/.cache/mongo')
const browser = await chromium.launch({
  channel: process.env.BROWSER_CHANNEL || 'chrome',
  headless: true,
})
const context = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: 'reduce',
})
const page = await context.newPage()
page.setDefaultTimeout(20000)
const url = 'http://127.0.0.1:4088'
const name = 'Lab Operator',
  email = 'review-' + Date.now().toString().slice(-5) + '@apiwatch.test',
  password = randomUUID()
const btn = (name) => page.getByRole('button', { name, exact: true })
const tap = async (name) => btn(name).click()
const text = (t) => page.getByText(t, { exact: true }).first()
const errors = []
const { snap, axe } = audits(page, errors)
// Ignore only the browser's own load messages for asserted HTTP failures.
const expectedErrors = new Set()
page.on('pageerror', (e) => errors.push(e.message))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const code = m
    .text()
    .match(/^Failed to load resource: the server responded with a status of (\d+)/)?.[1]
  if (code && expectedErrors.has(code + ' ' + m.location().url)) return
  errors.push(m.text())
})
page.on('response', (r) => {
  if (r.status() >= 400 && !expectedErrors.has(r.status() + ' ' + r.url()))
    errors.push(r.status() + ' ' + r.url())
})
async function expectError(path, status, button, message) {
  expectedErrors.add(status + ' ' + url + '/api/' + path)
  const response = page.waitForResponse((r) => r.url() === url + '/api/' + path && r.status() === status)
  await tap(button)
  await response
  await text(message).waitFor()
  console.log('Verified', path, status)
}
async function nav(name) {
  if (page.viewportSize().width <= 1020) await tap('Navigation')
  await page.getByRole('navigation').getByText(name, { exact: true }).click()
}
async function mode(name) {
  const select = page.getByRole('button', { name: new RegExp('^' + name) })
  await select.click()
  await page.locator('.modes [aria-pressed=true]').filter({ hasText: name }).waitFor()
}
async function check(want) {
  const ready = page.waitForResponse(
    (r) => r.url().endsWith('/check') && r.request().method() === 'POST',
  )
  await tap('Run check')
  const result = await ready
  const json = await result.json()
  console.log('check', JSON.stringify(json.data?.status || json.error))
  assert.equal(json.data?.status, want)
  await page.locator('.lab-detail .status.' + want).waitFor()
}
let stop, restoreExample
try {
  const db = await replica()
  stop = await start(
    {
      NODE_ENV: 'test',
      MONGODB_URI: db.getUri('apiwatch_ui_test'),
      JWT_SECRET: randomUUID(),
      ENABLE_DEMO: 'true',
      ALLOW_PUBLIC_URLS: 'true',
      APPROVED_ENDPOINTS: 'https://example.com/',
      PORT: 4088,
      DEMO_PORT: 4188,
    },
    () => db.stop(),
  )
  assert.ok(stop, 'The test server could not start.')
  restoreExample = offlineExample()
  await page.goto(url)
  await text('Create account').waitFor()
  await snap('account')
  await axe('account')
  await snap('mobile-account', 390, 844)
  await page.getByLabel('Full name').fill(name)
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await page.keyboard.press('Enter')
  await text('Open Failure Lab').waitFor()
  await snap('empty', 390, 844)
  await snap('start')
  await nav('Quick Check')
  await page.getByRole('button', { name: /Google API Discovery/ }).click()
  await text('Check settings').click()
  await page.getByLabel('Slow above (ms)').fill('1250')
  const quickResponse = page.waitForResponse((r) => r.url() === url + '/api/quick-check')
  await tap('Check health')
  const once = (await (await quickResponse).json()).data
  assert.equal(once.url, example)
  assert.equal(once.existingMonitorId, null)
  assert.equal(once.slowThresholdMs, 1250)
  assert.equal(once.status, 'degraded')
  await text('Degraded').waitFor()
  await snap('quick-check')
  await axe('quick-check')
  await snap('quick-phone', 390, 844)
  await tap('Add to continuous monitoring')
  const modal = page.locator('dialog')
  assert.equal(await modal.getByLabel('Interval (seconds)').inputValue(), '300')
  assert.equal(await modal.getByLabel('Slow above (ms)').inputValue(), '1250')
  assert.equal(
    await modal.locator('code').textContent(),
    'https://discovery.googleapis.com/discovery/v1/apis',
  )
  await tap('Cancel')
  await page.getByLabel('API URL').fill('https://example.com/')
  await page.locator('.quick-result').waitFor({ state: 'hidden' })
  await page.getByLabel('API URL').fill(example)
  await tap('Check health')
  await tap('Add to continuous monitoring')
  await modal.getByLabel('Monitor name').fill('Scheduled example')
  const created = page.waitForResponse(
    (r) => r.url() === url + '/api/monitors' && r.request().method() === 'POST',
  )
  await tap('Start monitoring')
  const saved = (await (await created).json()).data
  assert.equal(saved.endpoint, example)
  assert.equal(saved.interval, 300)
  assert.equal(saved.slowThresholdMs, 1250)
  const history = page.locator('table.history tbody tr')
  await history.getByText('scheduled', { exact: true }).waitFor()
  await history.locator('.status.degraded').waitFor()
  assert.equal(await history.count(), 1)
  await nav('Quick Check')
  await page.getByLabel('API URL').fill(example)
  await tap('Check health')
  const link = page.getByRole('link', { name: 'View existing monitor' })
  assert.equal(await link.getAttribute('href'), '/monitors/' + saved._id)
  await link.click()
  await history.getByText('scheduled', { exact: true }).waitFor()
  assert.equal(await history.count(), 1)
  await tap('Delete Scheduled example')
  await tap('Delete monitor')
  await text('0 of 10 monitors configured').waitFor()
  console.log('Quick Check, save, scheduled history, repeat check and deletion passed')
  await nav('Overview')
  await page.setViewportSize({ width: 1440, height: 900 })
  await text('Open Failure Lab').click()
  await tap('Create lab monitor')
  await page.locator('.lab-detail .status.operational').waitFor()
  await mode('Slow')
  await check('degraded')
  await mode('Server error')
  await check('unstable')
  await check('unstable')
  await check('down')
  await snap('lab')
  await axe('lab')
  await snap('mobile-lab', 390, 844)
  await nav('Incidents')
  await page.locator('summary').first().click()
  await snap('mobile-incident', 390, 844)
  await snap('incident')
  await nav('Failure Lab')
  await mode('Healthy')
  await check('recovering')
  await check('operational')
  await nav('Overview')
  await text('Observed uptime').waitFor()
  await text('Resolved').waitFor()
  await snap('overview')
  await axe('overview')
  await snap('tablet', 768, 1024)
  await snap('phone', 390, 844)
  await page.locator('.mon-row a').first().click()
  await text('Configuration').waitFor()
  await tap('Pause')
  await btn('Resume').waitFor()
  await snap('paused', 390, 844)
  await tap('Edit')
  await page.getByLabel('Monitor name').fill('Checkout health')
  await tap('Save changes')
  await text('Checkout health').first().waitFor()
  await tap('Resume')
  await btn('Pause').waitFor()
  await snap('details')
  await nav('Analytics')
  await tap('1h')
  await text('Period breakdown').waitFor()
  await snap('analytics')
  await snap('small-analytics', 360, 780)
  await nav('Settings')
  await text('Monitoring rules').waitFor()
  await snap('settings', 390, 844)
  await nav('Monitors')
  await tap('Add monitor')
  await snap('add', 390, 844)
  await page.getByLabel('Monitor name').fill('New endpoint')
  await page.locator('dialog').getByText('Add monitor', { exact: true }).last().click()
  await text('New endpoint').waitFor()
  await tap('Delete New endpoint')
  await snap('delete-confirm', 390, 844)
  await tap('Cancel')
  await text('New endpoint').waitFor()
  await nav('Monitors')
  await text('2 of 10 monitors configured').waitFor()
  await snap('delete-list', 390, 844)
  await snap('delete-desktop')
  await tap('Delete New endpoint')
  await tap('Delete monitor')
  await text('1 of 10 monitors configured').waitFor()
  assert.equal(await text('New endpoint').count(), 0)
  await text('Checkout health').first().click()
  await tap('Delete Checkout health')
  await tap('Delete monitor')
  await text('0 of 10 monitors configured').waitFor()
  await tap('Add monitor')
  await page.getByLabel('Monitor name').fill('Archive test')
  await page.locator('dialog').getByText('Add monitor', { exact: true }).last().click()
  await text('Archive test').waitFor()
  await tap('Archive monitor')
  await page.locator('dialog button.danger').click()
  await text('0 of 10 monitors configured').waitFor()
  await nav('Settings')
  await page.locator('main').getByText('Sign out', { exact: true }).click()
  await page.getByLabel('Full name').fill(name)
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await expectError('auth/register', 409, 'Create account', 'An account already uses this email.')
  await tap('Sign in')
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[name=password]').fill(randomUUID())
  await expectError('auth/login', 401, 'Sign in', 'Email or password is incorrect.')
  await page.locator('input[name=password]').fill(password)
  await tap('Sign in')
  await text('System overview').waitFor()
  await nav('Quick Check')
  await page.getByLabel('API URL').fill(example)
  for (const [status, message] of [
    [429, 'Too many requests. Wait a little and try again.'],
    [500, 'Request failed. Please try again.'],
  ]) {
    await page.route(
      '**/api/quick-check',
      (route) => route.fulfill({ status, json: { error: { message } } }),
      { times: 1 },
    )
    await expectError('quick-check', status, 'Check health', message)
  }
  // Let the real authentication middleware reject a request without its session.
  await page.route(
    '**/api/quick-check',
    (route) => route.continue({ headers: { ...route.request().headers(), authorization: undefined } }),
    { times: 1 },
  )
  await expectError('quick-check', 401, 'Check health', 'Your session expired. Sign in to continue.')
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[name=password]').fill(password)
  await tap('Sign in')
  await text('System overview').waitFor()
  await page.reload()
  await text('Create account').waitFor()
  assert.deepEqual(errors, [])
  console.log('E2E passed')
} catch (e) {
  console.error(e, errors)
  await page.screenshot({ path: 'results/failure.png', fullPage: true })
  process.exitCode = 1
} finally {
  await browser.close()
  await stop?.()
  restoreExample?.()
}
