import { readdir } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'

const SKIP = /^(\.|\$|System Volume Information$|node_modules$)/i

export interface WalkResult {
  files: string[]
  /** Folders that couldn't be read, such as an unplugged drive. */
  unreadable: string[]
}

export async function walk(roots: string[], extensions: Set<string>): Promise<WalkResult> {
  const result: WalkResult = { files: [], unreadable: [] }
  const queue = roots.map((root) => resolve(root))
  while (queue.length) {
    const folder = queue.pop()!
    let entries
    try {
      entries = await readdir(folder, { withFileTypes: true })
    } catch {
      result.unreadable.push(folder)
      continue
    }
    for (const entry of entries) {
      if (SKIP.test(entry.name)) continue
      const path = join(folder, entry.name)
      if (entry.isDirectory()) queue.push(path)
      else if (entry.isFile() && extensions.has(extname(entry.name).toLowerCase())) result.files.push(path)
    }
  }
  return result
}

export const isInside = (path: string, folder: string): boolean => {
  const normalize = (p: string) => (process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p))
  const parent = normalize(folder)
  return normalize(path).startsWith(parent.endsWith(sep) ? parent : parent + sep)
}
