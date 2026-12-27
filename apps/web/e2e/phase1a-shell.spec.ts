import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const shots = resolve(process.cwd(), '../../artifacts/phase-1a-shell')

async function connect(page: import('@playwright/test').Page) {
  await page.goto('/#/overview')
  await page.getByLabel('本地启动令牌').fill('e2e-token')
  await page.getByRole('button', { name: '连接审核空间' }).click()
  await expect(page.getByRole('heading', { name: '总览', level: 1 })).toBeVisible()
}

test.beforeAll(() => mkdirSync(shots, { recursive: true }))

test('workspace information architecture preserves every primary destination', async ({ page }) => {
  await connect(page)
  const navigation = page.getByRole('navigation', { name: '工作空间功能' })
  await expect(navigation.getByText('工作空间', { exact: true })).toBeVisible()
  await expect(navigation.getByText('系统', { exact: true })).toBeVisible()

  for (const label of ['概览', '记忆', '个人档案', '复盘', '成长', '导入', '隐私与审计', '备份', 'AI 连接']) {
    await expect(navigation.getByRole('button', { name: label, exact: true })).toBeVisible()
  }
  await expect(page.locator('.sidebar-footer').getByRole('button', { name: '设置', exact: true })).toBeVisible()
  await expect(navigation.getByRole('button', { name: '数据', exact: true })).toHaveCount(0)
})

for (const viewport of [
  { name: 'desktop-1440', width: 1440, height: 1000 },
  { name: 'tablet-1024', width: 1024, height: 900 },
  { name: 'mobile-390', width: 390, height: 844 },
]) {
  test(`${viewport.name} shell has no horizontal overflow`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await connect(page)
    await expect(page.locator('.desk-focus .primary-action')).toBeVisible()
    await page.screenshot({ path: resolve(shots, `workspace-${viewport.name}.png`), fullPage: true })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    if (viewport.width < 840) {
      await page.getByRole('button', { name: '打开导航' }).click()
      await expect(page.getByRole('complementary', { name: '主导航' })).toHaveClass(/open/)
      await page.waitForTimeout(300)
    }
    await page.screenshot({ path: resolve(shots, `${viewport.name}-overview.png`), fullPage: true })
  })
}

test.describe('temporary capture data', () => {
  test.afterEach(async ({ request }) => {
    // Restore the shared synthetic Inbox, just like the first-run import spec.
    expect((await request.post('/__e2e/first-run/complete')).ok()).toBeTruthy()
  })
  test('quick note previews locally, saves as a candidate and opens review', async ({ page }) => {
    await connect(page)
    await page.locator('.note-trigger').click()
    const dialog = page.getByRole('dialog', { name: '随手记' })
    await dialog.getByRole('textbox').fill('我喜欢在早晨整理读书笔记。')
    await page.screenshot({ path: resolve(shots, 'quick-note.png') })
    await dialog.getByRole('button', { name: '预览', exact: true }).click()
    await expect(dialog.getByText('确认要导入的条目')).toBeVisible()
    await dialog.getByRole('button', { name: '导入 1 条候选' }).click()
    await expect(dialog.getByText('已导入 1 条候选记忆')).toBeVisible()
    await dialog.getByRole('button', { name: '前往记忆审核' }).click()
    await expect(page.getByRole('complementary', { name: '候选记忆列表' })).toContainText('我喜欢在早晨整理读书笔记。')
  })
})

test('quick note retains the draft if every candidate is skipped at commit', async ({ page }) => {
  await connect(page)
  await page.route('**/api/v1/imports', route => route.fulfill({
    json: { data: { created: [], skipped: [{ type: 'note', subject: '', reason: 'duplicate' }] } },
  }))
  await page.locator('.note-trigger').click()
  const dialog = page.getByRole('dialog', { name: '随手记' })
  const note = '这是一条需要保留的测试笔记。'
  await dialog.getByRole('textbox').fill(note)
  await dialog.getByRole('button', { name: '预览', exact: true }).click()
  await dialog.getByRole('button', { name: '导入 1 条候选' }).click()
  await expect(dialog.getByRole('alert')).toContainText('未创建候选记忆')
  await expect(dialog.getByRole('textbox')).toHaveValue(note)
  page.once('dialog', prompt => prompt.dismiss())
  await dialog.getByRole('button', { name: '关闭随手记' }).click()
  await expect(dialog.getByRole('textbox')).toHaveValue(note)
})

test('compact shell keeps tools accessible and restores drawer focus in Settings', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await connect(page)
  const options = page.getByLabel('工作空间选项')
  await expect(page.getByRole('button', { name: '关闭服务' })).toBeHidden()
  await options.click()
  await expect(page.getByRole('button', { name: '同步候选记忆' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(options).toBeFocused()
  await page.getByRole('button', { name: '打开导航' }).click()
  await page.locator('.settings-link').click()
  await expect(page.getByRole('heading', { name: '设置', level: 1 })).toBeVisible()
  await page.getByRole('button', { name: '打开导航' }).click()
  await expect(page.locator('.settings-link')).toBeFocused()
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.locator('.mobile-menu')).toHaveAttribute('aria-expanded', 'false')
})
