import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { vaultHint } from './vaultHints'
import { formatDate, translate } from './i18n'

// 每个测试后卸载上一棵组件树：否则残留实例会在后续测试里继续响应未完成的
// promise，造成状态污染与随机的 act(...) 警告（同一输入下时过时不过）。
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  window.history.replaceState(null, '', '/')
})
beforeEach(() => {
  window.history.replaceState(null, '', '/#/memory-review')
  localStorage.removeItem('nexora.onboarding.step')
  localStorage.removeItem('nexora.onboarding.step.v2')
  localStorage.removeItem('nexora.onboarding.usage')
  localStorage.removeItem('nexora.onboarding.github-backup')
  localStorage.removeItem('nexora.onboarding.topic')
  localStorage.removeItem('nexora.onboarding.vault-id')
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
})

const memory = {
  id: 'mem-20261102-12345678', status: 'candidate', type: 'preference', subject: '回答风格', sourceAgent: 'test-agent',
  created: '2026-11-02T10:00:00+00:00', updated: '2026-11-02T10:00:00+00:00', visibility: 'private', aiAccess: 'summary-only', tags: [], content: '回答先给结论。', revision: 'a'.repeat(64),
}
const stats = { candidateMemories: 1, pendingReview: 1, confirmedMemories: 0 }
// 已使用过的 Vault（档案/记忆非全空），用于跳过一次性首次启动向导的场景。
const usedStats = { candidateMemories: 1, pendingReview: 1, confirmedMemories: 1 }
const securityOverview = {
  diagnostics: { localService: 'ok', vault: 'ready', mcp: 'not-configured', authorizedClients: 0, recentDenied: 0, audit: { status: 'missing', events: 0, lastHash: '' } },
  scopes: ['profile:read', 'memory:search'],
}
const emptyAudit = { items: [], page: 1, pageSize: 25, total: 0, integrity: { status: 'missing', events: 0 } }

function response(data: unknown, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } }))
}

/**
 * 按请求路径分发响应的 mock。
 *
 * 用 `mockImplementationOnce` 链式 mock 时，App 在 useEffect 里触发的后台请求
 * 可能插进链中间，导致后续请求拿到错位的响应——这是既有的 flaky 来源
 * （HEAD 上同样可复现）。按路径分发后，请求顺序不再影响结果。
 *
 * 同一路径需要按调用次序返回不同数据时，把值写成函数：它会收到该路径的调用序号。
 */
function mockApi(routes: Record<string, unknown>) {
  routes = {
    '/api/v1/overview': { profile: { access: 'summary-only', protected: false, sections: [] }, memory: usedStats, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 1, vault: 'ready', initialized: true },
    '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
    ...routes,
  }
  const calls: string[] = []
  const seen: Record<string, number> = {}
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
    calls.push(path)
    const keys = Object.keys(routes)
    // 精确匹配优先；否则用前缀匹配，但必须能区分 /memories 与 /memories/{id}。
    const key = keys.find((candidate) => path === candidate)
      ?? keys.find((candidate) => path.startsWith(candidate) && !keys.some((other) => other !== candidate && other.startsWith(candidate)))
    if (!key) return response({ error: { code: 'NOT_MOCKED', message: `未预置的请求：${path}`, details: {} }, requestId: 'unmocked' }, 404)
    const value = routes[key]
    const index = (seen[key] = (seen[key] ?? 0) + 1) - 1
    const body = typeof value === 'function' ? (value as (index: number) => unknown)(index) : value
    // 值本身是一个 Promise 时直接返回它，用于构造「延迟解析」的请求。
    if (body instanceof Promise) return body as Promise<Response>
    // 需要模拟失败响应时，把值写成 { error, status }。
    if (body && typeof body === 'object' && 'error' in body && 'status' in body) {
      return response({ error: (body as { error: unknown }).error, requestId: 'mock-error' }, (body as { status: number }).status)
    }
    return response({ data: body, meta: { requestId: 'mock' } })
  })
  return { spy, calls }
}

async function connect(expected = '回答风格') {
  fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'test-token' } })
  fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))
  await screen.findAllByText(expected)
}

describe('review workspace', () => {
  it('keeps the token gate open after an invalid token and allows retry', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(() => response({ error: { code: 'UNAUTHORIZED', message: 'bad token', details: {} }, requestId: '1' }, 401))
    render(<App />)
    fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'wrong' } })
    fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))
    await screen.findByText('启动令牌无效，请检查后重新输入。')
    expect(screen.getByRole('button', { name: '连接审核空间' })).toBeInTheDocument()
  })

  it('advances inside the source filter only after a successful human decision', async () => {
    const middle = { ...memory, id: 'mem-20261102-22222222', subject: '第二条' }
    const last = { ...memory, id: 'mem-20261102-33333333', subject: '第三条' }
    const outside = { ...memory, id: 'mem-20261102-44444444', sourceAgent: 'other', subject: '其他来源' }
    let items = [memory, middle, outside, last]
    mockApi({
      '/api/v1/memories': () => items,
      '/api/v1/memory-stats': stats,
      [`/api/v1/memories/${middle.id}/confirm`]: () => {
        items = items.filter(item => item.id !== middle.id)
        return { id: middle.id, action: 'confirm', status: 'completed' }
      },
    })
    render(<App />)
    await connect()
    fireEvent.change(screen.getByLabelText('按来源筛选'), { target: { value: memory.sourceAgent } })
    fireEvent.click(screen.getByRole('button', { name: /下一条/ }))
    expect(screen.getByRole('heading', { name: middle.subject })).toBeVisible()
    vi.mocked(window.confirm).mockReturnValueOnce(false)
    fireEvent.click(screen.getByRole('button', { name: '确认记忆' }))
    expect(screen.getByRole('heading', { name: middle.subject })).toBeVisible()
    fireEvent.click(screen.getByRole('button', { name: '确认记忆' }))
    expect(await screen.findByRole('heading', { name: last.subject })).toBeVisible()
    expect(screen.queryByText(outside.subject)).not.toBeInTheDocument()
  })

  it('loads, edits, confirms and removes a candidate', async () => {
    let confirmed = false
    mockApi({
      // 保存修改后列表仍在（内容已更新）；确认之后才移除。
      '/api/v1/memories': () => (confirmed ? [] : [memory]),
      '/api/v1/memory-stats': (index: number) => (index === 0 ? stats : { ...stats, candidateMemories: 0, pendingReview: 0, confirmedMemories: 1 }),
      '/api/v1/memories/mem-20261102-12345678': () => ({ ...memory, content: '更新内容', revision: 'b'.repeat(64) }),
      '/api/v1/memories/mem-20261102-12345678/confirm': () => {
        confirmed = true
        return { id: memory.id, action: 'confirm', status: 'completed' }
      },
    })

    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '编辑' }))
    fireEvent.change(screen.getByLabelText('记忆内容'), { target: { value: '更新内容' } })
    fireEvent.click(screen.getByRole('button', { name: '保存修改' }))
    await screen.findByText('修改已保存。')
    fireEvent.click(screen.getByRole('button', { name: '确认记忆' }))
    await screen.findByText('记忆已确认。')
    await screen.findByText('暂时没有候选记忆')
    expect(window.confirm).toHaveBeenCalled()
  })

  it('sends a rejection reason and supports disconnect', async () => {
    let rejected = false
    const { spy } = mockApi({
      '/api/v1/memories': () => (rejected ? [] : [memory]),
      '/api/v1/memory-stats': (index: number) => (index === 0 ? stats : { ...stats, candidateMemories: 0, pendingReview: 0 }),
      '/api/v1/memories/mem-20261102-12345678/reject': () => {
        rejected = true
        return { id: memory.id, action: 'reject', status: 'completed' }
      },
    })
    render(<App />)
    await connect()
    fireEvent.change(screen.getByLabelText('拒绝原因（可选）'), { target: { value: '不是长期信息' } })
    fireEvent.click(screen.getByRole('button', { name: '拒绝' }))
    await screen.findByText('候选记忆已拒绝。')
    // 拒绝原因必须随请求体提交（按端点路由后不再依赖调用顺序）。
    const rejectCall = spy.mock.calls.find(([, init]) => String(init?.method ?? 'GET').toUpperCase() === 'POST')
    expect(JSON.stringify(rejectCall?.[1]?.body)).toContain('不是长期信息')
    fireEvent.click(screen.getByLabelText('工作空间选项'))
    fireEvent.click(screen.getByRole('button', { name: '断开连接' }))
    expect(screen.getByRole('button', { name: '连接审核空间' })).toBeInTheDocument()
  })

  it('shows a refreshable conflict message for 409', async () => {
    mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/memories/mem-20261102-12345678/confirm': { error: { code: 'REVISION_CONFLICT', message: 'stale', details: {} }, status: 409 },
    })

    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '确认记忆' }))
    await waitFor(() => expect(screen.getByText(/刚刚被其他入口修改/)).toBeInTheDocument())
    expect(screen.getByRole('button', { name: '刷新数据' })).toBeInTheDocument()
  })

  it('consumes a launcher token from the fragment and closes the local service', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/overview': { profile: { access: 'summary-only', protected: false, sections: [] }, memory: stats, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 1, vault: 'ready', initialized: true },
      '/api/v1/visualization/timeline': [],
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/backups': { currentRevision: 'r1', backups: [] },
      '/api/v1/shutdown': { status: 'shutting-down' },
    })
    window.history.replaceState(null, '', '/#token=launcher-token')

    render(<App />)
    await screen.findByText('最近的记忆变化')
    expect(window.location.hash).toBe('#/overview')
    fireEvent.click(screen.getByLabelText('工作空间选项'))
    fireEvent.click(screen.getByRole('button', { name: '关闭服务' }))
    await screen.findByRole('heading', { name: '本地服务已关闭' })
    expect(calls).toContain('/api/v1/shutdown')
  })

  it('shows privacy-trimmed visualization pages on demand', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/visualization/profile': { access: 'allowed', protected: false, sections: [{ title: 'Stable preferences', items: ['先给结论'] }] },
      '/api/v1/visualization/memory-graph': { nodes: [{ id: memory.id, kind: 'memory', label: memory.subject, status: memory.status, reviewable: true }], edges: [], total: 1, truncated: false, relationshipBasis: 'explicit-tags-only' },
      '/api/v1/visualization/memory-events': { items: [{ eventId: 'e1', memoryId: memory.id, timestamp: memory.updated, eventType: 'memory.candidate_created', result: 'allowed', origin: 'audit', subject: memory.subject, status: memory.status, type: memory.type, sourceAgent: memory.sourceAgent }], total: 1, integrity: { status: 'verified', events: 1 } },
      '/api/v1/security/overview': securityOverview,
      '/api/v1/security/clients': [],
      '/api/v1/security/audit-events': emptyAudit,
      '/api/v1/visualization/human3': { disclaimer: '仅用于自我反思，不是医学或心理诊断。', dimensions: ['mind', 'body', 'spirit', 'vocation'], points: [] },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '个人档案' }))
    await screen.findByText('先给结论')
    expect(screen.getByText('确认边界已启用')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '知识图谱' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '记忆' }))
    await waitFor(() => expect(document.querySelector('.relationship-proof')).toHaveTextContent('明确 tags 关系'))
    fireEvent.click(screen.getByRole('button', { name: '记忆时间线' }))
    await screen.findByRole('heading', { name: '你的记忆如何演变' })
    await waitFor(() => expect(calls).toContain('/api/v1/visualization/memory-events'))
    fireEvent.click(screen.getByRole('button', { name: '隐私与审计' }))
    await screen.findByRole('heading', { name: 'Security Center' })
    expect(screen.getAllByText('尚无审计记录').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: '成长' }))
    fireEvent.click(screen.getByRole('button', { name: 'Human 3.0趋势' }))
    await screen.findByText('还没有已确认的复盘')
    // 断言实际访问过的端点，而不是请求总数——请求数依赖 useEffect 的时序顺序。
    expect(calls).toEqual(expect.arrayContaining([
      '/api/v1/visualization/profile',
      '/api/v1/visualization/memory-events',
      '/api/v1/security/overview',
      '/api/v1/visualization/human3',
    ]))
  })

  it('shows the monthly trend view with an honest empty state', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/monthly-reflections': { currentMonth: '2026-11', reflections: [] },
      '/api/v1/visualization/monthly': { disclaimer: '月度复盘仅用于自我反思，不推断成长分数。', dimensions: [{ key: 'mind', title: 'MIND — 认知与思维' }, { key: 'body', title: 'BODY — 身体与精力' }, { key: 'spirit', title: 'SPIRIT — 意义与关系' }, { key: 'vocation', title: 'VOCATION — 工作与创造' }], points: [] },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '复盘' }))
    fireEvent.click(screen.getByRole('button', { name: '月度趋势' }))
    await screen.findByText('还没有已确认的月度复盘')
    expect(calls).toContain('/api/v1/visualization/monthly')
  })

  it('renders the Human 3.0 growth dashboard', async () => {
    mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/growth/dimensions': { disclaimer: '仅用于自我反思。', dimensions: [] },
      '/api/v1/growth/assessments': { currentMonth: '2026-11', assessments: [] },
      '/api/v1/growth/timeline': { disclaimer: '仅用于自我反思。', months: [] },
      '/api/v1/growth/associations': [],
      '/api/v1/growth/goals': [],
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '成长' }))
    await screen.findByText('Personal Growth Intelligence')
  })

  it('renders the overview page from the navigation', async () => {
    mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/overview': { profile: { access: 'summary-only', protected: false, sections: [] }, memory: stats, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 0, vault: 'ready', initialized: true },
      '/api/v1/visualization/timeline': [],
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/backups': { currentRevision: 'r1', backups: [] },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '概览' }))
    await screen.findByText('最近的记忆变化')
    // 首页回答四个问题：当前 Vault、最近记忆、最值得处理的事、真实系统状态。
    expect(screen.getByText('当前 Vault')).toBeInTheDocument()
    expect(screen.getByText('最近的记忆变化')).toBeInTheDocument()
    expect(screen.getByText('系统状态')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '个人档案' })).toBeInTheDocument()
    expect(screen.getByText('进入档案')).toBeInTheDocument()
  })

  it('renders an honest empty profile without inventing relationships', async () => {
    mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': usedStats,
      '/api/v1/visualization/profile': { access: 'allowed', protected: false, sections: [], hasConfirmedMemories: false },
    })
    render(<App />)
    await connect('暂时没有候选记忆')
    fireEvent.click(screen.getByRole('button', { name: '个人档案' }))
    await screen.findByText('档案还是空的')
    expect(screen.getByText('暂无可展示的已确认记忆')).toBeInTheDocument()
    expect(screen.queryByText(/已确认记忆 \([1-9]/)).not.toBeInTheDocument()
  })

  it('does not render a stale visualization response after reconnecting', async () => {
    let resolveOld!: (value: Response) => void
    const oldPrivacy = new Promise<Response>((resolve) => { resolveOld = resolve })
    mockApi({
      // 首次连接有候选记忆；断开重连后列表为空，用于验证旧请求结果不会泄漏。
      '/api/v1/memories': (index: number) => (index === 0 ? [memory] : []),
      '/api/v1/memory-stats': (index: number) => (index === 0 ? stats : { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 }),
      // 首次进入隐私审计的请求被挂起，断开连接后若仍被渲染即为泄漏。
      '/api/v1/security/overview': () => oldPrivacy,
      '/api/v1/security/clients': [],
      '/api/v1/security/audit-events': emptyAudit,
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '隐私与审计' }))
    fireEvent.click(screen.getByLabelText('工作空间选项'))
    fireEvent.click(screen.getByRole('button', { name: '断开连接' }))
    fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'new-token' } })
    fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))
    await screen.findByText('暂时没有候选记忆')
    resolveOld(new Response(JSON.stringify({ data: securityOverview, meta: { requestId: '2' } }), { status: 200, headers: { 'Content-Type': 'application/json' } }))
    await Promise.resolve()
    expect(screen.queryByRole('heading', { name: 'Security Center' })).not.toBeInTheDocument()
    expect(screen.getByText('暂时没有候选记忆')).toBeInTheDocument()
  })

  it('keeps conversational onboarding out of the daily workspace navigation', async () => {
    mockApi({ '/api/v1/memories': [], '/api/v1/memory-stats': usedStats })
    render(<App />)
    await connect('暂时没有候选记忆')
    expect(screen.queryByRole('button', { name: '对话式引导' })).not.toBeInTheDocument()
  })

  it('collects operational settings and keeps the concept map available', async () => {
    mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false, watched: true },
      '/api/v1/backups': { currentRevision: 'r1', backups: [] },
      '/api/v1/providers/adapters': { providers: {}, defaultBaseUrls: {}, configured: [] },
      '/api/v1/github/status': { configured: false, sessionActive: false, connected: false, repository: '', visibilityVerified: '', remoteName: '', remoteHost: '', lastVerifiedAt: '' },
      '/api/v1/security/overview': securityOverview,
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    await screen.findByText('外观与语言')
    expect(screen.getByText('关于 NEXORA')).toBeInTheDocument()
    expect(screen.getByText('v1.0.4')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '打开概念地图' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('这些东西怎么连在一起')).toBeInTheDocument()
    expect(within(dialog).getByText(/Vault 是唯一事实源/)).toBeInTheDocument()
    expect(within(dialog).getByText('AI 连接 ≠ 授权记录')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭概念地图' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('creates a persistent monthly reflection draft', async () => {
    const reflection = {
      id: 'mr-2026-11-1234abcd', month: '2026-11', status: 'draft', dimensions: { mind: '', body: '', spirit: '', vocation: '' },
      events: [], summary: '', summarySource: '', goals: [], completedDimensions: 0, readyToConfirm: false, revision: 'a'.repeat(64), updated: '2026-11-03T10:00:00Z',
    }
    mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': usedStats,
      '/api/v1/monthly-reflections': (index: number) => (index === 0 ? { currentMonth: '2026-11', reflections: [] } : reflection),
    })
    render(<App />)
    await connect('暂时没有候选记忆')
    fireEvent.click(screen.getByRole('button', { name: '复盘' }))
    const create = await screen.findAllByRole('button', { name: /创建 2026-11 复盘/ })
    fireEvent.click(create[0])
    await screen.findByText('本月复盘草稿已创建并保存在本地。')
    expect(screen.getByText('继续整理这个月')).toBeInTheDocument()
  })

  it('keeps formal monthly confirmation disabled until four dimensions and summary exist', async () => {
    const reflection = {
      id: 'mr-2026-11-1234abcd', month: '2026-11', status: 'draft', dimensions: { mind: '事实', body: '', spirit: '', vocation: '' },
      events: [], summary: '', summarySource: '', goals: [], completedDimensions: 1, readyToConfirm: false, revision: 'a'.repeat(64), updated: '2026-11-03T10:00:00Z',
    }
    mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': usedStats,
      '/api/v1/monthly-reflections': { currentMonth: '2026-11', reflections: [reflection] },
    })
    render(<App />)
    await connect('暂时没有候选记忆')
    fireEvent.click(screen.getByRole('button', { name: '复盘' }))
    const confirm = await screen.findByRole('button', { name: '确认正式复盘' })
    expect(confirm).toBeDisabled()
    expect(screen.getByText(/不会自动评分或生成成长标签/)).toBeInTheDocument()
  })

  it('shows the first-run wizard instead of the full menu for an untouched vault', async () => {
    const { spy, calls } = mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 },
      '/api/v1/overview': { profile: { access: 'allowed', protected: false, sections: [] }, memory: { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 }, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 0, vault: 'ready', initialized: false },
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/initialized': { initialized: true },
      '/api/v1/onboarding': { topics: [{ key: 'identity', title: '称呼与基本偏好', prompt: '我应该怎么称呼你？', status: 'available' }], nextTopic: 'identity', completed: false, notice: '回答只会保存为候选记忆。' },
    })
    render(<App />)
    fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'test-token' } })
    fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))

    // 首次启动进入分步引导，不展示完整功能菜单。
    await screen.findByRole('heading', { name: '欢迎来到 NEXORA' })
    expect(screen.queryByRole('button', { name: '成长仪表盘' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('NEXORA 首次启动')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /开始使用/ }))
    expect(screen.getByRole('heading', { name: '创建或连接个人空间' })).toBeInTheDocument()
    // 第三步是可跳过的真实导入流程，随后说明本地优先的数据归属与使用方式。
    fireEvent.click(screen.getByRole('button', { name: /继续使用此 Vault/ }))
    expect(screen.getByRole('heading', { name: '导入你的第一份知识' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '暂时跳过导入' }))
    expect(screen.getByText(/可选编辑同一份 Markdown 数据/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /同时使用 Obsidian/ }))
    // 第五步创建第一条候选记忆。
    fireEvent.click(screen.getByRole('button', { name: /我明白了，继续/ }))
    await screen.findByText('我应该怎么称呼你？')
    expect(screen.queryByRole('button', { name: '成长仪表盘' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '暂时结束建档，进入审核' }))
    await screen.findByText('当前没有待审核记忆')
    fireEvent.click(screen.getByRole('button', { name: /继续/ }))
    await screen.findByRole('heading', { name: '你的个人空间已经准备好' })
    fireEvent.click(screen.getByRole('button', { name: /进入 NEXORA/ }))
    await waitFor(() => expect(screen.queryByLabelText('NEXORA 首次启动')).not.toBeInTheDocument())
    expect(calls).toContain('/api/v1/initialized')
    expect(spy).toHaveBeenCalled()
  })

  it('resumes the first-run wizard from the last interrupted step', async () => {
    localStorage.setItem('nexora.onboarding.step.v2', 'conversation')
    mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 },
      '/api/v1/overview': { profile: { access: 'allowed', protected: false, sections: [] }, memory: { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 }, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 0, vault: 'ready', initialized: false },
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/initialized': { initialized: true },
      '/api/v1/onboarding': { topics: [], nextTopic: null, completed: true, notice: '' },
    })
    render(<App />)
    fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'test-token' } })
    fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))
    await screen.findByRole('heading', { name: '让 NEXORA 逐步了解你' })
    expect(screen.getByText(/已恢复到你上次中断的位置/)).toBeInTheDocument()
    expect(screen.getByText('你可以稍后继续完善档案')).toBeInTheDocument()
  })

  it('does not restore onboarding progress that belongs to another Vault', async () => {
    localStorage.setItem('nexora.onboarding.step.v2', 'complete')
    localStorage.setItem('nexora.onboarding.vault-id', 'vault-a')
    mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 },
      '/api/v1/overview': { profile: { access: 'allowed', protected: false, sections: [] }, memory: { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 }, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 0, vault: 'ready', initialized: false },
      '/api/v1/vault': { vaultId: 'vault-b', displayName: '新的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
    })
    render(<App />)
    fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'test-token' } })
    fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))
    await screen.findByRole('heading', { name: '欢迎来到 NEXORA' })
    expect(window.location.hash).toBe('#/onboarding/welcome')
    expect(screen.queryByRole('heading', { name: '你的个人空间已经准备好' })).not.toBeInTheDocument()
  })

  it('imports candidates inside first-run before continuing to control choices', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 },
      '/api/v1/overview': { profile: { access: 'allowed', protected: false, sections: [] }, memory: { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 }, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 0, vault: 'ready', initialized: false },
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/imports/preview': { items: [{ index: 0, type: 'note', subject: '项目', content: '本地优先。', preview: '本地优先。', status: 'ready', reason: '' }], summary: { total: 1, ready: 1, duplicate: 0, invalid: 0 } },
      '/api/v1/imports': { created: [{ id: 'import-1', type: 'note', subject: '项目' }], skipped: [] },
    })
    render(<App />)
    fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'test-token' } })
    fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))
    await screen.findByRole('button', { name: /开始使用/ })
    fireEvent.click(screen.getByRole('button', { name: /开始使用/ }))
    fireEvent.click(screen.getByRole('button', { name: /继续使用此 Vault/ }))
    fireEvent.change(screen.getByLabelText('导入内容'), { target: { value: '本地优先。' } })
    fireEvent.click(screen.getByRole('button', { name: '预览' }))
    await screen.findByText('确认要导入的条目')
    fireEvent.click(screen.getByRole('button', { name: /导入 1 条候选/ }))
    await screen.findByText('已导入 1 条候选记忆')
    fireEvent.click(screen.getByRole('button', { name: '继续首次设置' }))
    expect(screen.getByRole('heading', { name: '你的数据，你的选择' })).toBeInTheDocument()
    expect(calls).toContain('/api/v1/imports/preview')
    expect(calls).toContain('/api/v1/imports')
  })

  it('shows the GitHub onboarding page and its token-safety boundary', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/github/status': { configured: false, sessionActive: false, connected: false, repository: '', visibilityVerified: '', remoteName: '', remoteHost: '', lastVerifiedAt: '' },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '备份' }))
    fireEvent.click(screen.getByRole('button', { name: 'GitHub 备份' }))
    await screen.findByText('当前状态')
    expect(screen.getByText(/不保存 token/)).toBeInTheDocument()
    expect(calls).toContain('/api/v1/github/status')
  })

  it('shows the provider authorization module and its empty state', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/providers': { providers: [], pending: [], scopes: { 'reflection:summary': ['dimension', 'summary'] } },
      '/api/v1/providers/audit': { integrity: { status: 'verified', events: 0, lastHash: '' }, items: [] },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: 'AI 连接' }))
    fireEvent.click(screen.getByRole('button', { name: 'AI Provider' }))
    await screen.findByText('已授权 Provider')
    expect(screen.getByText(/还没有授权任何 Provider/)).toBeInTheDocument()
    expect(calls).toContain('/api/v1/providers')
  })

  it('surfaces external edits with a non-blocking refresh banner', async () => {
    mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/vault/events': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r2', externalChange: true, watched: true, events: [{ revision: 'r2', detectedAt: '2026-11-09T12:00:00Z' }] },
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r2', externalChange: true },
    })
    render(<App />)
    await connect()
    await screen.findByText(/检测到外部修改/)
    fireEvent.click(screen.getByRole('button', { name: '稍后处理' }))
    expect(screen.queryByText(/检测到外部修改/)).not.toBeInTheDocument()
  })

  it('previews and imports candidate memories without confirming them', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/imports/preview': {
        items: [
          { index: 0, type: 'preference', subject: '回答风格', content: '回答先给结论。', preview: '回答先给结论。', status: 'ready', reason: '' },
          { index: 1, type: 'note', subject: '项目背景', content: '本地优先。', preview: '本地优先。', status: 'duplicate', reason: '与现有记忆内容重复' },
        ],
        summary: { total: 2, ready: 1, duplicate: 1, invalid: 0 },
      },
      '/api/v1/imports': { created: [{ id: 'mem-import-1', type: 'preference', subject: '回答风格' }], skipped: [] },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '备份' }))
    fireEvent.click(screen.getByRole('button', { name: '导入' }))
    fireEvent.change(screen.getByLabelText('导入内容'), { target: { value: '---\ntype: preference\n---\n回答先给结论。' } })
    fireEvent.click(screen.getByRole('button', { name: '预览' }))
    await screen.findByText('确认要导入的条目')
    expect(screen.getByText('与现有记忆内容重复')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /导入 1 条候选/ }))
    await screen.findByText('已导入 1 条候选记忆')
    expect(calls).toContain('/api/v1/imports/preview')
    expect(calls).toContain('/api/v1/imports')
  })

  it('shows a unified local backup and Git commit timeline', async () => {
    mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/backups': { currentRevision: 'r1', backups: [{ id: 'bk-1', created: '2026-11-09T10:00:00Z', schemaVersion: 1, fileCount: 12, sizeBytes: 2048, integrity: 'verified', managed: true }] },
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/vaults': [],
      '/api/v1/git/status': { configured: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, dirty: [], unmerged: [] },
      '/api/v1/git/history': { branch: 'main', commits: [{ id: 'abc12345', created: '2026-11-09T09:00:00Z', subject: 'chore: update', author: 'A' }] },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '备份' }))
    fireEvent.click(screen.getByRole('button', { name: '备份与恢复' }))
    await screen.findByRole('heading', { name: '版本历史' })
    expect(screen.getByText('chore: update')).toBeInTheDocument()
    expect(screen.getByText(/本地备份/)).toBeInTheDocument()
  })

  it('previews pending Git changes and blocks commit on sensitive files', async () => {
    mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/backups': { currentRevision: 'r1', backups: [] },
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/vaults': [],
      '/api/v1/git/status': { configured: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, dirty: ['30 Memory/Inbox/new-note.md'], unmerged: [] },
      '/api/v1/git/history': { branch: 'main', commits: [] },
      '/api/v1/git/changes': { changes: [{ path: '30 Memory/Inbox/new-note.md', status: 'untracked', code: '??' }], sensitive: [{ path: 'id_rsa', reason: 'sensitive file name' }], unmerged: [], can_commit: false },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '备份' }))
    fireEvent.click(screen.getByRole('button', { name: '备份与恢复' }))
    await screen.findByRole('button', { name: '预览变更' })
    fireEvent.click(screen.getByRole('button', { name: '预览变更' }))
    await waitFor(() => expect(screen.getByText('检测到疑似敏感文件，已禁止提交')).toBeInTheDocument())
    expect(screen.getByText('id_rsa')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Commit' })).toBeDisabled()
  })

  it('lists registered vaults in the first-run wizard and connects by id', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 },
      '/api/v1/overview': { profile: { access: 'allowed', protected: false, sections: [] }, memory: { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 }, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 0, vault: 'ready', initialized: false },
      '/api/v1/vault': { vaultId: 'vault_current', displayName: '当前空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/vaults': [
        { vaultId: 'vault_current', displayName: '当前空间', available: true, lastOpenedAt: '2026-11-09T00:00:00Z' },
        { vaultId: 'vault_other', displayName: '旧空间', available: true, lastOpenedAt: '2026-11-08T00:00:00Z' },
      ],
      '/api/v1/vaults/connect': { status: 'restarting', vaultId: 'vault_other' },
      '/api/v1/initialized': { initialized: true },
      '/api/v1/onboarding': { topics: [], nextTopic: null, completed: true, notice: '' },
    })
    render(<App />)
    fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'test-token' } })
    fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))
    await screen.findByRole('heading', { name: '欢迎来到 NEXORA' })
    fireEvent.click(screen.getByRole('button', { name: /开始使用/ }))
    await screen.findByText('最近使用')
    expect(screen.getAllByText('当前空间').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: /旧空间/ }))
    await waitFor(() => expect(calls).toContain('/api/v1/vaults/connect'))
  })

  it('restores the Vault from a Git commit with a safety backup', async () => {
    const { calls } = mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/backups': { currentRevision: 'r1', backups: [] },
      '/api/v1/vault': { vaultId: 'v1', displayName: '我的个人空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/vaults': [],
      '/api/v1/git/status': { configured: true, branch: 'main', upstream: 'origin/main', ahead: 0, behind: 0, dirty: [], unmerged: [] },
      '/api/v1/git/history': { branch: 'main', commits: [{ id: 'abc1234567890', created: '2026-11-09T09:00:00Z', subject: 'chore: update', author: 'A' }] },
      '/api/v1/git/restore': { restoredCommit: 'abc1234567890', safetyBackup: { id: 'bk-safety', created: '2026-11-09T10:00:00Z', schemaVersion: 1, fileCount: 10, sizeBytes: 1024, integrity: 'verified', managed: true }, currentRevision: 'r2' },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: '备份' }))
    fireEvent.click(screen.getByRole('button', { name: '备份与恢复' }))
    await screen.findByRole('button', { name: '恢复到此提交' })
    fireEvent.click(screen.getByRole('button', { name: '恢复到此提交' }))
    await screen.findByText(/已恢复到提交/)
    expect(calls).toContain('/api/v1/git/restore')
  })

  it('recommends a default directory, browses, and forgets a registered vault', async () => {
    mockApi({
      '/api/v1/memories': [],
      '/api/v1/memory-stats': { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 },
      '/api/v1/overview': { profile: { access: 'allowed', protected: false, sections: [] }, memory: { candidateMemories: 0, pendingReview: 0, confirmedMemories: 0 }, clients: { total: 0, active: [] }, recentAccess: [], growth: { latestMonth: null }, pending: 0, vault: 'ready', initialized: false },
      '/api/v1/vault': { vaultId: 'vault_current', displayName: '当前空间', schemaVersion: 1, revision: 'r1', externalChange: false },
      '/api/v1/vaults': [
        { vaultId: 'vault_current', displayName: '当前空间', available: true, lastOpenedAt: '2026-11-09T00:00:00Z' },
        { vaultId: 'vault_old', displayName: '旧空间', available: true, lastOpenedAt: '2026-11-08T00:00:00Z' },
      ],
      '/api/v1/vaults/default-path': { path: 'C:\\Users\\test\\Nexora\\vault' },
      '/api/v1/vaults/browse': { path: 'D:\\Picked\\vault' },
      '/api/v1/vaults/vault_old': { vaultId: 'vault_old', forgotten: true },
      '/api/v1/initialized': { initialized: true },
      '/api/v1/onboarding': { topics: [], nextTopic: null, completed: true, notice: '' },
    })
    render(<App />)
    fireEvent.change(screen.getByLabelText('本地启动令牌'), { target: { value: 'test-token' } })
    fireEvent.click(screen.getByRole('button', { name: '连接审核空间' }))
    await screen.findByRole('heading', { name: '欢迎来到 NEXORA' })
    fireEvent.click(screen.getByRole('button', { name: /开始使用/ }))
    fireEvent.click(screen.getByRole('button', { name: /创建新的 Vault/ }))
    await waitFor(() => expect(screen.getByLabelText('Vault 路径')).toHaveValue('C:\\Users\\test\\Nexora\\vault/my-ai-profile'))

    fireEvent.click(screen.getByRole('button', { name: '使用推荐位置' }))
    expect(screen.getByLabelText('Vault 路径')).toHaveValue('C:\\Users\\test\\Nexora\\vault/my-ai-profile')

    fireEvent.click(screen.getByRole('button', { name: '选择位置' }))
    await waitFor(() => expect(screen.getByLabelText('Vault 路径')).toHaveValue('D:\\Picked\\vault'))

    fireEvent.click(screen.getByRole('button', { name: '忘记个人空间 vault_old' }))
    await waitFor(() => expect(screen.queryByText('旧空间')).not.toBeInTheDocument())
  })

  it('configures a connector and calls an approved provider', async () => {
    mockApi({
      '/api/v1/memories': [memory],
      '/api/v1/memory-stats': stats,
      '/api/v1/providers': { providers: [], pending: [], scopes: { 'reflection:summary': ['dimension', 'summary'] } },
      '/api/v1/providers/adapters': (index: number) => ({
        providers: { 'local-openai': 'OpenAI-compatible local endpoint' },
        defaultBaseUrls: {},
        configured: index >= 1 ? [{ provider: 'local-openai', baseUrl: 'http://127.0.0.1:8080/v1', model: 'test-model', hasApiKey: true, timeout: 30 }] : [],
      }),
      '/api/v1/providers/audit': { integrity: { status: 'verified', events: 0, lastHash: '' }, items: [] },
      '/api/v1/providers/configure': { provider: 'local-openai', baseUrl: 'http://127.0.0.1:8080/v1', model: 'test-model', hasApiKey: true, timeout: 30 },
      '/api/v1/providers/preview': { requestId: 'req-1', provider: 'local-openai', scope: 'reflection:summary', preview: { summary: 'x' }, droppedFields: ['secret'], preparedAt: '2026-11-09T12:00:00Z', status: 'pending' },
      '/api/v1/providers/calls': { requestId: 'req-1', provider: 'local-openai', scope: 'reflection:summary', decision: 'approved', payload: { summary: 'x' }, droppedFields: [], decidedAt: '2026-11-09T12:00:00Z' },
      '/api/v1/providers/call': { ok: true, text: 'pong', model: 'test-model', usage: { total_tokens: 5 }, latencyMs: 3 },
    })
    render(<App />)
    await connect()
    fireEvent.click(screen.getByRole('button', { name: 'AI 连接' }))
    fireEvent.click(screen.getByRole('button', { name: 'AI Provider' }))
    await screen.findByText('连接器')
    fireEvent.change(screen.getByLabelText('连接器 Base URL'), { target: { value: 'http://127.0.0.1:8080/v1' } })
    fireEvent.change(screen.getByLabelText('连接器 Model'), { target: { value: 'test-model' } })
    fireEvent.click(screen.getByRole('button', { name: '配置连接器' }))
    await screen.findByText(/连接器已配置/)
    fireEvent.change(screen.getByLabelText('预览 Provider'), { target: { value: 'local-openai' } })
    fireEvent.change(screen.getByLabelText('预览 Scope'), { target: { value: 'reflection:summary' } })
    fireEvent.click(screen.getByRole('button', { name: '生成最小化预览' }))
    await screen.findByText('PENDING APPROVAL')
    fireEvent.click(screen.getByRole('button', { name: '批准' }))
    await screen.findByText('已批准的调用')
    fireEvent.click(screen.getByRole('button', { name: '调用 Provider' }))
    await screen.findByText(/pong/)
  })
})

describe('vault hints', () => {
  it('maps technical vault errors to actionable guidance', () => {
    expect(vaultHint('目标目录非空：D:/foo')).toContain('空文件夹')
    expect(vaultHint('Vault 结构不完整：AGENTS.md')).toContain('必要文件')
    expect(vaultHint('私人Vault与公共框架仓库不能相互包含')).toContain('独立')
    expect(vaultHint('未知错误')).toBe('未知错误')
  })
})

describe('i18n', () => {
  it('translates keys and falls back to the key itself', () => {
    expect(translate('nav.overview', 'en')).toBe('Overview')
    expect(translate('nav.overview', 'zh-CN')).toBe('概览')
    expect(translate('memory.graph.search', 'en')).toBe('Search memories or topics')
    expect(translate('memory.graph.search', 'zh-CN')).toBe('搜索记忆或主题')
    expect(translate('memory.timeline.title', 'en')).toBe('How your memory evolved')
    expect(translate('memory.timeline.title', 'zh-CN')).toBe('你的记忆如何演变')
    expect(translate('missing.key', 'en')).toBe('missing.key')
  })
  it('formats dates per locale', () => {
    expect(formatDate('en', '2026-11-09T10:00:00Z')).toContain('2026')
    expect(formatDate('zh-CN', '2026-11-09T10:00:00Z')).toContain('2026')
    expect(formatDate('en', 'not-a-date')).toBe('not-a-date')
  })
  it('localizes page content, not only the shell', () => {
    expect(translate('overview.welcome', 'en')).toBe('Welcome back to your space')
    expect(translate('overview.welcome', 'zh-CN')).toBe('欢迎回到你的个人空间')
    expect(translate('monthly.heading', 'en')).not.toContain('复盘')
    expect(translate('backup.heading', 'en')).not.toContain('备份')
    expect(translate('review.headingNote', 'en')).not.toContain('候选记忆')
  })
})
