import {Command, InvalidArgumentError} from 'commander'
import {readFile} from 'node:fs/promises'
import {spawn} from 'node:child_process'
import {userInfo} from 'node:os'
import {workspaceClient} from './client.js'
import {startServer} from '../server/index.js'
import {attribution} from '../server/activity.js'
import {installSkill, skillPath} from './skill.js'
import {createCatalog} from '../server/catalog.js'
import {createManagedBoard, registerBoard} from './boards.js'

function integer(value) {
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new InvalidArgumentError('Expected a nonnegative integer.')
  return Number(value)
}
function find(items, id) {
  const item = items.find(item => item.id === id)
  if (!item) throw Object.assign(new Error('No resource found with ID ' + id), {code: 'NOT_FOUND'})
  return item
}
function openBrowser(url) {
  const [program, ...args] = process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] :
    process.platform === 'darwin' ? ['open', url] : ['xdg-open', url]
  const child = spawn(program, args, {detached: true, stdio: 'ignore'})
  child.once('error', () => process.stderr.write('Open ' + url + ' in your browser.\n'))
  child.once('exit', code => { if (code) process.stderr.write('Open ' + url + ' in your browser.\n') })
  child.unref()
}

export async function main(argv = process.argv) {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  const cli = new Command().name('mkanban').version(pkg.version)
    .description('Local task coordination for people and agents')
    .option('--workspace <directory>', 'coordination workspace', process.cwd())
    .option('--board <name-or-id>', 'select a registered board from any directory')
    .option('--actor <name>', 'identity recorded in workspace history', process.env.MKANBAN_ACTOR)
    .option('--port <port>', 'loopback HTTP port', integer, 7331)
    .option('--no-open', 'skip opening the default browser')
    .option('--json', 'write machine-readable JSON to stdout')
    .showHelpAfterError()
  const identity = () => attribution('cli',cli.opts().actor || userInfo().username)
  const catalog = createCatalog()
  let selectedBoard
  cli.hook('preAction', async () => {
    if (!cli.opts().board) return
    if (cli.getOptionValueSource('workspace') === 'cli') throw new Error('Choose either --board or --workspace.')
    selectedBoard = await catalog.lookup(cli.opts().board)
    cli.setOptionValueWithSource('workspace', selectedBoard.workspace, 'catalog')
  })
  const client = () => workspaceClient(cli.opts().workspace, identity(), selectedBoard?.board_id)
  function output(value) {
    const json = cli.opts().json
    process.stdout.write(JSON.stringify(value, null, json ? 0 : 2) + '\n')
  }
  async function serve(libraryOnly = false) {
    const options = cli.opts()
    let server
    try {
      server = await startServer(libraryOnly ? null : options.workspace, {
        port:options.port, identity:identity(), catalog, expectedBoardId:selectedBoard?.board_id
      })
    } catch (issue) {
      if (libraryOnly && issue.code === 'EADDRINUSE') {
        const base = 'http://127.0.0.1:' + options.port
        const remote = await fetch(base + '/api/library',{signal:AbortSignal.timeout(2000),redirect:'error'})
          .then(r => r.ok ? r.json() : null).catch(() => null)
        if (remote?.catalog_id === catalog.id) {
          const url = base + '/#/projects'
          if (options.json) output({url,reused:true})
          else process.stderr.write('MKanban Projects is available at ' + url + '\n')
          if (options.open) openBrowser(url)
          return
        }
      }
      if (libraryOnly || issue.code !== 'WORKSPACE_OWNED') throw issue
      const current=await client()
      const runtime=await current.storage.readRuntime()
      if (!runtime || !await current.online()) throw issue
      const url='http://127.0.0.1:'+runtime.port
      const {mcp_url} = await current.connectionInfo()
      if (!mcp_url) {
        throw Object.assign(new Error('Restart the older MKanban UI process once to enable its MCP URL.'), {
          code:'COORDINATOR_UPGRADE_REQUIRED'
        })
      }
      if (options.json) output({workspace:current.storage.root, url, mcp_url, reused:true})
      else process.stderr.write('MKanban is already serving this workspace at '+url+'\nMCP '+mcp_url+'\n')
      if (options.open) openBrowser(url)
      return
    }
    const url = 'http://127.0.0.1:' + server.port + (libraryOnly ? '/#/projects' : '')
    if (libraryOnly) {
      if (options.json) output({url})
      else process.stderr.write('MKanban Projects is available at ' + url + '\n')
    } else if (options.json) output({workspace: server.storage.root, url, mcp_url:url+'/mcp'})
    else process.stderr.write('MKanban is serving ' + server.storage.root + ' at ' + url + '\nMCP '+url+'/mcp\n')
    const stop = () => server.close().catch(error => {
      process.stderr.write(error.message + '\n')
      process.exitCode = 1
    })
    process.once('SIGTERM', stop)
    process.once('SIGINT', stop)
    if (options.open) openBrowser(url)
  }
  cli.action(() => serve())
  cli.command('serve').description('Start the local coordination server').action(() => serve())
  cli.command('projects').description('Open the project library from any directory').action(() => serve(true))
  cli.command('init').description('Initialize missing workspace files').action(async () => {
    const {storage, online} = await client()
    if (!await online()) {
      await storage.acquire('init')
      try { await storage.init(identity(),{expectedBoardId:selectedBoard?.board_id}) } finally { await storage.release() }
    }
    await catalog.remember(storage)
    const snapshot = await storage.snapshot()
    if (snapshot.diagnostics.length) {
      output({workspace: storage.root, initialized: false, diagnostics: snapshot.diagnostics})
      process.exitCode = 1
    } else output({workspace: storage.root, initialized: true})
  })
  cli.command('status').description('Summarize the workspace').action(async () => {
    const local = await client()
    const s = await local.state()
    output({workspace: local.storage.root, running: await local.online(), name: s.board?.name, tasks: s.tasks.length,
      available: s.tasks.filter(t => t.available).length, agents: s.agents.length, diagnostics: s.diagnostics.length})
  })
  cli.command('history').description('Read workspace changes in reverse chronological order')
    .option('--type <type>').option('--entity-id <id>').option('--source <source>').option('--by <name>', 'filter by actor')
    .option('--before <sequence>', 'exclusive history cursor', integer).option('--limit <count>', 'page size', integer)
    .option('--calls', 'include read-only tools, failures and no-ops')
    .action(async ({entityId,by,...filters}) => {
      const query={...filters,...(entityId ? {entity_id:entityId}:{}),...(by ? {actor:by}:{})}
      output(await (await client()).history(query))
    })
  cli.command('validate').description('Check workspace files and dependency relationships').action(async () => {
    const state = await (await client()).state()
    const valid = !state.diagnostics.length
    output({valid, diagnostics: state.diagnostics})
    if (!valid) process.exitCode = 1
  })

  const task = cli.command('task').description('Inspect and coordinate tasks')
  task.command('list').option('--available', 'only claimable tasks').option('--status <column>').option('--agent <id>')
    .action(async opts => {
      const s = await (await client()).state(opts.agent)
      output({tasks: s.tasks.filter(t =>
        (!opts.status || t.status === opts.status) && (!opts.available || t.available) &&
        (!opts.agent || (opts.available ? !t.assignee || opts.agent === t.assignee : opts.agent === t.assignee)))})
    })
  task.command('show <id>').action(async id => output(find((await (await client()).state()).tasks, id)))
  task.command('create').requiredOption('--title <text>').option('--status <column>').option('--type <type>')
    .option('--priority <priority>').option('--template <id>').option('--agent <id>').option('--body-file <file>')
    .action(async ({bodyFile, agent, ...opts}) => {
      const body = {...opts, assignee: agent}
      if (bodyFile) body.body = await readFile(bodyFile, 'utf8')
      output(await (await client()).write('tasks', 'POST', body))
    })
  async function modify(id, method, action, input) {
    const local = await client()
    const revision = input.revision || (await local.currentTask(id)).revision
    output(await local.write('tasks/' + encodeURIComponent(id) + action, method, {...input, revision}))
  }
  task.command('move <id>').requiredOption('--status <column>').option('--before <task-id>').option('--revision <hash>')
    .action((id, o) => modify(id, 'POST', '/move', {status: o.status, before_id: o.before, revision: o.revision}))
  task.command('assign <id>').requiredOption('--agent <id>').option('--revision <hash>')
    .action((id, o) => modify(id, 'PATCH', '', {assignee: o.agent, revision: o.revision}))
  task.command('edit <id>').description('Replace task Markdown using the revision originally read')
    .requiredOption('--body-file <path>').requiredOption('--revision <hash>').option('--token <token>').option('--agent <id>')
    .action(async (id, o) => modify(id, 'PATCH', '', {body: await readFile(o.bodyFile, 'utf8'), revision: o.revision, token: o.token, agent: o.agent}))
  task.command('delete <id>').option('--revision <hash>').action((id, o) => modify(id, 'DELETE', '', o))
  for (const action of ['claim', 'claim-next', 'renew', 'release', 'submit', 'block', 'review', 'approve', 'reject', 'recover', 'resolve']) {
    const operation = task.command(action + (action === 'claim-next' ? '' : ' <id>'))
    if (['claim', 'claim-next'].includes(action)) operation.requiredOption('--agent <id>')
    if (['renew', 'release', 'submit', 'block'].includes(action)) operation.requiredOption('--token <token>').option('--agent <id>')
    if (['block', 'review', 'reject'].includes(action)) operation.requiredOption('--reason <reason>')
    if (action === 'submit') operation.option('--notes <text>').option('--test-results <text>')
    operation.action(async (...args) => {
      const options = operation.opts()
      const input = {...options}
      if (options.testResults) {
        input.test_results = options.testResults
        delete input.testResults
      }
      const local = await client()
      const id = action === 'claim-next' ? null : args[0]
      if (action === 'renew' && !input.agent) input.agent = (await local.currentTask(id)).claim?.agent_id
      const route = id ? 'tasks/' + encodeURIComponent(id) + '/' + action : 'tasks/claim-next'
      output(await local.write(route, 'POST', input))
    })
  }

  const agent = cli.command('agent').description('Manage logical workers')
  agent.command('list').action(async () => output({agents: (await (await client()).state()).agents}))
  agent.command('show <id>').action(async id => output(find((await (await client()).state()).agents, id)))
  agent.command('status <id>').action(async id => {
    const s = await (await client()).state(id)
    const worker = find(s.agents, id)
    const tasks = s.tasks.filter(t => t.assignee === id)
    const kind = t => s.board.columns.find(c => c.id === t.status)?.kind
    const done = tasks.filter(t => kind(t) === 'completed')
    const points = items => items.reduce((total, t) => total + (t.story_points || 0), 0)
    output({agent: worker, assigned: tasks.length, active_claims: s.tasks.filter(t => t.claim?.agent_id === id && !t.expired).length,
      blocked: tasks.filter(t => t.blocked).length, review: tasks.filter(t => kind(t) === 'review').length,
      completed: done.length, story_points: points(tasks), completed_story_points: points(done)})
  })
  agent.command('add').requiredOption('--id <id>').requiredOption('--name <name>').option('--description <text>')
    .option('--color <hex>').option('--skills <comma-separated>').option('--max-concurrent-tasks <count>', '', integer)
    .action(async ({skills, maxConcurrentTasks, ...opts}) => output(await (await client()).write('agents', 'POST', {
      ...opts, skills: skills?.split(',').map(s => s.trim()), max_concurrent_tasks: maxConcurrentTasks
    })))
  const boards = cli.command('board').description('Discover and manage the local board catalog')
  boards.command('list [query]').description('Find registered boards by name or ID')
    .action(async query => output({boards:await catalog.list(query)}))
  boards.command('create <name>').description('Find or create a named board in the local catalog')
    .action(async name => output(await createManagedBoard(catalog,name,identity())))
  boards.command('register [directory]').description('Register an existing Markdown board in place')
    .action(async directory => output(await registerBoard(catalog,directory ?? cli.opts().workspace,identity())))
  cli.command('mcp').description('Expose the board catalog and workspace tools over MCP')
    .option('--http', 'serve Streamable HTTP on loopback (default port 7332)')
    .action(async ({http}) => {
      const pinned = cli.getOptionValueSource('workspace') !== 'default'
      const options = {
        workspace:pinned ? cli.opts().workspace : undefined, expectedBoardId:selectedBoard?.board_id,
        version:pkg.version, actor:cli.opts().actor, catalog
      }
      if (!http) {
        const {serveMcp} = await import('./mcp.js')
        return serveMcp(options)
      }
      const {startMcpHttp} = await import('../server/mcp-http.js')
      const port = cli.getOptionValueSource('port') === 'cli' ? cli.opts().port : 7332
      const listener = await startMcpHttp(options,port)
      const mcp_url = 'http://127.0.0.1:'+listener.port+'/mcp'
      if (cli.opts().json) output({mcp_url, transport:'streamable-http'})
      else process.stderr.write('MKanban MCP is listening at '+mcp_url+'\n')
      const stop = () => listener.close().catch(issue => {
        process.stderr.write(issue.message+'\n')
        process.exitCode=1
      })
      process.once('SIGINT',stop)
      process.once('SIGTERM',stop)
    })
  function showSkill(path) {
    if (cli.opts().json) output({path})
    else process.stdout.write(path + '\n')
  }
  const skill = cli.command('skill').description('Locate or install the planning skill').action(() => showSkill(skillPath))
  skill.command('install').description('Install /plan-kanban for all DeepSeek Harness projects')
    .option('--directory <path>', 'install into another skill root')
    .action(async ({directory}) => showSkill(await installSkill(directory)))
  await cli.parseAsync(argv)
}
