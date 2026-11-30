import { test as base, expect } from '@playwright/test'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { startServer } from '../../server/index.js'

const test = base.extend({
  project: async ({page}, use) => {
    const dir = await mkdtemp(path.join(tmpdir(),'mkanban-browser-'))
    let server = await startServer(dir,{port:0})
    const url = () => 'http://127.0.0.1:' + server.port
    const state = async () => (await page.request.get(url()+'/api/state')).json()
    const create = async (route,data) => {
      const response = await page.request.post(url()+'/api/'+route,{data})
      expect(response.ok()).toBeTruthy()
      return response.json()
    }
    try {
      await page.goto(url())
      await expect(page.getByRole('heading',{name:'Kanban board'})).toBeVisible()
      await use({dir,state,create,async restart() {
        await page.goto('about:blank')
        await server.close()
        server=await startServer(dir,{port:0})
        await page.goto(url())
      }})
    } finally { await page.close(); await server.close(); await rm(dir,{recursive:true,force:true}) }
  }
})

test('create, preview, move and reopen a Markdown task after restart',async ({page,project}) => {
  await page.getByRole('button',{name:'New task',exact:true}).click()
  await page.getByLabel('Title',{exact:true}).fill('Publish the manual')
  await page.getByLabel('Markdown source').fill('## Acceptance Criteria\n\n- [ ] Render documentation')
  await page.getByRole('button',{name:'Preview',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Acceptance Criteria'})).toBeVisible()
  await page.getByRole('button',{name:'Create task',exact:true}).click()
  const card = page.locator('.kb-card').filter({hasText:'Publish the manual'})
  await expect(card).toBeVisible()
  await card.dragTo(page.locator('.kb-dropsite[data-status="todo"]'))
  await expect.poll(async () => (await project.state()).tasks[0].status).toBe('todo')
  await card.click()
  await page.getByRole('button',{name:'Preview',exact:true}).click()
  await page.getByLabel('Task checklist item').check()
  await expect.poll(async () => (await project.state()).tasks[0].progress).toBe(100)
  await project.restart()
  await expect(page.locator('section[data-status="todo"] .kb-card')).toContainText('Publish the manual')
})

test('register an agent, visualize its claim and switch appearance',async ({page,project}) => {
  await page.getByRole('link',{name:'Agents',exact:true}).click()
  await page.getByRole('button',{name:'Add agent'}).click()
  await page.getByLabel('Agent ID').fill('writer')
  await page.getByLabel('Name',{exact:true}).fill('Writer')
  await page.getByRole('button',{name:'Save agent'}).click()
  await expect(page.getByRole('heading',{name:'Writer'})).toBeVisible()
  const task=await project.create('tasks',{title:'Review notes',status:'todo'})
  await project.create('tasks/'+task.id+'/claim',{agent:'writer'})
  await page.getByRole('link',{name:'Kanban',exact:true}).click()
  await expect(page.locator('.kb-card')).toContainText('Claimed')
  await page.getByRole('link',{name:'Settings',exact:true}).click()
  await page.getByLabel('Theme').selectOption('dark')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')
})

test('external changes notify an editor with a dirty draft',async ({page,project}) => {
  const task=await project.create('tasks',{title:'First version'})
  await page.locator('.kb-card').click()
  await page.getByLabel('Title',{exact:true}).fill('Draft title')
  const file=path.join(project.dir,'.kanban','tasks',task.id+'.md')
  const previous=await readFile(file,'utf8')
  await writeFile(file,previous.replace('First version','External edit'))
  await expect(page.getByRole('alert')).toContainText('changed on disk')
  await expect(page.getByLabel('Title',{exact:true})).toHaveValue('Draft title')
  await page.getByRole('button',{name:'Reload external version'}).click()
  await expect(page.getByLabel('Title',{exact:true})).toHaveValue('External edit')
})

test('link tasks, drag a scheduled bar and retain the dependent dates',async ({page,project}) => {
  const first=await project.create('tasks',{title:'Prepare',start_date:'2026-12-01',due_date:'2026-12-04'})
  const second=await project.create('tasks',{title:'Publish',start_date:'2026-12-07',due_date:'2026-12-08'})
  await page.locator('[data-task-id="'+second.id+'"]').click()
  await page.locator('summary').filter({hasText:'Dependencies'}).click()
  await page.getByRole('checkbox',{name:'Prepare'}).check()
  await page.getByRole('button',{name:'Save changes'}).click()
  await expect.poll(async () => (await project.state()).tasks.find(t=>t.id===second.id).dependencies).toEqual([first.id])
  await page.getByRole('link',{name:'Gantt',exact:true}).click()
  await page.getByLabel('Scale').selectOption('Day')
  const bar=page.locator('.bar-wrapper[data-id="'+first.id+'"] .bar').first()
  await expect(bar).toBeVisible()
  await bar.scrollIntoViewIfNeeded()
  const box=await bar.boundingBox()
  const x=box.x+box.width/2, y=box.y+box.height/2
  await page.mouse.move(x,y); await page.mouse.down(); await page.mouse.move(x+82,y,{steps:12}); await page.mouse.up()
  await expect.poll(async () => (await project.state()).tasks.find(t=>t.id===first.id).start_date).not.toBe('2026-12-01')
  expect((await project.state()).tasks.find(t=>t.id===second.id).start_date).toBe('2026-12-07')
})

test('configure a project, create a template and find its task through search',async ({page,project}) => {
  await page.getByRole('link',{name:'Settings',exact:true}).click()
  await page.getByLabel('Project name').fill('Release plan')
  await page.getByRole('button',{name:'Save project'}).click()
  await expect.poll(async () => (await project.state()).board.name).toBe('Release plan')
  await page.getByRole('button',{name:'New template'}).click()
  await page.getByLabel('Template ID').fill('release')
  await page.getByLabel('Default metadata (JSON)').fill('{"type":"chore","priority":"high"}')
  await page.getByLabel('Markdown content').fill('Verify the release manifest.')
  await page.getByRole('button',{name:'Save template'}).click()
  await expect(page.getByText('release.md',{exact:true})).toBeVisible()
  await page.getByRole('link',{name:'Tasks',exact:true}).click()
  await page.getByRole('button',{name:'New task',exact:true}).click()
  await page.getByLabel('Template',{exact:true}).selectOption('feature')
  await page.getByLabel('Template',{exact:true}).selectOption('release')
  await expect(page.getByLabel('Markdown source')).toHaveValue('Verify the release manifest.')
  await page.getByLabel('Title',{exact:true}).fill('Sign off')
  await page.getByRole('button',{name:'Create task'}).click()
  await expect(page.getByRole('button',{name:'Sign off'})).toBeVisible()
  await page.getByLabel('Search tasks').fill('absent term')
  await expect(page.getByText('No matching tasks')).toBeVisible()
  await page.getByLabel('Search tasks').fill('manifest')
  await expect(page.getByRole('button',{name:'Sign off'})).toBeVisible()
  await page.getByRole('link',{name:'Overview',exact:true}).click()
  await expect(page.getByRole('heading',{name:'Project completion'})).toBeVisible()
})
