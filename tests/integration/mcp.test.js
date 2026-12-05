import {test,expect} from 'vitest'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {access} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {testWorkspace} from './workspace.js'

test('MCP stdio discovery, configuration, CLI contention, review and offline behavior',async context=>{
  const {workspace,start,stop}=await testWorkspace(context)
  const owner=await start()
  const bin=fileURLToPath(new URL('../../bin/mkanban.js',import.meta.url))
  const client=new Client({name:'integration-client',version:'1'})
  await client.connect(new StdioClientTransport({command:process.execPath,args:[bin,'mcp','--workspace',workspace],env:{MKANBAN_HOME:process.env.MKANBAN_HOME}}))
  try {
    const tools=await client.listTools()
    expect(tools.tools.map(t=>t.name)).toContain('column_delete')
    const call=(name,args={})=>client.callTool({name,arguments:args})
    const ok=async (name,args)=>{
      const result=await call(name,args)
      expect(result.isError,JSON.stringify(result.content)).not.toBe(true)
      return result.structuredContent
    }
    await ok('board_update',{name:'Coordination'})
    await ok('agent_create',{id:'writer',name:'Writer'})
    await ok('template_create',{id:'notes',metadata:{type:'documentation'},body:'## Notes'})
    const task=await ok('task_create',{title:'Guide',template:'notes',status:'todo'})
    expect((await client.listResources()).resources.some(r=>r.uri.endsWith(task.id))).toBe(true)
    expect((await client.listResourceTemplates()).resourceTemplates.map(t => t.uriTemplate)).toEqual(expect.arrayContaining(
      ['tasks','agents','templates','records'].map(name => 'mkanban://workspace/'+name+'/{id}')
    ))
    const resource=await client.readResource({uri:'mkanban://workspace/tasks/'+task.id})
    expect(JSON.parse(resource.contents[0].text).body).toBe('## Notes')
    expect((await client.getPrompt({name:'work_on_task',arguments:{agent:'writer'}})).messages).toHaveLength(1)
    expect((await client.readResource({uri:'mkanban://workspace/guide'})).contents[0].text).toContain('Claim')
    const [mcp,cli]=await Promise.all([
      call('claim_next',{agent:'writer'}),
      promisify(execFile)(process.execPath,[bin,'task','claim',task.id,'--agent','writer','--json'],{cwd:workspace}).then(r=>JSON.parse(r.stdout)).catch(e=>{expect(e.code).toBe(3);return null})
    ])
    expect(Number(!mcp.isError)+Number(!!cli)).toBe(1)
    const claim=cli || mcp.structuredContent
    expect((await ok('task_get',{id:task.id})).claim.token).toBeUndefined()
    await ok('task_submit',{id:task.id,token:claim.token,notes:'Done'})
    await ok('task_approve',{id:task.id})
    expect((await call('task_update',{id:task.id,revision:task.revision,title:'stale'})).structuredContent.error.code).toBe('REVISION_CONFLICT')
    await stop(owner)
    expect((await ok('workspace_status')).online).toBe(false)
    expect((await call('agent_delete',{id:'writer'})).structuredContent.error.code).toBe('AGENT_IN_USE')
    await start()
    expect((await ok('task_get',{id:task.id})).status).toBe('done')
  } finally {await client.close()}
})

test('path-free MCP follows declared host roots and requires a selection when the host supplies none', async context => {
  const {ListRootsRequestSchema} = await import('@modelcontextprotocol/sdk/types.js')
  const {pathToFileURL} = await import('node:url')
  const a = await testWorkspace(context)
  const b = await testWorkspace(context)
  const cold = await testWorkspace(context)
  await Promise.all([a.start(), b.start()])
  const bin = fileURLToPath(new URL('../../bin/mkanban.js', import.meta.url))
  for (const advertise of [false,true]) {
    const client = new Client({name:'project-host',version:'1'}, {capabilities:advertise ? {roots:{}} : {}})
    let roots = [{uri:pathToFileURL(b.workspace).href}]
    if (advertise) client.setRequestHandler(ListRootsRequestSchema, () => ({roots}))
    await client.connect(new StdioClientTransport({command:process.execPath,args:[bin,'mcp'],cwd:a.workspace,env:{MKANBAN_HOME:process.env.MKANBAN_HOME}}))
    try {
      const status = async (args={}) => (await client.callTool({name:'workspace_status',arguments:args})).structuredContent
      if (advertise) expect((await status()).workspace).toBe(b.workspace)
      else expect((await status()).error.code).toBe('BOARD_REQUIRED')
      if (advertise) {
        expect((await client.callTool({name:'task_create',arguments:{title:'Unscoped'}})).structuredContent.error.code).toBe('BOARD_REQUIRED')
        expect((await status({project_dir:a.workspace})).error.code).toBe('WORKSPACE_MISMATCH')
        roots.push({uri:pathToFileURL(a.workspace).href})
        expect((await status()).error.code).toBe('WORKSPACE_AMBIGUOUS')
        expect((await status({project_dir:b.workspace})).workspace).toBe(b.workspace)
        roots.shift()
        expect((await status()).workspace).toBe(a.workspace)
        roots=[{uri:pathToFileURL(cold.workspace).href}]
        expect((await status()).error.code).toBe('BOARD_REQUIRED')
        await expect(access(join(cold.workspace,'.kanban'))).rejects.toMatchObject({code:'ENOENT'})
        roots=[]
        expect((await status()).error.code).toBe('BOARD_REQUIRED')
      } else expect((await status({project_dir:b.workspace})).workspace).toBe(b.workspace)
    } finally { await client.close() }
  }
})
