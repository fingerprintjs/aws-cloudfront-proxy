import {
  assetUrl,
  type Config,
  type Deps,
  downloadReleaseAssets,
  parseConfig,
  type Release,
  type ReleaseAsset,
  releaseUrl,
  selectAssets,
  sha256Hex,
} from './downloadGithubReleaseUtils.ts'

const REPOSITORY = 'fingerprintjs/aws-cloudfront-proxy'
const TAG = '@fingerprint/aws-cloudfront-proxy@2.3.0'
const RELEASE_ID = 1234

const ZIPS = {
  'lambda_latest.zip': Buffer.from('lambda zip'),
  'mgmt_lambda_latest.zip': Buffer.from('mgmt zip'),
}

function asset(id: number, name: keyof typeof ZIPS, overrides: Partial<ReleaseAsset> = {}): ReleaseAsset {
  return {
    id,
    name,
    state: 'uploaded',
    content_type: 'application/zip',
    size: ZIPS[name].length,
    digest: `sha256:${sha256Hex(ZIPS[name])}`,
    ...overrides,
  }
}

function release(overrides: Partial<Release> = {}): Release {
  return {
    id: RELEASE_ID,
    tag_name: TAG,
    draft: false,
    assets: [asset(1, 'lambda_latest.zip'), asset(2, 'mgmt_lambda_latest.zip')],
    ...overrides,
  }
}

const config: Config = {
  repository: REPOSITORY,
  token: 'token',
  releaseId: RELEASE_ID,
  expectedTag: TAG,
  outDir: '.',
  waitSeconds: 60,
  pollSeconds: 15,
}

function createDeps(releases: Release[], assetBodies: Record<string, Buffer | number> = {}) {
  let clock = 0
  let releaseCalls = 0
  const written: Record<string, Buffer> = {}
  const requests: Array<{ url: string; init: RequestInit }> = []

  const bodies: Record<string, Buffer | number> = {
    [assetUrl(REPOSITORY, 1)]: ZIPS['lambda_latest.zip'],
    [assetUrl(REPOSITORY, 2)]: ZIPS['mgmt_lambda_latest.zip'],
    ...assetBodies,
  }

  const deps: Deps = {
    fetch: vi.fn((url: string, init: RequestInit) => {
      requests.push({ url, init })
      if (url === releaseUrl(REPOSITORY, RELEASE_ID)) {
        const body = releases[Math.min(releaseCalls++, releases.length - 1)]
        return Promise.resolve(new Response(JSON.stringify(body)))
      }
      const body = bodies[url] as Buffer | number | undefined
      if (body === undefined) {
        return Promise.resolve(new Response('Not Found', { status: 404 }))
      }
      if (typeof body === 'number') {
        return Promise.resolve(new Response('error', { status: body }))
      }
      return Promise.resolve(new Response(new Uint8Array(body)))
    }),
    sleep: vi.fn((ms: number) => {
      clock += ms
      return Promise.resolve()
    }),
    now: () => clock,
    writeFile: vi.fn((name, data: Buffer) => {
      written[name] = data
      return Promise.resolve()
    }),
    log: () => {},
  }

  return { deps, written, requests }
}

describe('parseConfig', () => {
  const env = {
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_TOKEN: 'token',
    RELEASE_ID: String(RELEASE_ID),
    EXPECTED_TAG: TAG,
  }

  it('reads the workflow context', () => {
    expect(parseConfig(env)).toEqual({ ...config, waitSeconds: 600 })
  })

  it.each(['GITHUB_REPOSITORY', 'GITHUB_TOKEN', 'RELEASE_ID', 'EXPECTED_TAG'])('requires %s', (name) => {
    expect(() => parseConfig({ ...env, [name]: '' })).toThrow(`${name} is not set`)
  })

  it.each(['fingerprintjs', 'fingerprintjs/aws-cloudfront-proxy/releases', '../x/y', 'a/b?c'])(
    'rejects repository %s',
    (repository) => {
      expect(() => parseConfig({ ...env, GITHUB_REPOSITORY: repository })).toThrow('owner/repo')
    }
  )

  it.each(['abc', '12/../34', '-1', '0', '1e3'])('rejects release id %s', (releaseId) => {
    expect(() => parseConfig({ ...env, RELEASE_ID: releaseId })).toThrow('RELEASE_ID')
  })

  it('treats empty optional values as unset', () => {
    expect(parseConfig({ ...env, ASSET_WAIT_SECONDS: '', OUT_DIR: '' })).toMatchObject({
      waitSeconds: 600,
      outDir: '.',
    })
  })

  it.each([
    ['0', 0],
    ['30', 30],
  ])('accepts asset wait %s', (waitSeconds, expected) => {
    expect(parseConfig({ ...env, ASSET_WAIT_SECONDS: waitSeconds }).waitSeconds).toBe(expected)
  })

  it.each(['-1', 'abc', '1.5', '1e3', ' '])('rejects asset wait %j', (waitSeconds) => {
    expect(() => parseConfig({ ...env, ASSET_WAIT_SECONDS: waitSeconds })).toThrow('non-negative integer')
  })
})

describe('selectAssets', () => {
  it('ignores the legacy package.zip and other assets', () => {
    const legacy = { ...asset(3, 'lambda_latest.zip'), name: 'package.zip' }
    const other = { ...asset(4, 'lambda_latest.zip'), name: 'notes.txt' }

    const result = selectAssets(release({ assets: [legacy, other] }))

    expect(result).toEqual({ ready: [], pending: ['lambda_latest.zip', 'mgmt_lambda_latest.zip'] })
  })

  it('reports assets that are not uploaded or have no digest yet as pending', () => {
    const result = selectAssets(
      release({
        assets: [asset(1, 'lambda_latest.zip', { state: 'new' }), asset(2, 'mgmt_lambda_latest.zip', { digest: null })],
      })
    )

    expect(result.pending).toEqual(['lambda_latest.zip', 'mgmt_lambda_latest.zip'])
  })

  it.each([
    [{ content_type: 'application/octet-stream' }, 'content type'],
    [{ size: 0 }, 'invalid size'],
    [{ digest: 'sha512:abc' }, 'unsupported digest'],
  ])('rejects asset with %o', (overrides, message) => {
    const assets = [asset(1, 'lambda_latest.zip', overrides), asset(2, 'mgmt_lambda_latest.zip')]

    expect(() => selectAssets(release({ assets }))).toThrow(message)
  })

  it('rejects duplicate asset names', () => {
    const assets = [asset(1, 'lambda_latest.zip'), asset(5, 'lambda_latest.zip'), asset(2, 'mgmt_lambda_latest.zip')]

    expect(() => selectAssets(release({ assets }))).toThrow('2 assets named lambda_latest.zip')
  })
})

describe('downloadReleaseAssets', () => {
  it('downloads both assets from the current repository by id with authentication', async () => {
    const { deps, written, requests } = createDeps([release()])

    const assets = await downloadReleaseAssets(config, deps)

    expect(assets.map((a) => a.name)).toEqual(['lambda_latest.zip', 'mgmt_lambda_latest.zip'])
    expect(written).toEqual(ZIPS)
    expect(requests.map((r) => r.url)).toEqual([
      `https://api.github.com/repos/${REPOSITORY}/releases/${RELEASE_ID}`,
      `https://api.github.com/repos/${REPOSITORY}/releases/assets/1`,
      `https://api.github.com/repos/${REPOSITORY}/releases/assets/2`,
    ])
    for (const { init } of requests) {
      expect(init.headers).toMatchObject({ Authorization: 'Bearer token' })
    }
  })

  it('never puts the tag in a URL', async () => {
    const { deps, requests } = createDeps([release({ tag_name: '../../evil' })])

    await expect(downloadReleaseAssets({ ...config, expectedTag: '../../evil' }, deps)).resolves.toHaveLength(2)
    expect(requests.every((r) => !r.url.includes('evil'))).toBe(true)
  })

  it('waits for assets uploaded after the release was published', async () => {
    const { deps, written } = createDeps([
      release({ assets: [] }),
      release({ assets: [asset(1, 'lambda_latest.zip')] }),
      release(),
    ])

    await downloadReleaseAssets(config, deps)

    expect(deps.sleep).toHaveBeenCalledTimes(2)
    expect(Object.keys(written)).toEqual(['lambda_latest.zip', 'mgmt_lambda_latest.zip'])
  })

  it('fails when an asset never appears', async () => {
    const { deps, written } = createDeps([release({ assets: [asset(1, 'lambda_latest.zip')] })])

    await expect(downloadReleaseAssets(config, deps)).rejects.toThrow(
      'Timed out after 60s waiting for assets: mgmt_lambda_latest.zip'
    )
    expect(written).toEqual({})
  })

  it('fails when the release request fails', async () => {
    const { deps } = createDeps([release()])
    const otherRelease = { ...config, releaseId: 999 }

    await expect(downloadReleaseAssets(otherRelease, deps)).rejects.toThrow('failed with 404')
  })

  it.each([
    [{ tag_name: 'v9.9.9' }, 'has tag v9.9.9'],
    [{ id: 999 }, 'Got release 999'],
    [{ draft: true }, 'is a draft'],
  ])('fails for release %o', async (overrides, message) => {
    const { deps } = createDeps([release(overrides)])

    await expect(downloadReleaseAssets(config, deps)).rejects.toThrow(message)
  })

  it('fails when an asset download fails', async () => {
    const { deps, written } = createDeps([release()], { [assetUrl(REPOSITORY, 2)]: 502 })

    await expect(downloadReleaseAssets(config, deps)).rejects.toThrow('failed with 502')
    expect(Object.keys(written)).toEqual(['lambda_latest.zip'])
  })

  it('fails when the downloaded bytes do not match the digest', async () => {
    const tampered = Buffer.from('lambda zap')
    const { deps, written } = createDeps([release()], { [assetUrl(REPOSITORY, 1)]: tampered })

    await expect(downloadReleaseAssets(config, deps)).rejects.toThrow('does not match digest')
    expect(written).toEqual({})
  })

  it('fails when the download is truncated', async () => {
    const { deps } = createDeps([release()], { [assetUrl(REPOSITORY, 1)]: Buffer.alloc(0) })

    await expect(downloadReleaseAssets(config, deps)).rejects.toThrow('is 0 bytes')
  })
})
