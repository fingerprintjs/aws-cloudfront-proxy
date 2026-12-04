#!/bin/bash
set -euo pipefail

# Usage: `verifyPackages.sh <dir>`
# Required environment variables:
# - LAMBDA_SHA=<sha256 hex>
# - MGMT_LAMBDA_SHA=<sha256 hex>
# Single line usage: `LAMBDA_SHA=<sha256 hex> MGMT_LAMBDA_SHA=<sha256 hex> verifyPackages.sh <dir>`

dir=${1:?usage: verifyPackages.sh <dir>}

check() {
  local file="$dir/$1"
  local expected="$2"

  if [[ ! "$expected" =~ ^[0-9a-f]{64}$ ]]; then
    echo "::error::Expected sha256 for $1 is not a sha256: '$expected'"
    exit 1
  fi
  if [ ! -s "$file" ]; then
    echo "::error::$file is missing or empty"
    exit 1
  fi

  local actual
  actual=$(sha256sum "$file" | cut -d ' ' -f 1)
  if [ "$actual" != "$expected" ]; then
    echo "::error::sha256 mismatch for $file: got $actual, expected $expected"
    exit 1
  fi

  echo "$file sha256=$actual"
}

check lambda_latest.zip "${LAMBDA_SHA:-}"
check mgmt_lambda_latest.zip "${MGMT_LAMBDA_SHA:-}"
