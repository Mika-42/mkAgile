import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { startServer } from '../../server/index.js'
import { createCatalog } from '../../server/catalog.js'
import { connectAgent } from '../helpers/mcp.js'

test('plan before opening the UI, follow MCP changes live and inspect their history on the task', async ({
  page
}) => {
  const root = await mkdtemp(path.join(tmpdir(), 'mkanban-live-history-'))
  const home = path.join(root, 'data')
  const agent = await connectAgent(root, 'DeepSeek test client', {global:true, home})
  let server
  try {
    const board = await agent.ok('board_create', {name:'Manual', as_actor:'Planner'})
    const onBoard = (tool, args) => agent.ok(tool, {...args, board_id:board.board_id})
    await onBoard('plan_apply', {
      plan_id: 'manual',
      as_actor: 'Planner',
      tasks: [
        { key: 'draft', title: 'Draft the manual', body: '## Acceptance Criteria\n- [ ] Verify installation' }
      ]
    })
    server = await startServer(board.workspace, { port: 0, catalog:createCatalog(home) })
    await page.goto('http://127.0.0.1:' + server.port)
    await expect(page.locator('.kb-card').filter({ hasText: 'Draft the manual' })).toBeVisible()
    const task = await onBoard('task_create', {
      title: 'Original heading',
      status: 'todo',
      as_actor: 'Writer'
    })
    const card = page.locator('.kb-card[data-task-id="' + task.id + '"]')
    await expect(card).toBeVisible()
    await onBoard('task_update', {
      id: task.id,
      revision: task.revision,
      title: 'Edited live',
      as_actor: 'Writer'
    })
    await expect(card).toContainText('Edited live')
    await card.click()
    await page.getByText('Task history', { exact: true }).click()
    const modalHistory = page
      .getByRole('dialog')
      .locator('.activity-entry')
      .filter({ hasText: 'task_update' })
    await modalHistory.locator('summary').click()
    const change = modalHistory
      .getByRole('row')
      .filter({ has: page.getByRole('rowheader', { name: 'title', exact: true }) })
    await expect(change).toContainText('Original heading')
    await expect(change).toContainText('Edited live')
    await expect(modalHistory.locator('.byline')).toContainText('Writer')
    await page.getByRole('button', { name: 'Close editor' }).click()
    await page.getByRole('link', { name: 'History', exact: true }).click()
    await page.getByLabel('Actor', { exact: true }).fill('Supervisor')
    await expect(page.getByText('No matching activity.')).toBeVisible()
    await onBoard('column_create', { id: 'shipped', name: 'Shipped', as_actor: 'Supervisor' })
    const entry = page.locator('.activity-entry').filter({ hasText: 'Created column · Shipped' })
    await expect(entry).toBeVisible()
    await entry.locator('summary').click()
    await expect(entry.getByText('board.json', { exact: true })).toBeVisible()
    await page.getByLabel('Include reads and attempts').check()
    await onBoard('task_get', { id: task.id, as_actor: 'Supervisor' })
    await expect(page.locator('.activity-entry').filter({ hasText: 'task_get' })).toBeVisible()
  } finally {
    await page.close()
    await agent.close()
    await server?.close()
    await rm(root, { recursive: true, force: true })
  }
})
