import { buffer } from 'node:stream/consumers'
import yauzl from 'yauzl'

interface Archive {
  zip: yauzl.ZipFile
  entries: Map<string, yauzl.Entry>
}

const open = new Map<string, Promise<Archive>>()

function openArchive(file: string): Promise<Archive> {
  let archive = open.get(file)
  if (!archive) {
    archive = new Promise<Archive>((resolve, reject) => {
      yauzl.open(file, { lazyEntries: true, autoClose: false }, (error, zip) => {
        if (error || !zip) return reject(error)
        const entries = new Map<string, yauzl.Entry>()
        zip.on('entry', (entry: yauzl.Entry) => {
          if (!entry.fileName.endsWith('/')) entries.set(entry.fileName, entry)
          zip.readEntry()
        })
        zip.on('end', () => resolve({ zip, entries }))
        zip.on('error', reject)
        zip.readEntry()
      })
    })
    archive.catch(() => open.delete(file))
    open.set(file, archive)
    // Keep only the few most recent files open so others can be moved or deleted.
    if (open.size > 3) {
      const oldest = open.keys().next().value!
      open.get(oldest)!.then(({ zip }) => zip.close(), () => {})
      open.delete(oldest)
    }
  }
  return archive
}

export const listEntries = async (file: string): Promise<string[]> => [...(await openArchive(file)).entries.keys()]

export async function readEntry(file: string, name: string): Promise<Buffer> {
  const { zip, entries } = await openArchive(file)
  const entry = entries.get(name)
  if (!entry) throw new Error(`${name} is missing from this file.`)
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => (error || !stream ? reject(error) : buffer(stream).then(resolve, reject)))
  })
}

/** Lets go of a file right after scanning it. */
export function closeArchive(file: string): void {
  open.get(file)?.then(({ zip }) => zip.close(), () => {})
  open.delete(file)
}
