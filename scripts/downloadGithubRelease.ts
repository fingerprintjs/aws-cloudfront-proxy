import { mkdir, writeFile } from 'fs/promises'
import path from 'path'
import { setTimeout as sleep } from 'timers/promises'
import { downloadReleaseAssets, parseConfig } from './downloadGithubReleaseUtils.ts'

async function main() {
  const config = parseConfig(process.env)
  const outDir = path.resolve(config.outDir)
  await mkdir(outDir, { recursive: true })

  await downloadReleaseAssets(config, {
    fetch: (url, init) => fetch(url, init),
    sleep: async (ms) => {
      await sleep(ms)
    },
    now: () => Date.now(),
    writeFile: (name, data) => writeFile(path.join(outDir, name), data),
    log: (message) => {
      console.info(message)
    },
  })
}

main().catch((error: unknown) => {
  console.error(error)
  process.exitCode = 1
})
