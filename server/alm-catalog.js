import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { enabledModules, isStandardSection, moduleNames } from '../shared/alm.js'
import { sectionsFor } from '../shared/records.js'
import { error } from './filesystem/metadata.js'
import { openStorage } from './storage.js'
import { dependencyGraph } from './graph.js'
import { object, requireAlm } from './alm-validation.js'

export function projectAlm(directory, { lookup, library }) {
  async function configureProject(id, input, identity) {
    requireAlm(
      object(input) && Object.keys(input).every((k) => ['modules', 'dependencies'].includes(k)),
      'Set modules or project dependencies.'
    )
    return directory.change(identity, 'project.configure', (state) => {
      const project = state.projects.find((p) => p.project_id === id)
      if (!project) throw error(404, 'PROJECT_NOT_FOUND', 'Unknown project.')
      const changes = {}
      if (input.modules !== undefined) {
        validateModules(input.modules)
        const next = { ...project.modules, ...input.modules }
        changes.modules = { before: project.modules ?? {}, after: next }
        project.modules = next
      }
      if (input.dependencies !== undefined) {
        const ids = input.dependencies
        requireAlm(
          Array.isArray(ids) &&
            ids.every((v) => state.projects.some((p) => p.project_id === v)) &&
            new Set(ids).size === ids.length,
          'Choose distinct projects in this catalog.'
        )
        changes.dependencies = { before: project.dependencies ?? [], after: ids }
        project.dependencies = ids
        if (
          dependencyGraph(
            state.projects.map((p) => ({ id: p.project_id, dependencies: p.dependencies ?? [] }))
          ).cycles.size
        )
          throw error(422, 'DEPENDENCY_CYCLE', 'Project dependencies must be acyclic.')
      }
      return { target: id, label: project.name, changes, result: project }
    })
  }
  async function source(boardId) {
    const board = await lookup(boardId, true)
    const storage = await openStorage(board.workspace)
    await storage.assertBoardId(boardId)
    return storage
  }
  async function publish(boardId, record, identity, definition) {
    requireAlm(isStandardSection(definition), 'Only standards and procedures can be shared.')
    return directory.change(identity, 'standard.share', (state) => {
      state.standards ??= []
      const existing = state.standards.find((s) => s.board_id === boardId && s.record_id === record.id)
      if (existing) return { changed: false, result: existing }
      const item = { id: 'STD-' + randomUUID(), board_id: boardId, record_id: record.id }
      state.standards.push(item)
      return {
        target: item.id,
        label: record.title,
        changes: { record: { before: null, after: record.id } },
        result: item
      }
    })
  }
  async function settings(boardId) {
    const state = await directory.read(),
      project = state.projects.find((p) => p.project_id === state.boards[boardId]?.project_id)
    return {
      project_id: project?.project_id ?? null,
      modules: project?.modules ?? {},
      pointers: state.standards ?? []
    }
  }
  async function standards(pointers) {
    const snapshots = new Map()
    return Promise.all(
      pointers.map(async (item) => {
        if (!snapshots.has(item.board_id))
          snapshots.set(
            item.board_id,
            source(item.board_id).then((s) => s.snapshot())
          )
        try {
          const snapshot = await snapshots.get(item.board_id)
          const doc = snapshot.records.find((r) => r.id === item.record_id)
          if (doc && isStandardSection(sectionsFor(snapshot.board).find((s) => s.id === doc.section)))
            return {
              ...item,
              title: doc.title,
              section: doc.section,
              body: doc.body,
              status: doc.status,
              revision: doc.revision,
              available: true
            }
        } catch (issue) {
          if (
            ![
              'BOARD_UNAVAILABLE',
              'BOARD_NOT_FOUND',
              'BOARD_ARCHIVED',
              'BOARD_AMBIGUOUS',
              'BOARD_MISMATCH',
              'ENOENT'
            ].includes(issue.code)
          )
            throw issue
        }
        return { ...item, title: item.record_id, available: false }
      })
    )
  }
  async function portfolio() {
    const data = await library()
    const boards = await Promise.all(
      data.boards
        .filter((b) => !b.archived)
        .map(async (b) => {
          const row = { board_id: b.board_id, project_id: b.project_id, name: b.name, available: b.available }
          if (!b.available) return row
          try {
            const s = await (await source(b.board_id)).snapshot()
            if (!s.board || s.diagnostics.length) return { ...row, available: false }
            const done = new Set(s.board.columns.filter((c) => c.kind === 'completed').map((c) => c.id))
            return {
              ...row,
              tasks: s.tasks.length,
              completed: s.tasks.filter((t) => done.has(t.status)).length,
              risks: s.records.filter((r) => r.section === 'RISK' && r.attributes?.state !== 'closed').length,
              releases: s.records.filter((r) => r.section === 'REL').length
            }
          } catch (issue) {
            return { ...row, available: false, reason: issue.code ?? 'BOARD_UNAVAILABLE' }
          }
        })
    )
    const totals = (rows) =>
      rows.reduce(
        (sum, b) => {
          if (!b.available) sum.unavailable++
          else for (const field of ['tasks', 'completed', 'risks', 'releases']) sum[field] += b[field]
          return sum
        },
        { tasks: 0, completed: 0, risks: 0, releases: 0, unavailable: 0 }
      )
    const projects = data.projects
      .filter((p) => p.modules?.portfolio !== false)
      .map((p) => {
        const members = boards.filter((b) => b.project_id === p.project_id)
        return {
          ...p,
          modules: enabledModules(p.modules),
          dependencies: p.dependencies ?? [],
          boards: members,
          totals: totals(members)
        }
      })
    const ungrouped = boards.filter((b) => !b.project_id)
    return { projects, ungrouped, totals: totals([...ungrouped, ...projects.flatMap((p) => p.boards)]) }
  }
  const hash = (value) => createHash('sha256').update(value).digest('hex')
  async function rotateCatalogCredential(identity) {
    const credential = randomBytes(32).toString('base64url')
    return directory.change(identity, 'catalog.credential', (state) => {
      state.catalog_auth_hash = hash(credential)
      return {
        target: 'catalog',
        label: 'Catalog manager',
        changes: { credential: { after: 'rotated' } },
        result: { credential }
      }
    })
  }
  async function authorizeCatalog(name, args, credential) {
    const state = await directory.read()
    if (state.catalog_auth_hash) {
      if (typeof credential !== 'string' || hash(credential) !== state.catalog_auth_hash)
        throw error(
          403,
          'CATALOG_CREDENTIAL_REQUIRED',
          'Use the catalog manager credential for this operation.'
        )
      return
    }
    const scope = args.project_id
    if (!args.board_id && !scope && name !== 'portfolio_get') return
    const entries = (await library()).boards.filter(
      (b) =>
        b.available &&
        (b.board_id === args.board_id || (scope && b.project_id === scope) || name === 'portfolio_get')
    )
    for (const entry of entries) {
      const storage = await openStorage(entry.workspace)
      await storage.assertBoardId(entry.board_id)
      if ((await storage.snapshot()).board?.alm?.require_credentials)
        throw error(
          403,
          'CATALOG_CREDENTIAL_REQUIRED',
          'Issue a catalog manager credential in Projects to manage protected boards across projects.'
        )
    }
  }
  return {
    configureProject,
    shareStandard: publish,
    almSettings: settings,
    sharedStandards: standards,
    portfolio,
    rotateCatalogCredential,
    authorizeCatalog
  }
}
export function validateModules(parts) {
  requireAlm(
    object(parts) &&
      Object.entries(parts).every(([k, v]) => moduleNames.includes(k) && typeof v === 'boolean'),
    'Use named modules and boolean flags.'
  )
}
