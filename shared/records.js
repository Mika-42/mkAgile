import { extraSections } from './alm.js'

export const recordStatusLabels = { pending: 'Pending', adopted: 'Adopted', rejected: 'Rejected' }
export const documentStatusLabels = { draft: 'Draft', published: 'Published', archived: 'Archived' }
export const recordStatuses = [...Object.keys(recordStatusLabels), ...Object.keys(documentStatusLabels)]
export const sectionIdPattern = /^[A-Z][A-Z0-9]{1,11}$/
export const recordIdPattern = /^[A-Z][A-Z0-9]{1,11}-(?!0000$)(?:\d{4}|[1-9]\d{4,})$/
export const originalDefaultSections = [
  { id: 'ADR', name: 'Architecture decisions', description: 'Decisions, their rationale and prerequisites.' },
  {
    id: 'SAD',
    name: 'Software architecture documents',
    description: 'System structure, components and interfaces.'
  }
]
export const defaultSections = [
  ...originalDefaultSections,
  {
    id: 'SDD',
    name: 'Software design documents',
    description: 'Detailed component design, data models and algorithms.'
  },
  {
    id: 'SRS',
    name: 'Software requirements specifications',
    description: 'Functional requirements, quality requirements and acceptance criteria.'
  },
  ...extraSections
]

export function sectionsFor(board) {
  const saved = board?.record_sections
  if (saved == null) return defaultSections
  const ids = new Set(saved.map(section => section.id))
  return [...saved, ...defaultSections.filter(section => !ids.has(section.id))]
}

export const sectionOf = (record) => record.section ?? record.id.split('-')[0]
export const statusesFor = (section) => (section === 'ADR' ? recordStatusLabels : documentStatusLabels)
export const referencePattern = /^(?:(?:task|record|template|standard):[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|guide:AGENTS)$/
