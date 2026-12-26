import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'

const inData = (...parts: string[]) => join(app.getPath('userData'), ...parts)

export const paths = {
  get database() { return inData('marquee.db') },
  get bin() { return inData('bin') },
  get images() { return inData('images') },
  get podcasts() { return inData('podcasts') },
  get designs() { return inData('designs') },
  get film() { return inData('film') },
  get backdrop() { return inData('backdrop') },
  get models() { return inData('models') },
  get temp() { return inData('temp') }
}

export function createDataFolders(): void {
  for (const folder of [paths.bin, paths.images, paths.podcasts, paths.designs, paths.film, paths.temp]) mkdirSync(folder, { recursive: true })
}
