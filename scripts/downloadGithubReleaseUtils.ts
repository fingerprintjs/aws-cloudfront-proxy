import { createHash } from 'crypto'

export const EXPECTED_ASSET_NAMES = ['lambda_latest.zip', 'mgmt_lambda_latest.zip'] as const
export type ExpectedAssetName = (typeof EXPECTED_ASSET_NAMES)[number]

const GITHUB_API = 'https://api.github.com'
const GITHUB_API_VERSION = '2022-11-28'
const USER_AGENT = 'aws-cloudfront-proxy-publish'

const REPOSITORY_REGEX = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/
const RELEASE_ID_REGEX = /^[1-9]\d*$/
const DIGEST_REGEX = /^sha256:([0-9a-f]{64})$/

export interface Config {
  /** `owner/repo` */
  repository: string
  token: string
  /** `github.event.release.id` */
  releaseId: number
  /** `github.event.release.tag_name` */
  expectedTag: string
  outDir: string
  waitSeconds: number
  pollSeconds: number
}

export interface ReleaseAsset {
  id: number
  name: string
  state: string
  content_type: string
  size: number
  digest: string | null
}

export interface Release {
  id: number
  tag_name: string
  draft: boolean
  assets: ReleaseAsset[]
}

export interface VerifiedAsset {
  id: number
  name: ExpectedAssetName
  size: number
  /** From the GitHub asset digest */
  sha256: string
}

export interface Deps {
  fetch: (url: string, init: RequestInit) => Promise<Response>
  sleep: (ms: number) => Promise<void>
  now: () => number
  writeFile: (name: ExpectedAssetName, data: Buffer) => Promise<void>
  log: (message: string) => void
}

export function parseConfig(env: Record<string, string | undefined>): Config {
  const required = (name: string) => {
    const value = env[name]
    if (value === undefined || value === '') {
      throw new Error(`${name} is not set`)
    }
    return value
  }
  const optional = (name: string) => {
    const value = env[name]
    return value === '' ? undefined : value
  }

  const repository = required('GITHUB_REPOSITORY')
  if (!REPOSITORY_REGEX.test(repository)) {
    throw new Error(`GITHUB_REPOSITORY is not in owner/repo format: ${repository}`)
  }

  const releaseId = required('RELEASE_ID')
  if (!RELEASE_ID_REGEX.test(releaseId) || !Number.isSafeInteger(Number(releaseId))) {
    throw new Error(`RELEASE_ID is not a release id: ${releaseId}`)
  }

  const rawWaitSeconds = optional('ASSET_WAIT_SECONDS') ?? '600'
  const waitSeconds = Number(rawWaitSeconds)
  if (!/^\d+$/.test(rawWaitSeconds) || !Number.isSafeInteger(waitSeconds)) {
    throw new Error(`ASSET_WAIT_SECONDS should be a non-negative integer: ${rawWaitSeconds}`)
  }

  return {
    repository,
    token: required('GITHUB_TOKEN'),
    releaseId: Number(releaseId),
    expectedTag: required('EXPECTED_TAG'),
    outDir: optional('OUT_DIR') ?? '.',
    waitSeconds,
    pollSeconds: 15,
  }
}

export function releaseUrl(repository: string, releaseId: number) {
  return `${GITHUB_API}/repos/${repository}/releases/${releaseId}`
}

export function assetUrl(repository: string, assetId: number) {
  return `${GITHUB_API}/repos/${repository}/releases/assets/${assetId}`
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function parseRelease(value: unknown): Release {
  if (
    !isObject(value) ||
    !isId(value.id) ||
    typeof value.tag_name !== 'string' ||
    typeof value.draft !== 'boolean' ||
    !Array.isArray(value.assets)
  ) {
    throw new Error('Unknown or malformed release response')
  }

  const assets = value.assets.map((asset: unknown): ReleaseAsset => {
    if (
      !isObject(asset) ||
      !isId(asset.id) ||
      typeof asset.name !== 'string' ||
      typeof asset.state !== 'string' ||
      typeof asset.content_type !== 'string' ||
      typeof asset.size !== 'number' ||
      (asset.digest !== null && asset.digest !== undefined && typeof asset.digest !== 'string')
    ) {
      throw new Error('Unknown or malformed release asset in response')
    }
    return {
      id: asset.id,
      name: asset.name,
      state: asset.state,
      content_type: asset.content_type,
      size: asset.size,
      digest: asset.digest ?? null,
    }
  })

  return { id: value.id, tag_name: value.tag_name, draft: value.draft, assets }
}

export function checkRelease(release: Release, config: Config) {
  if (release.id !== config.releaseId) {
    throw new Error(`Got release ${release.id}, expected ${config.releaseId}`)
  }
  if (release.tag_name !== config.expectedTag) {
    throw new Error(`Release ${release.id} has tag ${release.tag_name}, expected ${config.expectedTag}`)
  }
  if (release.draft) {
    throw new Error(`Release ${release.id} is a draft`)
  }
}

export function selectAssets(release: Release): { ready: VerifiedAsset[]; pending: ExpectedAssetName[] } {
  const ready: VerifiedAsset[] = []
  const pending: ExpectedAssetName[] = []

  for (const name of EXPECTED_ASSET_NAMES) {
    const matches = release.assets.filter((asset) => asset.name === name)
    // Edge case
    if (matches.length > 1) {
      throw new Error(`Release ${release.id} has ${matches.length} assets named ${name}`)
    }

    const asset = matches.at(0)
    // Wait (mark it pending) until GitHub add digest
    if (asset?.state !== 'uploaded' || asset.digest === null) {
      pending.push(name)
      continue
    }

    if (asset.content_type !== 'application/zip') {
      throw new Error(`Asset ${name} has content type ${asset.content_type}, expected application/zip`)
    }
    if (!Number.isSafeInteger(asset.size) || asset.size <= 0) {
      throw new Error(`Asset ${name} has invalid size ${asset.size}`)
    }
    const sha256 = DIGEST_REGEX.exec(asset.digest)?.[1]
    if (sha256 === undefined) {
      throw new Error(`Asset ${name} has unsupported digest ${asset.digest}`)
    }

    ready.push({ id: asset.id, name, size: asset.size, sha256 })
  }

  return { ready, pending }
}

function headers(token: string, accept: string) {
  return {
    Accept: accept,
    Authorization: `Bearer ${token}`,
    'User-Agent': USER_AGENT,
    'X-GitHub-Api-Version': GITHUB_API_VERSION,
  }
}

async function fetchOk(deps: Deps, url: string, init: RequestInit) {
  const response = await deps.fetch(url, init)
  if (!response.ok) {
    const body = (await response.text()).slice(0, 500)
    throw new Error(`GET ${url} failed with ${response.status}: ${body}`)
  }
  return response
}

export function sha256Hex(data: Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

async function fetchReleaseAssets(config: Config, deps: Deps) {
  const url = releaseUrl(config.repository, config.releaseId)
  const response = await fetchOk(deps, url, { headers: headers(config.token, 'application/vnd.github+json') })
  const release = parseRelease(await response.json())
  checkRelease(release, config)

  return selectAssets(release)
}

async function waitForAssets(config: Config, deps: Deps): Promise<VerifiedAsset[]> {
  const deadline = deps.now() + config.waitSeconds * 1000
  let assets = await fetchReleaseAssets(config, deps)

  while (assets.pending.length > 0) {
    if (deps.now() >= deadline) {
      throw new Error(`Timed out after ${config.waitSeconds}s waiting for assets: ${assets.pending.join(', ')}`)
    }
    deps.log(`Waiting for assets: ${assets.pending.join(', ')}`)
    await deps.sleep(config.pollSeconds * 1000)
    assets = await fetchReleaseAssets(config, deps)
  }

  return assets.ready
}

export async function downloadReleaseAssets(config: Config, deps: Deps): Promise<VerifiedAsset[]> {
  const assets = await waitForAssets(config, deps)

  deps.log(`Release ${config.releaseId} (${config.expectedTag}) in ${config.repository}`)

  for (const asset of assets) {
    const response = await fetchOk(deps, assetUrl(config.repository, asset.id), {
      headers: headers(config.token, 'application/octet-stream'),
    })
    const data = Buffer.from(await response.arrayBuffer())

    if (data.length !== asset.size) {
      throw new Error(`Asset ${asset.name} is ${data.length} bytes, expected ${asset.size}`)
    }
    const sha256 = sha256Hex(data)
    if (sha256 !== asset.sha256) {
      throw new Error(`Asset ${asset.name} sha256 ${sha256} does not match digest ${asset.sha256}`)
    }

    await deps.writeFile(asset.name, data)
    deps.log(`${asset.name} sha256=${sha256}`)
  }

  return assets
}
