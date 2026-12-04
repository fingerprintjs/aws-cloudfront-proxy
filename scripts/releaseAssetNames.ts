export const PROXY_LAMBDA_ASSET_NAME = 'lambda_latest.zip'
export const MGMT_LAMBDA_ASSET_NAME = 'mgmt_lambda_latest.zip'
export const EXPECTED_ASSET_NAMES = [PROXY_LAMBDA_ASSET_NAME, MGMT_LAMBDA_ASSET_NAME] as const
export type ExpectedAssetName = (typeof EXPECTED_ASSET_NAMES)[number]
