---
'@fingerprint/aws-cloudfront-proxy': minor
---

Add the `CachePolicyId` output to the CloudFormation template and deprecate `CachePolicyName`. The value of `CachePolicyName` is the ID of the cache policy, not its name.
