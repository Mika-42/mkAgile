export const recordStatusLabels = { pending: 'Pending', adopted: 'Adopted', rejected: 'Rejected' }
export const documentStatusLabels = { draft: 'Draft', published: 'Published', archived: 'Archived' }
export const recordStatuses = [...Object.keys(recordStatusLabels), ...Object.keys(documentStatusLabels)]
export const sectionIdPattern = /^[A-Z][A-Z0-9]{1,11}$/
export const recordIdPattern = /^[A-Z][A-Z0-9]{1,11}-(?!0000$)(?:\d{4}|[1-9]\d{4,})$/
export const defaultSections = [
  { id: 'ADR', name: 'Architecture decisions', description: 'Decisions, their rationale and prerequisites.' },
  {
    id: 'SAD',
    name: 'Software architecture documents',
    description: 'System structure, components and interfaces.'
  }
]
export const sectionsFor = (board) => board?.record_sections ?? defaultSections
export const sectionOf = (record) => record.section ?? record.id.split('-')[0]
export const statusesFor = (section) => (section === 'ADR' ? recordStatusLabels : documentStatusLabels)
export const referencePattern = /^(?:(?:task|record|template):[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}|guide:AGENTS)$/
