import { expect, test } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const shots = resolve(import.meta.dirname, '../../../artifacts/personal-profile-qa')

async function connect(page: import('@playwright/test').Page) {
  await page.goto('/')
  await page.getByLabel('本地启动令牌').fill('e2e-token')
  await page.getByRole('button', { name: '连接审核空间' }).click()
}

test.beforeAll(() => mkdirSync(shots, { recursive: true }))

test('Personal Profile desktop, empty state, refresh and honest empty state', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 1440, height: 1024 })
  await connect(page)
  await page.getByRole('button', { name: '个人档案', exact: true }).click()
  await expect(page.getByText('档案还是空的')).toBeVisible()
  await expect(page.getByText('暂无可展示的已确认记忆')).toBeVisible()
  await expect(page.locator('.profile-start .primary-action')).toBeVisible()
  await expect(page.locator('.relationship-panel')).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: resolve(shots, 'personal-profile-1440.png'), fullPage: true })

  await page.reload()
  await expect(page.getByRole('heading', { name: '连接你的本地档案' })).toBeVisible()
  expect(page.url()).not.toContain('token=')
  expect(errors).toEqual([])
})

test('Personal Profile narrow layout uses drawer and does not overflow', async ({ page }) => {
  const errors: string[] = []
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', (error) => errors.push(error.message))
  await page.setViewportSize({ width: 390, height: 844 })
  await connect(page)
  await page.getByRole('button', { name: '打开导航' }).click()
  await page.getByRole('button', { name: '个人档案', exact: true }).click()
  await expect(page.getByText('档案还是空的')).toBeVisible()
  await page.waitForTimeout(250)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.screenshot({ path: resolve(shots, 'personal-profile-narrow.png'), fullPage: true })
  expect(errors).toEqual([])
})

test('Profile filters visible sections and does not expose protected content on retry', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1024, height: 768 })
  let mode = 'visible'
  await page.route('**/api/v1/visualization/profile', route => mode === 'error'
    ? route.fulfill({ status: 503, json: { error: { message: 'Unavailable' } } })
    : route.fulfill({ json: { data: {
        protected: mode === 'protected', access: 'private', hasConfirmedMemories: true,
        sections: mode === 'hidden' ? [] : [{ title: '目标', items: ['练习吉他'] }, { title: '习惯', items: ['晚上阅读'] }],
      } } }))
  await connect(page)
  const profile = page.getByRole('button', { name: '个人档案', exact: true })
  await profile.click()
  await expect(page.getByText('练习吉他')).toBeVisible()
  await page.getByLabel('搜索档案内容').fill('阅读')
  await expect(page.getByText('练习吉他')).toHaveCount(0)
  await expect(page.getByText('晚上阅读')).toBeVisible()
  await page.getByLabel('全部分类').selectOption('目标')
  await expect(page.getByText('没有匹配结果')).toBeVisible()
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(page.getByText('练习吉他')).toBeVisible()
  expect(await page.locator('.folio').evaluate(el => getComputedStyle(el).animationName)).toBe('none')
  await page.getByRole('combobox', { name: '语言' }).selectOption('en')
  await expect(page.getByLabel('Search profile')).toBeVisible()
  await expect(page.getByText('Profile entries shown: 2')).toBeVisible()
  await page.screenshot({ path: resolve(shots, 'profile-fixture-en-1024.png') })
  await page.getByRole('combobox', { name: 'Language' }).selectOption('zh-CN')
  mode = 'hidden'
  await page.getByRole('button', { name: '概览', exact: true }).click()
  await profile.click()
  await expect(page.getByText('已有确认记忆，当前没有可展示的档案条目。')).toBeVisible()
  await expect(page.getByText('档案还是空的')).toHaveCount(0)
  mode = 'error'
  await page.getByRole('button', { name: '概览', exact: true }).click()
  await profile.click()
  await expect(page.getByText('档案读取失败')).toBeVisible()
  mode = 'protected'
  await page.getByRole('button', { name: '刷新数据', exact: true }).click()
  await expect(page.locator('.protected')).toContainText('private')
  await expect(page.getByText('练习吉他')).toHaveCount(0)
})
