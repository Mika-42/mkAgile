import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'

const bin = fileURLToPath(new URL('../../bin/mkanban.js', import.meta.url))
export async function connectAgent(workspace, name = 'Planning agent', {global = false, home = process.env.MKANBAN_HOME} = {}) {
  const client = new Client({ name, version: '1' })
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [bin, 'mcp', ...(global ? [] : ['--workspace',workspace])], cwd: workspace, env:{MKANBAN_HOME:home} })
  )
  const call = (tool, args = {}) => client.callTool({ name: tool, arguments: args })
  async function ok(tool, args) {
    const reply = await call(tool, args)
    if (reply.isError) throw new Error(JSON.stringify(reply.structuredContent))
    return reply.structuredContent
  }
  return { client, call, ok, close: () => client.close() }
}
