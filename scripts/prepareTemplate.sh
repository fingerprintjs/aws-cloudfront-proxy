#!/bin/bash
set -euo pipefail

# Prints the CloudFormation template with the management Lambda package replaced by the given S3 key.
# Usage: `prepareTemplate.sh <mgmt lambda S3 key>`

key=${1:?usage: prepareTemplate.sh <mgmt lambda S3 key>}
template="$(dirname "$0")/../cloudformation/template.yml"
current_key='v2/mgmt_lambda_latest.zip'

if [ "$(grep -c "CodeUri: .*/$current_key\$" "$template")" -ne 1 ]; then
  echo "::error::Expected exactly one CodeUri with $current_key in $template" >&2
  exit 1
fi

sed "s#/$current_key\$#/$key#" "$template"
