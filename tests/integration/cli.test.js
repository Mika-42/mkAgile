import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { readFile, writeFile } from 'node:fs/promises'
import { expect, test } from 'vitest'
import { testWorkspace } from './workspace.js'

const execute = promisify(execFile)
const command = fileURLToPath(new URL('../../bin/mkanban.js', import.meta.url))

test('one shared DeepSeek skill installation is usable across projects and preserves local edits', async context => {
  const {workspace} = await testWorkspace(context)
  const options = {cwd:workspace, env:{...process.env, DSH_HOME:join(workspace,'harness-home')}}
  const install = () => execute(process.execPath,[command,'skill','install','--json'],options)
  const {path} = JSON.parse((await install()).stdout)
  expect(path).toBe(join(options.env.DSH_HOME,'skills','plan-kanban','SKILL.md'))
  const installed = await readFile(path,'utf8')
  expect(installed).toContain('mcp__mkanban__plan_apply')
  expect(installed).toContain('traceability_get')
  expect(installed).toContain('context_build')
  expect((await install()).stdout).toContain('plan-kanban')
  await writeFile(path,'My customized planning skill')
  await expect(install()).rejects.toMatchObject({stderr:expect.stringContaining('SKILL_EXISTS')})
  expect(await readFile(path,'utf8')).toBe('My customized planning skill')
})

test('the CLI discovers its workspace, coordinates over HTTP and supports JSON and offline reads', async context => {
  const { workspace, start, stop } = await testWorkspace(context)
  const run = (...args) => execute(process.execPath, [command, ...args], { cwd: workspace, timeout: 10000 })
  async function json(...args) {
    const { stdout } = await run(...args, '--json')
    return JSON.parse(stdout)
  }
  await run('init')
  expect((await json('task', 'list')).tasks).toEqual([])
  await expect(run('task', 'create', '--title', 'Offline mutation', '--json')).rejects.toMatchObject({
    code: expect.any(Number), stdout: '', stderr: expect.stringMatching(/server/i)
  })
  const server = await start()
  await json('agent', 'add', '--id', 'worker', '--name', 'Developer')
  const first = await json('task', 'create', '--title', 'Compile')
  await json('task', 'move', first.id, '--status', 'todo')
  await json('task', 'assign', first.id, '--agent', 'worker')
  const { tasks } = await json('task', 'list', '--available', '--agent', 'worker')
  expect(tasks.map(item => item.id)).toContain(first.id)
  const claimed = await json('task', 'claim-next', '--agent', 'worker')
  expect(claimed.id).toBe(first.id)
  expect(claimed.token).toEqual(expect.any(String))
  expect(Date.parse(claimed.expires_at)).toBeGreaterThan(Date.now())
  await json('task', 'submit', first.id, '--agent', 'worker', '--token', claimed.token)
  await json('task', 'approve', first.id)
  await stop(server)
  expect((await json('task', 'show', first.id)).status).toBe('done')
  await json('validate')
}, 30000)
