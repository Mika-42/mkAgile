import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../../server/index.js'
import { createCatalog } from '../../server/catalog.js'
import { connectAgent } from '../helpers/mcp.js'

test('manage projects and boards in one browser and see live MCP edits on the selected board', async ({
  page
}) => {
  const root = await mkdtemp(join(tmpdir(), 'mkanban-projects-browser-'))
  const home = join(root, 'catalog')
  const server = await startServer(null, { port: 0, catalog: createCatalog(home) })
  const agent = await connectAgent(root, 'Mia', { global: true, home })
  const dialog = page.getByRole('dialog')
  const openMenu = async (kind, name, action) => {
    await page.getByRole('button', { name: 'Manage ' + kind + ' ' + name, exact: true }).click()
    await page.getByRole('button', { name: action, exact: true }).click()
  }
  try {
    await page.goto('http://127.0.0.1:' + server.port + '/#/projects')
    await expect(page.getByRole('heading', { name: 'No projects yet' })).toBeVisible()
    await page.getByRole('button', { name: 'New project', exact: true }).click()
    await dialog.getByLabel('Project name').fill('Website')
    await dialog.getByRole('button', { name: 'Create project' }).click()
    await page.setViewportSize({ width: 390, height: 844 })
    await expect(page.getByRole('heading', { name: 'Website' })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.setViewportSize({ width: 1440, height: 960 })
    await page.getByRole('button', { name: 'Add board to Website' }).click()
    await dialog.getByLabel('Board name').fill('Editorial')
    await dialog.getByRole('button', { name: 'Create board' }).click()
    const first = page.getByRole('region', { name: 'Website', exact: true })
    await first.getByRole('link', { name: 'Editorial' }).click()
    const board = (await agent.ok('board_resolve', { reference: 'Editorial' })).board_id
    await expect(page.getByRole('heading', { name: 'Kanban board' })).toBeVisible()
    await agent.ok('task_create', { board_id: board, title: 'Review copy' })
    await expect(page.locator('.kb-card')).toContainText('Review copy')
    expect(new URL(page.url()).port).toBe(String(server.port))
    await page.getByRole('link', { name: 'Projects', exact: true }).click()
    await openMenu('project', 'Website', 'Rename project')
    await dialog.getByLabel('Project name').fill('Publishing')
    await dialog.getByRole('button', { name: 'Save name' }).click()
    await openMenu('board', 'Editorial', 'Rename board')
    await dialog.getByLabel('Board name').fill('Magazine')
    await dialog.getByRole('button', { name: 'Save name' }).click()
    await page.getByRole('searchbox').fill('magazine')
    await expect(
      page.getByRole('region', { name: 'Publishing' }).getByRole('link', { name: 'Magazine' })
    ).toBeVisible()
    await page.getByRole('searchbox').fill('')
    await openMenu('project', 'Publishing', 'Delete project')
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await expect(page.getByRole('heading', { name: 'Publishing' })).toBeVisible()
    await openMenu('project', 'Publishing', 'Delete project')
    await dialog.getByRole('button', { name: 'Delete project' }).click()
    await expect(
      page.getByRole('region', { name: 'Ungrouped boards' }).getByRole('link', { name: 'Magazine' })
    ).toBeVisible()
    await openMenu('board', 'Magazine', 'Archive board')
    await dialog.getByRole('button', { name: 'Archive board' }).click()
    await page.getByText('Archived boards (1)', { exact: true }).click()
    await page.getByRole('button', { name: 'Restore Magazine' }).click()
    await dialog.getByRole('button', { name: 'Restore board' }).click()
    await page.getByText('Project activity', { exact: true }).click()
    await expect(page.getByText(/Publishing.*Project deleted/)).toBeVisible()
    await page.reload()
    await page.getByRole('link', { name: 'Magazine' }).click()
    await expect(page.locator('.kb-card')).toContainText('Review copy')
  } finally {
    await page.close()
    await agent.close()
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
})
