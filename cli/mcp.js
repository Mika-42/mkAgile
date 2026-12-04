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

const instructions =
  'The first tool call initializes the local board. All tools work with the UI closed. When your host shares MCP across projects, supply the absolute working directory of your current project as project_dir on every tool call. Use workspace_status to verify it. To plan, inspect the brief and repository, then persist tasks and dependencies with plan_apply. Use a stable as_actor to identify your work. Claim before implementation and submit for review.'

export async function serveMcp(workspace, version, actor) {
  const launchRoot = await realpath(workspace ?? process.cwd())
  const session = randomUUID()
  const server = new McpServer({ name: 'mkanban', version }, { instructions, capabilities: { tools: {} } })

  async function selectedRoot(directory) {
    if (directory !== undefined && (typeof directory !== 'string' || !isAbsolute(directory))) {
      throw Object.assign(new Error('project_dir must be an absolute local project directory.'), {
        code: 'INVALID_PROJECT_DIR'
      })
    }
    const requested = directory === undefined ? undefined : await realpath(directory)
    if (workspace) {
      if (requested && requested !== launchRoot)
        throw Object.assign(new Error('This MCP connection is pinned with --workspace.'), {
          code: 'WORKSPACE_MISMATCH'
        })
      return launchRoot
    }
    if (!server.server.getClientCapabilities()?.roots) return requested ?? launchRoot
    const { roots } = await server.server.listRoots()
    if (!roots.length) return requested ?? launchRoot
    const local = roots.filter((root) => root.uri.startsWith('file:'))
    if (requested) {
      for (const root of local) {
        const canonical = await realpath(fileURLToPath(root.uri)).catch(() => undefined)
        if (canonical === requested) return requested
      }
      throw Object.assign(new Error('Choose a project_dir listed in the MCP host roots.'), {
        code: 'WORKSPACE_MISMATCH'
      })
    }
    if (roots.length === 1 && local.length === 1) return fileURLToPath(local[0].uri)
    throw Object.assign(
      new Error('Choose one local project with project_dir or open one root in the host.'),
      { code: 'WORKSPACE_AMBIGUOUS' }
    )
  }
  async function useProject(run, asActor, directory) {
    const identity = attribution('mcp', asActor || actor || server.server.getClientVersion()?.name, session)
    return withMcpWorkspace(await selectedRoot(directory), identity, run)
  }

  const tools = Array.from(workspaceTools, ([name, tool]) => ({
    name,
    description: tool.description,
    inputSchema: z.toJSONSchema(tool.schema, { target: 'draft-7', io: 'input' }),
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
      const tool = workspaceTools.get(name)
      if (!tool) throw new McpError(ErrorCode.InvalidParams, 'Unknown MKanban tool.')
      try {
        // A claim's agent is an actor. A list filter or assignee is only the subject of the call.
        const claiming = ['task_claim', 'claim_next', 'task_renew'].includes(name)
        const author = tool.schema.shape.as_actor.safeParse(
          args.as_actor ?? (claiming ? args.agent : undefined)
        )
        const data = await useProject((p) => p.callTool(name, args), author.data, args.project_dir)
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
  async function readProject(run) {
    const client = await workspaceClient(await selectedRoot())
    return run({
      state: client.state,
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
  for (const key of ['board', 'agents', 'templates', 'diagnostics', 'dependencies', 'guide']) {
    server.registerResource(key, base + key, { description: 'Current workspace ' + key }, async (uri) =>
      readProject(async (p) => {
        if (key === 'guide') return contents(uri, await p.guide())
        const s = await p.state()
        return contents(
          uri,
          key === 'dependencies' ? Object.fromEntries(s.tasks.map((t) => [t.id, t.dependencies])) : s[key]
        )
      })
    )
  }
  for (const collection of ['tasks', 'agents', 'templates']) {
    const template = new ResourceTemplate(base + collection + '/{id}', {
      list: async () =>
        readProject(async (p) => ({
          resources: (await p.state())[collection].map((t) => ({
            name: t.title || t.name || t.id,
            uri: base + collection + '/' + encodeURIComponent(t.id),
            mimeType: 'application/json'
          }))
        }))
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
          ' and retain its token. Report blockers or submit work with evidence.'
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
  await server.connect(new StdioServerTransport())
}
