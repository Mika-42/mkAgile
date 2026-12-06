import { test, expect } from '@playwright/test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startServer } from '../../server/index.js'
import { connectAgent } from '../helpers/mcp.js'

test('people and MCP agents share decision rationales, dependencies and live record history', async ({
  page
}) => {
  const root = await mkdtemp(join(tmpdir(), 'mkanban-records-ui-'))
  const agent = await connectAgent(root, 'Architecture reviewer')
  let server
  try {
    server = await startServer(root, { port: 0 })
    await page.goto('http://127.0.0.1:' + server.port)
    await page.getByRole('link', { name: 'Records', exact: true }).click()
    await page.getByRole('link', {name:/ADR.*Architecture decisions/}).click()
    await expect(page.getByRole('heading', { name: 'No decisions yet' })).toBeVisible()
    await page.getByRole('button', { name: 'New decision' }).click()
    await page.getByLabel('Title', { exact: true }).fill('Store documents locally')
    await page.getByRole('textbox', { name: 'Status rationale' }).fill('Waiting for capacity estimates.')
    await page.getByLabel('Decision notes (Markdown)').fill('## Context\nThe board must work offline.')
    await page.getByRole('button', { name: 'Save decision' }).click()
    const first = page.getByRole('article', { name: 'ADR-0001' })
    await expect(first.getByRole('note')).toContainText('Waiting for capacity estimates.')
    await expect(first.getByRole('heading', { name: 'Context' })).toBeVisible()
    const adr = await agent.ok('record_get', { id: 'ADR-0001' })
    await agent.ok('record_create', {
      title: 'Index by name',
      status: 'adopted',
      rationale: 'Agents can locate boards.',
      dependencies: [adr.id]
    })
    await first.getByRole('button', { name: /ADR-0002.*Index by name/ }).click()
    const second = page.getByRole('article', { name: 'ADR-0002' })
    await expect(second.getByRole('note')).toContainText('Agents can locate boards.')
    await second.getByRole('button', { name: 'Edit decision' }).click()
    await page.getByRole('checkbox', { name: /ADR-0001.*Store documents locally/ }).uncheck()
    await page.getByRole('button', { name: 'Save decision' }).click()
    await expect(second.getByRole('button', { name: /ADR-0001/ })).toHaveCount(0)
    await second.getByRole('button', { name: 'Edit decision' }).click()
    await page.getByRole('checkbox', { name: /ADR-0001.*Store documents locally/ }).check()
    await page.getByRole('button', { name: 'Save decision' }).click()
    await second.getByRole('button', { name: /ADR-0001.*Store documents locally/ }).click()

    await first.getByRole('button', { name: 'Edit decision' }).click()
    await page.getByLabel('Title', { exact: true }).fill('Unsaved draft')
    await agent.ok('record_update', {
      id: adr.id,
      revision: adr.revision,
      status: 'adopted',
      rationale: 'The files fit on disk.'
    })
    await expect(page.getByRole('alert')).toContainText('changed while you were editing')
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Unsaved draft')
    await page.getByRole('button', { name: 'Reload latest version' }).click()
    await page.getByRole('combobox', { name: 'Status', exact: true }).selectOption('rejected')
    await expect(page.getByRole('textbox', { name: 'Status rationale' })).toHaveValue('')
    await page.getByRole('textbox', { name: 'Status rationale' }).fill('The device is shared between users.')
    await page.getByRole('button', { name: 'Save decision' }).click()
    await expect(first.getByRole('note')).toContainText('The device is shared between users.')
    await first.getByText('Decision history', { exact: true }).click()
    const event = first.locator('.activity-entry').filter({ hasText: 'Architecture reviewer' })
    await event.locator('summary').click()
    await expect(
      event.getByRole('row').filter({ has: page.getByRole('rowheader', { name: 'rationale' }) })
    ).toContainText('The files fit on disk.')
    await page.getByLabel('Filter by status').selectOption('rejected')
    await expect(
      page.getByRole('complementary', { name: 'Decision journal' }).getByRole('button')
    ).toHaveCount(1)
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Architecture decisions', exact: true })).toBeVisible()
    await page.getByRole('button', { name: /ADR-0001.*Rejected.*Store documents locally/ }).click()
    await expect(first.getByRole('note')).toContainText('The device is shared between users.')
  } finally {
    await page.close()
    await agent.close()
    await server?.close()
    await rm(root, { recursive: true, force: true })
  }
})
