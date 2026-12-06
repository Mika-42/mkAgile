import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCatalog } from '../../server/catalog.js'
import { startServer } from '../../server/index.js'
import { connectAgent } from '../helpers/mcp.js'

test('an operator records a risk and follows an agent change through ALM views', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'alm-browser-'))
  const server = await startServer(root, { port: 0 }),
    agent = await connectAgent(root, 'Designer')
  try {
    await page.goto('http://127.0.0.1:' + server.port + '/#/records')
    await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption('Project Management')
    await page.getByRole('link', { name: /RISK.*Risk register/ }).click()
    await page.getByRole('button', { name: 'New document' }).click()
    await page.getByLabel('Title', { exact: true }).fill('Delivery delay')
    await page.getByLabel('Likelihood', { exact: true }).fill('4')
    await page.getByLabel('Severity', { exact: true }).fill('5')
    await page.getByRole('button', { name: 'Save document' }).click()
    await expect(page.getByRole('article', { name: 'RISK-0001' })).toContainText('Delivery delay')
    await page.getByRole('link', { name: 'Lifecycle', exact: true }).click()
    await page.getByRole('button', { name: 'Risk register', exact: true }).click()
    await expect(page.getByRole('row').filter({ hasText: 'Delivery delay' })).toContainText('20')
    const req = await agent.ok('record_create', { section: 'REQ', title: 'Export offline' })
    await agent.ok('task_create', {
      title: 'Stream Markdown',
      relations: [{ type: 'implements', target: 'record:' + req.id }]
    })
    await page.getByRole('button', { name: 'Traceability', exact: true }).click()
    await expect(page.getByRole('row').filter({ hasText: 'Export offline' })).toContainText('task:TASK-')
    await page.getByRole('button', { name: 'Impact analysis', exact: true }).click()
    await page.getByRole('combobox', { name: 'Changed element' }).selectOption('record:' + req.id)
    await expect(page.getByRole('row').filter({ hasText: 'Stream Markdown' })).toContainText('implements')
    await page.getByRole('button', { name: 'Document control', exact: true }).click()
    await page.getByLabel('Baseline name').fill('Release review')
    await page.getByRole('button', { name: 'Capture baseline' }).click()
    await expect(page.getByRole('article', { name: 'BASE-0001' })).toContainText('Release review')
    expect((await agent.ok('record_get', { id: 'BASE-0001' })).pins.length).toBe(3)
  } finally {
    await page.close()
    await agent.close()
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('a consuming board receives a newly shared standard and its next revision live', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'alm-standard-browser-')),
    home = join(root, 'catalog')
  const agent = await connectAgent(root, 'Standards editor', { global: true, home })
  let server
  try {
    const source = await agent.ok('board_create', { name: 'Standards library' }),
      consumer = await agent.ok('board_create', { name: 'Consumer' })
    server = await startServer(consumer.workspace, { port: 0, catalog: createCatalog(home) })
    await page.goto('http://127.0.0.1:' + server.port + '/#/lifecycle?view=standards')
    await expect(page.getByText('No entries yet.')).toBeVisible()
    const standard = await agent.ok('record_create', {
      board_id: source.board_id,
      section: 'SOP',
      title: 'Review policy',
      body: 'Initial policy'
    })
    await agent.ok('standard_share', { board_id: source.board_id, id: standard.id })
    const row = page.getByRole('row').filter({ hasText: 'Review policy' })
    await expect(row).toContainText('Initial policy')
    await agent.ok('record_update', {
      board_id: source.board_id,
      id: standard.id,
      revision: standard.revision,
      body: 'Revised policy'
    })
    await expect(row).toContainText('Revised policy')
  } finally {
    await page.close()
    await agent.close()
    await server?.close()
    await rm(root, { recursive: true, force: true })
  }
})
