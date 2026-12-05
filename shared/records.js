export const recordStatusLabels = { pending: 'Pending', adopted: 'Adopted', rejected: 'Rejected' }
export const recordStatuses = Object.keys(recordStatusLabels)
// Keep four digits through ADR-9999, then grow without introducing aliases.
export const recordIdPattern = /^ADR-(?!0000$)(?:\d{4}|[1-9]\d{4,})$/
