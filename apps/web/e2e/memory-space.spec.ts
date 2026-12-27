import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const shots = resolve(process.cwd(), '../../artifacts/memory-space')

async function openMemory(page: import('@playwright/test').Page) {
  await page.goto('/#/memory-graph')
  await page.getByLabel('本地启动令牌').fill('e2e-token')
  await page.getByRole('button', { name: '连接审核空间' }).click()
  await expect(page.locator('.relationship-proof')).toContainText('明确 tags 关系')
}

test.beforeAll(() => mkdirSync(shots, { recursive: true }))

for (const viewport of [{ name: 'desktop-1440', width: 1440, height: 1000 }, { name: 'mobile-390', width: 390, height: 844 }]) {
  test(`${viewport.name} graph is responsive and evidence-labelled`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openMemory(page)
    await expect(page.locator('.relationship-proof')).toContainText('明确 tags 关系')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.screenshot({ path: resolve(shots, `${viewport.name}-graph.png`), fullPage: true })
  })
}

test('timeline and review remain reachable', async ({ page }) => {
  await openMemory(page)
  await page.getByRole('button', { name: '记忆时间线' }).click()
  await expect(page.getByRole('heading', { name: '你的记忆如何演变' })).toBeVisible()
  await page.getByRole('button', { name: '记忆审核' }).click()
  await expect(page.getByRole('complementary', { name: '候选记忆列表' })).toBeVisible()
})

test('Memory Space follows the English language resource', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('nexora.language', 'en'))
  await page.goto('/#/memory-graph')
  await page.getByLabel('Local startup token').fill('e2e-token')
  await page.getByRole('button', { name: 'Connect', exact: true }).click()
  await expect(page.getByPlaceholder('Search memories or topics')).toBeVisible()
  await expect(page.locator('.relationship-proof')).toContainText('explicit tags only')
  await page.getByRole('button', { name: 'Memory Timeline' }).click()
  await expect(page.getByRole('heading', { name: 'How your memory evolved' })).toBeVisible()
})


test('empty graph search can be reset without losing the session', async ({ page }) => {
  await openMemory(page)
  await page.getByPlaceholder('搜索记忆或主题').fill('nonexistent-synthetic-query-9891')
  await expect(page.getByText('没有匹配的记忆')).toBeVisible()
  await page.getByRole('button', { name: '清除筛选' }).click()
  await expect(page.getByPlaceholder('搜索记忆或主题')).toHaveValue('')
  await expect(page.getByText('没有匹配的记忆')).toHaveCount(0)
})

test('topic focus follows only explicitly supplied tag edges', async ({ page }) => {
  // Controlled graph fixture: an unrelated label containing the same word has no edge.
  await page.route('**/api/v1/visualization/memory-graph*', route => route.fulfill({ json: { data: {
    nodes: [
      { id: 'a', kind: 'memory', label: 'Notebook', status: 'confirmed', tags: ['Garden'] },
      { id: 'b', kind: 'memory', label: 'Garden without a tag', status: 'candidate' },
      { id: 't', kind: 'topic', label: 'Garden', memberCount: 1 },
    ],
    edges: [{ id: 'e', source: 'a', target: 't', kind: 'explicit-tag', evidence: { field: 'tags', value: 'Garden' } }],
    total: 2, truncated: false, relationshipBasis: 'explicit-tags-only',
  } } }))
  await openMemory(page)
  const list = page.locator('.graph-accessible-list')
  await list.locator('summary').click()
  await list.getByRole('button', { name: /^Garden / }).last().click()
  await expect(list.getByText('Garden without a tag')).toHaveCount(0)
  await page.locator('.graph-links button').click()
  await expect(page.locator('.graph-inspector h2')).toHaveText('Notebook')
  await page.getByRole('button', { name: /退出主题聚焦/ }).click()
  await expect(list.getByRole('button', { name: /Garden without a tag/ })).toBeVisible()
})
test('a stale graph link never selects another pending candidate', async ({ page }) => {
  await page.route('**/api/v1/visualization/memory-graph*', route => route.fulfill({ json: { data: {
    nodes: [{ id: 'stale-record', kind: 'memory', label: 'Expired', status: 'candidate', reviewable: true }],
    edges: [], total: 1, truncated: false, relationshipBasis: 'explicit-tags-only',
  } } }))
  await openMemory(page)
  const list = page.locator('.graph-accessible-list')
  await list.locator('summary').click()
  await list.getByRole('button', { name: /Expired/ }).click()
  await page.getByRole('button', { name: '审核候选', exact: true }).click()
  await expect(page.getByText('这条候选已不在待审核队列，请重新选择。')).toBeVisible()
  await expect(page.locator('.candidate-row')).not.toHaveCount(0)
  await expect(page.locator('.inspector-actions')).toHaveCount(0)
  const reload = page.waitForResponse(response => response.url().includes('/memories?status=candidate'))
  await page.getByRole('button', { name: '刷新数据' }).click()
  await reload
  await expect(page.locator('.candidate-row').first()).toBeEnabled()
  await expect(page.locator('.inspector-actions')).toHaveCount(0)
  await page.locator('.candidate-row').first().click()
  await expect(page.locator('.inspector-actions')).toBeVisible()
  await expect(page.locator('.notice.error')).toHaveCount(0)
})
