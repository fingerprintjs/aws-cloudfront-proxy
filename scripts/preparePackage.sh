#!/bin/bash
set -euo pipefail

export TZ=UTC

# Zip stores each file's mtime, fix it so every build writes the same header
ZIP_EPOCH=198001010000

cd dist

files=(fingerprintjs-pro-cloudfront-lambda-function.js fingerprintjs-pro-cloudfront-mgmt-lambda-function.js)
for file in "${files[@]}"; do
  test -s "$file"
  chmod 644 "$file"
  touch -t "$ZIP_EPOCH" "$file"
done

rm -f lambda_latest.zip mgmt_lambda_latest.zip
# -X: No extra fields (like uid/gid)
# -D: No directory entries
zip -X -D lambda_latest.zip fingerprintjs-pro-cloudfront-lambda-function.js
zip -X -D mgmt_lambda_latest.zip fingerprintjs-pro-cloudfront-mgmt-lambda-function.js

mv lambda_latest.zip ../
mv mgmt_lambda_latest.zip ../
