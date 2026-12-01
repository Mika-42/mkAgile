import {McpServer, ResourceTemplate} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {z} from 'zod'
import {realpath} from 'node:fs/promises'
import {workspaceClient} from './client.js'

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/).describe('Exact immutable workspace identifier')
const text = z.string().min(1)
const revision = z.string().regex(/^[a-f0-9]{64}$/).describe('SHA-256 revision from the task version you read')
const token = text.describe('Reservation token returned by the successful claim')
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const kind = z.enum(['pending','active','blocked','review','completed','cancelled'])
const priority = z.enum(['none','low','medium','high','critical'])
const date = z.iso.date().nullable().optional()
const taskFields = {
  title:text.optional(), type:z.enum(['feature','bug','refactoring','documentation','test','research','chore']).optional(),
  priority:priority.optional(), status:id.optional(), assignee:id.nullable().optional(),
  story_points:z.number().nonnegative().nullable().optional(), start_date:date, due_date:date,
  dependencies:z.array(id).optional().describe('Complete list of prerequisite task IDs'),
  tags:z.array(text).optional(), sprint:text.nullable().optional(), body:z.string().optional().describe('Markdown body without front matter')
}
const agentFields = {name:text.optional(),description:z.string().optional(),color:color.optional(),skills:z.array(text).optional(),max_concurrent_tasks:z.number().int().positive().optional()}
const columnFields = {name:text.optional(),color:color.optional(),kind:kind.optional(),claimable:z.boolean().optional(),wip_limit:z.number().int().positive().nullable().optional()}
const templateFields = {metadata:z.record(z.string(),z.unknown()).optional(),body:z.string().optional()}
const instructions = 'Use one canonical workspace. Read the guide and current task revision. Claim before implementation, renew before expiry, and submit for supervisor review. Use supervisor tools only when acting for the supervisor.'

export async function serveMcp(workspace, version) {
  const root = await realpath(workspace)
  const server = new McpServer({name:'mkanban',version},{instructions})
  // Resolve the runtime record per call so HTTP restarts and port changes are transparent.
  const client = () => workspaceClient(root)
  const state = async agent => (await client()).state(agent)
  function tool(name,description,shape,execute,readOnly=false) {
    server.registerTool(name,{description,inputSchema:z.strictObject(shape),annotations:{
      readOnlyHint:readOnly, destructiveHint:!readOnly, openWorldHint:false
    }},async args => {
      try {
        const data = await execute(args)
        return {content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data}
      } catch (error) {
        const data={error:{code:error.code || 'REQUEST_FAILED',message:error.message,status:error.status}}
        return {isError:true,content:[{type:'text',text:JSON.stringify(data)}],structuredContent:data}
      }
    })
  }
  function mutation(name,description,method,path,shape) {
    tool(name,description,shape,async args => {
      const body={...args}
      const route=path.replace(':id',() => {
        delete body.id
        return encodeURIComponent(args.id)
      })
      return (await client()).write(route,method,body)
    })
  }
  function find(items,key) {
    const item=items.find(item => item.id===key)
    if (!item) throw Object.assign(new Error('Unknown resource: '+key),{code:'NOT_FOUND',status:404})
    return item
  }
  tool('workspace_status','Inspect the canonical directory, board, task and agent counts, diagnostics and server availability.',{},async () => {
    const current=await client()
    const s=await current.state()
    return {workspace:root,online:await current.online(),board:s.board,tasks:s.tasks.length,agents:s.agents.length,diagnostics:s.diagnostics}
  },true)
  for (const [collection,singular] of [['agents','agent'],['templates','template']]) {
    tool(singular+'_list','List all workspace '+collection+'.',{},async ()=>({[collection]:(await state())[collection]}),true)
    tool(singular+'_get','Read a single workspace '+singular+' by immutable ID.',{id},async args=>find((await state())[collection],args.id),true)
  }
  tool('dependencies_get','Inspect prerequisites, dependents and warnings for a task, or the entire graph.',{id:id.optional()},async args=>{
    const tasks=(await state()).tasks
    const selected=args.id?[find(tasks,args.id)]:tasks
    return {nodes:selected.map(({id,dependencies,dependents,available,blocked,warnings})=>({id,dependencies,dependents,available,blocked,warnings}))}
  },true)
  tool('task_list','Search IDs, titles and body text. Set available to find claim candidates for an agent; filter assigned work with assignee.',{
    agent:id.optional(),assignee:id.nullable().optional(),status:id.optional(),available:z.boolean().optional(),query:text.optional(),offset:z.number().int().nonnegative().default(0),limit:z.number().int().min(1).max(200).default(50)
  },async ({agent,assignee,status,available,query,offset,limit}) => {
    const tasks=(await state(agent)).tasks.filter(t =>
      (assignee===undefined || (t.assignee??null)===assignee) && (!status || t.status===status) &&
      (available===undefined || t.available===available) && (!query || [t.id,t.title,t.body].some(s=>s.toLowerCase().includes(query.toLowerCase()))))
    return {total:tasks.length,tasks:tasks.slice(offset,offset+limit).map(({id,title,status,priority,assignee,available,revision})=>({id,title,status,priority,assignee,available,revision}))}
  },true)
  tool('task_get','Read full task metadata, Markdown, revision, progress, dependents and warnings.',{id},async args=>find((await state()).tasks,args.id),true)
  mutation('task_create','Create a task from the supplied fields or a workspace template. Provide a title unless the template supplies it.','POST','tasks',{...taskFields,template:id.optional()})
  mutation('task_update','Patch selected task fields using the revision originally read. Set assignee to null to unassign; edit dates to schedule.','PATCH','tasks/:id',{id,revision,...taskFields,agent:id.optional(),token:token.optional()})
  mutation('task_move','Move or reorder a task in a column. Omit before_id to append.','POST','tasks/:id/move',{id,revision,status:id,before_id:id.optional()})
  mutation('task_delete','Delete an unclaimed, unreferenced task at the supplied revision.','DELETE','tasks/:id',{id,revision})
  mutation('claim_next','Atomically select and reserve the highest-ranked available task. Save the returned id, token and expires_at.','POST','tasks/claim-next',{agent:id})
  const operations=[
    ['claim','Reserve this task for a registered agent.',{agent:id}],
    ['renew','Extend an active lease before expiry.',{agent:id,token}],
    ['release','Relinquish a live reservation and return the task to pending.',{token}],
    ['submit','Release the reservation and submit work for supervisor review.',{token,notes:text.optional(),test_results:text.optional()}],
    ['block','Record an impediment and release the reservation.',{token,reason:text}],
    ['approve','Supervisor: approve reviewed work and unlock completed prerequisites.',{}],
    ['reject','Supervisor: record feedback and return reviewed work to pending.',{reason:text}],
    ['resolve','Supervisor: clear the blocker and return the task to pending.',{}],
    ['recover','Supervisor: explicitly invalidate an expired reservation.',{}]
  ]
  for (const [action,description,fields] of operations) {
    mutation('task_'+action,description,'POST','tasks/:id/'+action,{id,...fields})
  }
  mutation('board_update','Configure project metadata and lease duration. Supply all column IDs to reorder columns.','PATCH','board',{
    name:text.optional(),description:z.string().optional(),default_claim_minutes:z.number().int().positive().optional(),columns:z.array(id).optional()
  })
  for (const [name,route,fields,required,deleteFields] of [
    ['agent','agents',agentFields,{id,name:text},{}],
    ['column','board/columns',columnFields,{id,name:text},{move_to:id.optional().describe('Explicit destination for tasks in the removed column')}],
    ['template','templates',templateFields,{id},{}]
  ]) {
    mutation(name+'_create','Create a workspace '+name+' with a unique ID.','POST',route,{...fields,...required})
    mutation(name+'_update','Update the specified fields of an existing '+name+'.','PATCH',route+'/:id',{id,...fields})
    mutation(name+'_delete','Remove a workspace '+name+'. Resolve existing references first.','DELETE',route+'/:id',{id,...deleteFields})
  }
  const base='mkanban://workspace/'
  function contents(uri,value) {
    const markdown=typeof value==='string'
    return {contents:[{uri:uri.href,mimeType:markdown?'text/markdown':'application/json',text:markdown?value:JSON.stringify(value)}]}
  }
  for (const key of ['board','agents','templates','diagnostics','dependencies','guide']) {
    server.registerResource(key,base+key,{description:'Current workspace '+key},async uri=>{
      if (key==='guide') return contents(uri,await (await client()).storage.readGuide())
      const s=await state()
      return contents(uri,key==='dependencies'?Object.fromEntries(s.tasks.map(t=>[t.id,t.dependencies])):s[key])
    })
  }
  for (const collection of ['tasks','agents','templates']) {
    const template=new ResourceTemplate(base+collection+'/{id}',{list:async()=>({resources:(await state())[collection].map(t=>({
      name:t.title || t.name || t.id,uri:base+collection+'/'+encodeURIComponent(t.id),mimeType:'application/json'
    }))})})
    server.registerResource(collection+'_detail',template,{description:'Current '+collection+' entry'},async (uri,variables)=>contents(uri,find((await state())[collection],variables.id)))
  }
  server.registerPrompt('work_on_task',{description:'Coordinate a task from reservation through review.',argsSchema:{agent:id}},({agent})=>({
    messages:[{role:'user',content:{type:'text',text:instructions+' Read mkanban://workspace/guide. Use claim_next for agent '+agent+' and retain its token. Inspect the returned task, implement and test the requested work. Use task_block for an impediment or task_submit with evidence.'}}]
  }))
  await server.connect(new StdioServerTransport())
}
