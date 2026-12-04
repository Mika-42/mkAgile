import { constants } from 'node:fs'
import { copyFile, mkdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const skillPath = fileURLToPath(new URL('../skills/plan-kanban/SKILL.md', import.meta.url))

export async function installSkill(directory) {
  const root = directory ?? join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'skills')
  const destination = resolve(root, 'plan-kanban', 'SKILL.md')
  await mkdir(dirname(destination), { recursive: true })
  try {
    await copyFile(skillPath, destination, constants.COPYFILE_EXCL)
  } catch (issue) {
    if (issue.code !== 'EEXIST') throw issue
    const [bundled, installed] = await Promise.all([readFile(skillPath), readFile(destination)])
    if (!installed.equals(bundled)) {
      throw Object.assign(
        new Error(
          'A different skill exists at ' +
            destination +
            '. Compare it with ' +
            skillPath +
            ' before replacing it.'
        ),
        { code: 'SKILL_EXISTS' }
      )
    }
  }
  return destination
}
