import { test, expect } from '@playwright/test'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../../server/index.js'
import { connectAgent } from '../helpers/mcp.js'

test('a design written in the browser links to a requirement and a card created over MCP', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'mkanban-specifications-'))
  const agent = await connectAgent(root, 'Mia')
  let server
  try {
    const task = await agent.ok('task_create', { title: 'Export a board' })
    server = await startServer(root, { port: 0 })
    await page.goto('http://127.0.0.1:' + server.port + '/#/records')
    await page.getByRole('link', { name: /SRS.*Software requirements specifications/ }).click()
    await expect(page.getByRole('heading', { name: 'No documents yet' })).toBeVisible()
    const spec = await agent.ok('record_create', { section: 'SRS', title: 'Export must work offline' })
    const requirement = page.getByRole('article', { name: 'SRS-0001' })
    await expect(requirement).toContainText('Export must work offline')

    await page.getByRole('link', { name: /All record sections/ }).click()
    await page.getByRole('link', { name: /SDD.*Software design documents/ }).click()
    await page.getByRole('button', { name: 'New document' }).click()
    await page.getByLabel('Title', { exact: true }).fill('Markdown export format')
    await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('published')
    await page.getByRole('checkbox', { name: /SRS-0001/ }).check()
    await page.getByRole('combobox', { name: 'Project links', exact: true }).selectOption('task:' + task.id)
    await page.getByRole('button', { name: 'Save document' }).click()
    const design = page.getByRole('article', { name: 'SDD-0001' })
    await expect(design).toContainText('Published')
    expect(await agent.ok('record_get', { id: 'SDD-0001' })).toMatchObject({
      section: 'SDD', dependencies: [spec.id], references: ['task:' + task.id], status: 'published'
    })
    await design.getByRole('button', { name: /SRS-0001/ }).click()
    await expect(requirement.getByRole('button', { name: /SDD-0001.*Markdown export format/ })).toBeVisible()
  } finally {
    await page.close()
    await agent.close()
    await server?.close()
    await rm(root, { recursive: true, force: true })
  }
})

test('records library, graph, Gantt and progress stay in sync with an agent', async ({ page }) => {
  const root = await mkdtemp(join(tmpdir(), 'mkanban-project-ui-'))
  const agent = await connectAgent(root, 'Mia')
  let server
  try {
    const task = await agent.ok('task_create', { title: 'Release scheduler', story_points: 8 })
    server = await startServer(root, { port: 0 })
    await page.goto('http://127.0.0.1:' + server.port)
    await page.getByRole('link', { name: 'Records', exact: true }).click()
    await expect(page.getByRole('link', { name: /ADR.*Architecture decisions/ })).toBeVisible()
    await page.getByRole('button', { name: 'New section' }).click()
    await page.getByLabel('Section prefix').fill('RFC')
    await page.getByLabel('Section name').fill('Proposals')
    await page.getByRole('button', { name: 'Save section' }).click()
    await expect(page.getByRole('link', { name: /RFC.*Proposals/ })).toBeVisible()
    await page.getByRole('link', { name: /SAD.*Software architecture/ }).click()
    await page.getByRole('button', { name: 'New document' }).click()
    await page.getByLabel('Title', { exact: true }).fill('System boundary')
    await page
      .getByLabel('Document body (Markdown)')
      .fill('The scheduler uses [[task:' + task.id + '|the release card]].')
    await page.getByRole('combobox', { name: 'Project links', exact: true }).selectOption('task:' + task.id)
    await page.getByRole('button', { name: 'Save document' }).click()
    await expect(page.getByRole('article', { name: 'SAD-0001' })).toContainText('System boundary')
    await expect(page.getByRole('link', { name: 'the release card' })).toHaveAttribute(
      'href',
      '#/network?node=' + encodeURIComponent('task:' + task.id)
    )
    await page.getByRole('link', { name: 'View incoming and outgoing links' }).click()
    const inspector = page
      .getByRole('complementary')
      .filter({ has: page.getByRole('heading', { name: 'Inspect a document' }) })
    await expect(inspector.getByRole('heading', { name: 'System boundary' })).toBeVisible()
    await inspector.getByRole('button', { name: 'Release scheduler' }).click()
    await expect(inspector).toContainText('Referenced by')
    const adr = await agent.ok('record_create', {
      title: 'Local transport',
      status: 'adopted',
      rationale: 'Works offline.',
      references: ['task:' + task.id]
    })
    await expect(inspector.getByRole('button', { name: 'Local transport' })).toBeVisible()
    const downloading = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Export JSON' }).click()
    const file = await downloading
    const graph = JSON.parse(await readFile(await file.path(), 'utf8'))
    expect(graph.edges.some((e) => e.source === 'record:' + adr.id && e.target === 'task:' + task.id)).toBe(
      true
    )
    await inspector.getByRole('button', { name: 'Open task' }).click()
    await page.getByLabel('Start date').fill('2026-10-10')
    await page.getByLabel('Due date').fill('2026-10-12')
    await page.getByRole('combobox', { name: 'Project links', exact: true }).selectOption('record:SAD-0001')
    await page.getByRole('button', { name: 'Save changes' }).click()
    await page.getByRole('link', { name: 'Gantt', exact: true }).click()
    await expect(page.getByRole('row').filter({ hasText: 'Release scheduler' })).toContainText('2026-10-10')
    const scheduled = (await agent.ok('gantt_get')).scheduled[0]
    expect(scheduled.references).toEqual(['record:SAD-0001'])
    await page.getByRole('link', { name: 'Progress', exact: true }).click()
    await page.getByRole('button', { name: 'Story points' }).click()
    await expect(page.getByRole('heading', { name: 'Burn-up' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Burn-down' })).toBeVisible()
    await page.getByText('Daily values', { exact: true }).click()
    await expect(page.locator('tbody tr').last().locator('td')).toHaveText([/^\d{4}-/, '8', '0', '8'])
    await agent.ok('task_move', { id: scheduled.id, revision: scheduled.revision, status: 'done' })
    await expect(page.locator('tbody tr').last().locator('td')).toHaveText([/^\d{4}-/, '8', '8', '0'])
  } finally {
    await page.close()
    await agent.close()
    await server?.close()
    await rm(root, { recursive: true, force: true })
  }
})
