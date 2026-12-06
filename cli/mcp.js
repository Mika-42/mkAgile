import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  McpError,
  ErrorCode
} from '@modelcontextprotocol/sdk/types.js'
import { z } from 'zod'
import { realpath, readFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { isAbsolute } from 'node:path'
import { workspaceTools, find, id } from '../server/mcp-tools.js'
import { attribution } from '../server/activity.js'
import { withMcpWorkspace } from './mcp-workspace.js'
import { workspaceClient } from './client.js'
import { skillPath } from './skill.js'
import { agentInstructions } from '../server/filesystem/defaults.js'
import { createCatalog, normalizeBoardName } from '../server/catalog.js'
import { projectNetwork } from '../server/project-network.js'
import { scheduleFor } from '../shared/schedule.js'
import { sectionsFor } from '../shared/records.js'
import { openStorage } from '../server/storage.js'
import { authenticate } from '../server/alm-control.js'
import { error } from '../server/filesystem/metadata.js'
import { createManagedBoard, createProjectBoard } from './boards.js'

export async function createBoardMcp({
  workspace,
  expectedBoardId,
  version,
  actor,
  catalog = createCatalog(),
  local,
  catalogOnly = false
}) {
  version ??= JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')).version
  const pinnedRoot = workspace ? await realpath(workspace) : null
  const selectionInstructions = pinnedRoot
    ? 'This connection is pinned to one board. Confirm its name and board_id with workspace_status. Use the global mkanban mcp connection for other boards.'
    : 'Use project_list to discover projects and their boards. Supply project_id to board_list or board_resolve to narrow the search. Use board_create to create a named board. Pass its board_id on every task, plan and history call. Confirm the target with workspace_status.'
  const instructions =
    selectionInstructions +
    ' MCP works with the UI closed. Discover enabled lifecycle modules and record fields with alm_catalog. Use traceability_get, impact_analyze and context_build for related work, project_graph for Markdown links, and gantt_get or progress_get for scheduling and progress. Use a stable as_actor for attribution. Claim before implementation and submit for review.'
  const session = randomUUID()
  const server = new McpServer({ name: 'mkanban', version }, { instructions, capabilities: { tools: {} } })

  async function selectTarget(directory, boardId, optional = false) {
    if (directory !== undefined && boardId !== undefined)
      throw error(400, 'CONFLICTING_SELECTORS', 'Choose board_id or project_dir for this call.')
    if (directory !== undefined && (typeof directory !== 'string' || !isAbsolute(directory))) {
      throw error(400, 'INVALID_PROJECT_DIR', 'project_dir must be an absolute local project directory.')
    }
    if (pinnedRoot) {
      if (directory !== undefined && (await realpath(directory)) !== pinnedRoot)
        throw error(409, 'WORKSPACE_MISMATCH', 'This connection is pinned to one workspace.')
      if (
        boardId !== undefined &&
        boardId !== (expectedBoardId ?? (await (await openStorage(pinnedRoot)).readBoardId()))
      ) {
        throw error(409, 'BOARD_MISMATCH', 'This connection is pinned to another board.')
      }
      return { root: pinnedRoot, expectedBoardId: expectedBoardId ?? boardId, selection: 'pinned' }
    }
    if (boardId !== undefined) {
      const board = await catalog.lookup(boardId, true)
      return { root: board.workspace, expectedBoardId: board.board_id, selection: 'board_id' }
    }
    if (catalogOnly && directory !== undefined)
      throw error(400, 'BOARD_REQUIRED', 'Use a registered board_id on the global HTTP endpoint.')
    const requested = directory === undefined ? undefined : await realpath(directory)
    const { roots } =
      !catalogOnly && server.server.getClientCapabilities()?.roots
        ? await server.server.listRoots()
        : { roots: [] }
    if (!roots.length) {
      if (requested) return { root: requested, selection: 'project_dir' }
      if (optional) return null
      throw error(
        400,
        'BOARD_REQUIRED',
        'Use board_list or board_create and pass board_id. No project was selected by the host.'
      )
    }
    const localRoots = roots.filter((root) => root.uri.startsWith('file:'))
    if (requested) {
      for (const root of localRoots) {
        const canonical = await realpath(fileURLToPath(root.uri)).catch(() => undefined)
        if (canonical === requested) return { root: requested, selection: 'project_dir' }
      }
      throw Object.assign(new Error('Choose a project_dir listed in the MCP host roots.'), {
        code: 'WORKSPACE_MISMATCH'
      })
    }
    if (roots.length === 1 && localRoots.length === 1) {
      try {
        const storage = await openStorage(fileURLToPath(localRoots[0].uri))
        await storage.readBoardName()
        return { root: storage.root, selection: 'host_root' }
      } catch (issue) {
        if (issue.code !== 'ENOENT') throw issue
        if (optional) return null
        throw error(
          400,
          'BOARD_REQUIRED',
          'This host root has no board. Select a registered board or create a named one.'
        )
      }
    }
    if (optional) return null
    throw Object.assign(
      new Error('Choose one local project with project_dir or open one root in the host.'),
      { code: 'WORKSPACE_AMBIGUOUS' }
    )
  }
  const identity = (asActor) =>
    attribution('mcp', asActor || actor || server.server.getClientVersion()?.name, session)
  async function listBoards(query = '', projectId) {
    if (!pinnedRoot) return catalog.list(query,undefined,projectId)
    const storage = local?.storage ?? (await openStorage(pinnedRoot))
    await storage.assertBoardId(expectedBoardId)
    const [board_id, name] = await Promise.all([
      storage.readBoardId(),
      storage.readBoardName().catch(() => '')
    ])
    const term = normalizeBoardName(query)
    return board_id && (normalizeBoardName(name).includes(term) || board_id.includes(term))
      ? [{ board_id, name, workspace: pinnedRoot, available: true }]
      : []
  }

  const projectId = z.string().regex(/^project-[0-9a-f-]{36}$/)
  const scope = pinnedRoot ? {} : {project_id:projectId.nullable().optional()}
  const actorField = workspaceTools.get('workspace_status').schema.shape.as_actor
  const catalogTools = new Map([
    [
      'board_list',
      {
        description:
          'List registered boards or search their names. Returns stable board_id values, names, locations and availability without opening a board.',
        schema: z.strictObject({ query: z.string().optional(), ...scope }),
        readOnly: true,
        run: async (args) => ({ boards: await listBoards(args.query,args.project_id) })
      }
    ],
    [
      'board_resolve',
      {
        description:
          'Find a board by exact name or ID. Pass the returned board_id on subsequent calls. Ambiguous names return candidates.',
        schema: z.strictObject({ reference: z.string().min(1), ...scope }),
        readOnly: true,
        run: async ({ reference, project_id }) => {
          if (!pinnedRoot) return catalog.lookup(reference,false,project_id)
          const [board] = await listBoards()
          if (
            board &&
            [board.board_id, normalizeBoardName(board.name)].includes(normalizeBoardName(reference))
          )
            return board
          throw error(404, 'BOARD_NOT_FOUND', 'This board is outside the pinned connection.')
        }
      }
    ]
  ])
  if (!pinnedRoot) {
    catalogTools.set('board_create', {
      description:
        'Find or create a named board. New boards use the local central store. Returns a stable board_id. No project directory or UI needed.',
      schema: z.strictObject({
        name: z.string().trim().min(1).max(150),
        ...scope, as_actor:actorField
      }),
      readOnly: false,
      run: args => args.project_id === undefined ? createManagedBoard(catalog,args.name,identity(args.as_actor))
        : createProjectBoard(catalog,args.name,args.project_id,identity(args.as_actor))
    })
    catalogTools.set('portfolio_get',{description:'Read progress, risks, releases and depends-on relationships across registered projects.',schema:z.strictObject({}),readOnly:true,run:() => catalog.portfolio()})
    catalogTools.set('project_configure',{description:'Set project-wide module switches and prerequisite project IDs.',schema:z.strictObject({project_id:id,modules:z.record(z.string(),z.boolean()).optional(),dependencies:z.array(id).optional(),as_actor:actorField}),readOnly:false,run:({project_id,as_actor,...fields}) => catalog.configureProject(project_id,fields,identity(as_actor))})
    catalogTools.set('project_list',{description:'List projects and their boards, including ungrouped, archived and unavailable boards.',schema:z.strictObject({}),readOnly:true,run:() => catalog.library()})
    catalogTools.set('project_history',{description:'Read the project directory activity, including project names, board membership, archiving and restoration.',
      schema:z.strictObject({before:z.number().int().positive().optional(),limit:z.number().int().min(1).max(100).optional()}),readOnly:true,run:args => catalog.history(args)})
    for (const [action,description,fields] of [
      ['create','Create a project to group boards.',{name:z.string().min(1)}],
      ['update','Rename a project while retaining all board IDs.',{project_id:projectId,name:z.string().min(1)}],
      ['delete','Delete a project and return its boards to Ungrouped. Their files and history are retained.',{project_id:projectId}]
    ]) {
      catalogTools.set('project_' + action,{description,schema:z.strictObject({...fields,as_actor:actorField}),readOnly:false,
        run:args => catalog.editProject(action,args.project_id,args.name,identity(args.as_actor))})
    }
    for (const [name,description,fields,changes] of [
      ['board_set_project','Move a board into a project. Pass null to ungroup it.',{project_id:projectId.nullable()},args => ({project_id:args.project_id})],
      ['board_archive','Archive a board from the active catalog, retaining its Markdown and history.',{},() => ({archived:true})],
      ['board_restore','Restore an archived board to the active catalog.',{},() => ({archived:false})]
    ]) {
      catalogTools.set(name,{description,schema:z.strictObject({board_id:id,...fields,as_actor:actorField}),readOnly:false,
        run:args => catalog.arrangeBoard(args.board_id,changes(args),identity(args.as_actor))})
    }
  }

  for (const [name,tool] of catalogTools) if (!tool.readOnly || name==='portfolio_get') {
    tool.schema=tool.schema.extend({catalog_credential:z.string().max(256).optional().describe('Manager credential for protected catalog operations.')})
  }
  const tools = Array.from([...catalogTools, ...workspaceTools], ([name, tool]) => ({
    name,
    description: tool.description,
    inputSchema: z.toJSONSchema(
      (catalogOnly || local) && workspaceTools.has(name)
        ? tool.schema.omit({ project_dir: true })
        : tool.schema,
      { target: 'draft-7', io: 'input' }
    ),
    annotations: {
      readOnlyHint: tool.readOnly,
      destructiveHint: !tool.readOnly,
      openWorldHint: false
    }
  }))
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools }))
  // Validate tool arguments inside the workspace journal so rejected calls are traceable too.
  server.server.setRequestHandler(
    CallToolRequestSchema,
    async ({ params: { name, arguments: args = {} } }) => {
      const catalogTool = catalogTools.get(name)
      const tool = catalogTool ?? workspaceTools.get(name)
      if (!tool) throw new McpError(ErrorCode.InvalidParams, 'Unknown MKanban tool.')
      try {
        let data
        if (catalogTool) {
          const parsed = tool.schema.safeParse(args)
          if (!parsed.success) throw error(422, 'INVALID_TOOL_INPUT', parsed.error.message)
          const {catalog_credential,...catalogArgs}=parsed.data
          if (!tool.readOnly || name === 'portfolio_get') await catalog.authorizeCatalog(name,catalogArgs,catalog_credential ?? (!local && !catalogOnly ? process.env.MKANBAN_CATALOG_TOKEN : undefined))
          data = await catalogTool.run(catalogArgs)
        } else {
          const target = await selectTarget(args.project_dir, args.board_id)
          if (target.selection === 'host_root' && !tool.readOnly) {
            throw error(
              400,
              'BOARD_REQUIRED',
              'Confirm the board_id with workspace_status or board_list before changing a board.'
            )
          }
          const claiming = ['task_claim', 'claim_next', 'task_renew'].includes(name)
          const author = tool.schema.shape.as_actor.safeParse(
            args.as_actor ?? (claiming ? args.agent : undefined)
          )
          const caller = identity(author.data)
          if (!local && !catalogOnly && !args.credential && process.env.MKANBAN_AGENT_TOKEN) args = {...args,credential:process.env.MKANBAN_AGENT_TOKEN}
          data = local
            ? await local.service.callTool(name, { ...args, board_id: target.expectedBoardId }, caller)
            : await withMcpWorkspace(target.root, caller, (p) => p.callTool(name, args), {
                catalog,
                expectedBoardId: target.expectedBoardId
              })
          if (name === 'workspace_status') data.selection = target.selection
        }
        return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
      } catch (error) {
        const data = {
          error: {
            code: error.code || 'REQUEST_FAILED',
            message: error.message,
            status: error.status,
            details: error.details
          }
        }
        return {
          isError: true,
          content: [{ type: 'text', text: JSON.stringify(data) }],
          structuredContent: data
        }
      }
    }
  )
  const base = 'mkanban://workspace/'
  // Hosts can enumerate resources while opening a connection shared by many projects.
  // Passive discovery should never create a board in the host process's launch directory.
  async function readProject(run, fallback) {
    const target = await selectTarget(undefined, undefined, fallback !== undefined)
    if (!target) return fallback
    const client = local ?? (await workspaceClient(target.root))
    await client.storage.assertBoardId(target.expectedBoardId)
    const raw = await client.storage.snapshot()
    authenticate(raw, !local && !catalogOnly ? process.env.MKANBAN_AGENT_TOKEN : undefined,'read',identity())
    return run({
      boardId:client.storage.readBoardId,
      async state() {
        const snapshot = await (local ? local.service.state() : client.state())
        // A pre-ADR UI can still serve task resources during an upgrade.
        return { records: [], ...snapshot }
      },
      async guide() {
        try {
          return await client.storage.readGuide()
        } catch (issue) {
          if (issue.code === 'ENOENT') return agentInstructions
          throw issue
        }
      }
    })
  }
  server.registerResource(
    'boards',
    'mkanban://boards',
    { description: 'Registered Kanban boards and stable IDs' },
    async (uri) => contents(uri, { boards: await listBoards() })
  )
  function contents(uri, value) {
    const markdown = typeof value === 'string'
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: markdown ? 'text/markdown' : 'application/json',
          text: markdown ? value : JSON.stringify(value)
        }
      ]
    }
  }
  for (const key of ['board', 'agents', 'templates', 'records', 'diagnostics', 'dependencies', 'guide', 'graph', 'sections', 'gantt']) {
    server.registerResource(key, base + key, { description: 'Current workspace ' + key }, async (uri) =>
      readProject(
        async (p) => {
          if (key === 'guide') return contents(uri, await p.guide())
          const s = await p.state()
          if (key === 'graph') return contents(uri, projectNetwork(s, await p.boardId(), await p.guide()))
          if (key === 'sections') return contents(uri, sectionsFor(s.board))
          if (key === 'gantt') return contents(uri, scheduleFor(s.tasks,s.records))
          return contents(
            uri,
            key === 'dependencies' ? Object.fromEntries(s.tasks.map((t) => [t.id, t.dependencies])) : s[key]
          )
        },
        key === 'guide' ? contents(uri, agentInstructions) : undefined
      )
    )
  }
  for (const collection of ['tasks', 'agents', 'templates', 'records']) {
    const template = new ResourceTemplate(base + collection + '/{id}', {
      list: async () =>
        readProject(
          async (p) => ({
            resources: (await p.state())[collection].map((t) => ({
              name: t.title || t.name || t.id,
              uri: base + collection + '/' + encodeURIComponent(t.id),
              mimeType: 'application/json'
            }))
          }),
          { resources: [] }
        )
    })
    server.registerResource(
      collection + '_detail',
      template,
      { description: 'Current ' + collection + ' entry' },
      async (uri, variables) =>
        readProject(async (p) => contents(uri, find((await p.state())[collection], variables.id)))
    )
  }
  const message = (text) => ({ messages: [{ role: 'user', content: { type: 'text', text } }] })
  server.registerPrompt(
    'work_on_task',
    { description: 'Coordinate a task from reservation through review.', argsSchema: { agent: id } },
    ({ agent }) =>
      message(
        instructions +
          ' Read mkanban://workspace/guide. Use claim_next for agent ' +
          agent +
          ' and retain its token. Use context_build with the task key to read relevant requirements, design and tests. Report blockers or submit work with evidence.'
      )
  )
  server.registerPrompt(
    'plan_project',
    {
      description: 'Analyze the project brief and persist a complete task board with dependencies.',
      argsSchema: { brief: z.string().min(1) }
    },
    async ({ brief }) => message((await readFile(skillPath, 'utf8')) + '\n\n## Project brief\n\n' + brief)
  )
  return server
}

export async function serveMcp(options) {
  const server = await createBoardMcp(options)
  await server.connect(new StdioServerTransport())
}
