import pkg from '../package.json' with { type: 'json' }

/**
 * Release builds set `SOURCE_DATE_EPOCH` to the commit time.
 *
 * See: https://reproducible-builds.org/docs/source-date-epoch/
 */
function getBuildYear(): number {
  const epoch = process.env.SOURCE_DATE_EPOCH
  if (epoch === undefined || epoch === '') {
    return new Date().getUTCFullYear()
  }
  if (!/^\d+$/.test(epoch)) {
    throw new Error(`SOURCE_DATE_EPOCH is not a unix timestamp: ${epoch}`)
  }
  return new Date(Number(epoch) * 1000).getUTCFullYear()
}

export function getLicenseBanner(): string {
  return `/**
 * Fingerprint Pro CloudFront Lambda function v${pkg.version} - Copyright (c) FingerprintJS, Inc, ${getBuildYear()} (https://fingerprint.com)
 * Licensed under the MIT (http://www.opensource.org/licenses/mit-license.php) license.
 */`
}
