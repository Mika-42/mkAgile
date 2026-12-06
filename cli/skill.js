import { constants } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { copyFile, mkdir, readFile, rename, rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const skillPath = fileURLToPath(new URL('../skills/plan-kanban/SKILL.md', import.meta.url))
const previousBundledSkills = new Set([
  'a7c3736f955260a223c8fcd539a9554e5c1e088906a4dc711d9c95bfc5ceb166',
  'ea15d9abdd3ed7868d22a5cb69677b33542de4563246152919ce32c659546b46',
  '3fb45b1e9647309ebde6731bca107f128f0f7c6ba8b6715d532dcffb3225144f',
  '5d3cabe1f6f9fe19fca02a52e8322f5065a00422063c5fde3f5bf1676f492325'
])

export async function installSkill(directory) {
  const root = directory ?? join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'skills')
  const destination = resolve(root, 'plan-kanban', 'SKILL.md')
  await mkdir(dirname(destination), { recursive: true })
  try {
    await copyFile(skillPath, destination, constants.COPYFILE_EXCL)
  } catch (issue) {
    if (issue.code !== 'EEXIST') throw issue
    const [bundled, installed] = await Promise.all([readFile(skillPath), readFile(destination)])
    if (installed.equals(bundled)) return destination
    const customized = () =>
      Object.assign(
        new Error(
          'A different skill exists at ' +
            destination +
            '. Compare it with ' +
            skillPath +
            ' before replacing it.'
        ),
        { code: 'SKILL_EXISTS' }
      )
    if (!previousBundledSkills.has(createHash('sha256').update(installed).digest('hex'))) throw customized()
    const temporary = destination + '.' + randomUUID() + '.tmp'
    await copyFile(skillPath, temporary, constants.COPYFILE_EXCL)
    try {
      const current = await readFile(destination)
      if (current.equals(bundled)) return destination
      if (!current.equals(installed)) throw customized()
      await rename(temporary, destination)
    } finally {
      await rm(temporary, { force: true })
    }
  }
  return destination
}
