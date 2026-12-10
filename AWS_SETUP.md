# AWS account connection setup

## Customer-side role

Create a dedicated IAM role in the customer account. The role trust policy should trust only the CloudBill platform role and require the unique External ID generated for that specific connection. Do not trust the AWS root user and do not create long-lived access keys.

Illustrative trust relationship (replace the principal with the exact CloudBill role ARN and external ID with the per-connection value):

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "AWS": "arn:aws:iam::PLATFORM_ACCOUNT_ID:role/CloudBillPlatformRole" },
    "Action": "sts:AssumeRole",
    "Condition": { "StringEquals": { "sts:ExternalId": "UNIQUE_CONNECTION_EXTERNAL_ID" } }
  }]
}
```

Attach only read-only billing permissions needed by the enabled adapter. Cost Explorer commonly requires `ce:GetCostAndUsage`, `ce:GetCostAndUsageWithResources` only if resource-level data is enabled, `ce:GetDimensionValues`, `ce:GetTags`, and `ce:GetCostForecast` only if forecast API is used. Add CUR S3 read permissions separately and only when the customer opts into CUR ingestion. Verify current AWS service authorization requirements before production rollout.

## Platform configuration

Set `AWS_REGION` in the server environment and attach a platform IAM role to the runtime using the AWS SDK default credential provider chain (for example, an ECS task role or EC2 instance profile). That runtime role must have narrowly scoped `sts:AssumeRole` permission for customer role ARNs under a controlled account/role policy. Do not configure static AWS access keys in the browser or commit them to source control.

## Verification

The authenticated `POST /api/aws/verify` route accepts the workspace ID, account ID, and challenge External ID. It loads the stored role ARN, validates the challenge, assumes the customer role, checks the assumed ARN account ID, and probes Cost Explorer read access. It persists connection status and audit events; it does not yet start scheduled billing synchronization.

## Revocation

Customers can remove the CloudBill principal from the trust policy or delete the role. CloudBill should mark the connection revoked after a failed re-verification and stop scheduled syncs. Do not attempt to mutate customer resources.

## CloudBill connection challenge workflow

CloudBill's authenticated API generates the External ID; do not invent one manually. An Owner/Admin calls `POST /api/aws/connections` with the workspace ID, AWS account ID, and customer role ARN. The response contains a one-time External ID that expires after 24 hours and must be copied into the role trust policy. The server persists only a SHA-256 hash plus AES-256-GCM encrypted ciphertext. The key comes from `APP_ENCRYPTION_KEY` and must be a base64-encoded 32-byte value.

After the role trust policy and read-only Cost Explorer permissions are in place, call `POST /api/aws/verify` with the workspace ID, AWS account ID, and External ID. The server validates the challenge, calls STS AssumeRole, checks the assumed account identity, and makes a Cost Explorer read request. Only after both succeed is the connection marked ACTIVE. If validation fails, the account is marked ERROR and a fresh challenge can be generated.

The current API uses the configured server AWS identity to call STS. Configure that identity through the deployment's IAM role/credential provider chain; do not put platform AWS access keys in browser code or commit them to `.env`.

## On-demand billing synchronization

After an account is ACTIVE, an Owner, Admin, or Analyst can call `POST /api/aws/sync` with the workspace ID and AWS account ID. Optional `start` and `end` dates use ISO `YYYY-MM-DD` and the end date is exclusive; optional `metric` is one of `UnblendedCost`, `BlendedCost`, `AmortizedCost`, or `NetAmortizedCost`. Without dates, CloudBill syncs from the start of the previous UTC month through the current UTC day (exclusive end), so both the previous-month and current-month dashboard views can be populated. The current MVP stores daily SERVICE-grouped Cost Explorer rows. The API replaces the selected metric/date slice only after a successful fetch, so a failed AWS request does not erase previously stored data.

`GET /api/costs?organizationId=…` returns only persisted costs from ACTIVE AWS accounts in that organization. It supports `accountId`, `start`, `end`, and `metric` query parameters. Monetary values are returned as decimal strings; the dashboard formats these values for display. This is an on-demand MVP: scheduled sync, CUR/Data Exports ingestion, and resource-level usage data are not yet available.


## Amazon Bedrock assistant permissions

If enabling `/ai-assistant`, configure `BEDROCK_REGION` and `BEDROCK_MODEL_ID` and grant the CloudBill runtime role `bedrock:InvokeModel` only for the approved model ARN in that region. No Bedrock credentials are stored in the application. The assistant sends only server-calculated billing aggregates and user questions; it does not receive AWS credentials or resource secrets.


## Optional EC2 utilization inspection (CloudWatch)

The Recommendations workspace includes an on-demand, read-only EC2 utilization evidence check. It assumes the existing customer role, lists running EC2 instances in the region selected by the user, and reads hourly CPU, network-in/out, EBS read/write, and status-check metrics in the `AWS/EC2` namespace for the preceding 14 days. It inspects at most 25 instances per request and rate-limits checks. It does not persist instance inventory or metric samples and does not modify customer resources.

For this optional feature, add these read-only actions to the customer role policy (separate from the Cost Explorer permissions). The same `GetMetricStatistics` action is used for the expanded metrics:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "CloudBillReadOnlyEc2CpuInspection",
    "Effect": "Allow",
    "Action": [
      "ec2:DescribeInstances",
      "cloudwatch:GetMetricStatistics",
      "cloudwatch:ListMetrics"
    ],
    "Resource": "*"
  }]
}
```

The application currently checks one account and one region per request. A low-CPU flag requires at least 168 hourly datapoints over the 14-day window, average CPU at or below 10%, and observed peak CPU at or below 40%. These are conservative investigation thresholds, not rightsizing recommendations. CPU alone cannot establish idleness: disk I/O, network, application demand, schedules, and workload owner context still require contextual review. Optional guest memory and filesystem evidence is available only through a configured CloudWatch Agent publishing `CWAgent` `mem_used_percent` and `disk_used_percent` with an `InstanceId` dimension; CloudBill discovers those metrics with `cloudwatch:ListMetrics`, reads up to 10 filesystem series, and leaves missing metrics unavailable. Instances without sufficient CPU metrics receive no conclusion.


### Optional EC2 telemetry inspection

The Recommendations page can request read-only 14-day EC2 CloudWatch evidence for a selected account and region. The customer role requires `ec2:DescribeInstances`, `cloudwatch:GetMetricStatistics`, and `cloudwatch:ListMetrics`. The check reads `CPUUtilization`, `NetworkIn`, `NetworkOut`, `EBSReadBytes`, `EBSWriteBytes`, and `StatusCheckFailed` in the `AWS/EC2` namespace. It does not stop, resize, or modify resources. Guest memory and filesystem metrics are not standard EC2 metrics; they require a separately installed and configured CloudWatch Agent. When present, CloudBill discovers `mem_used_percent` and `disk_used_percent` with `cloudwatch:ListMetrics` and reads the resulting series with `cloudwatch:GetMetricStatistics`.

## Optional RDS utilization inspection (CloudWatch)

The Recommendations workspace can inspect RDS DB instances in one selected account and region. The check lists up to 25 DB instances and reads hourly `AWS/RDS` CPU utilization, database connections, free storage, freeable memory, read/write IOPS, and read/write latency for the previous 14 days. It is read-only, rate-limited, and does not persist raw metrics or modify databases.

Add these optional read-only actions to the customer role only when enabling this feature:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Sid": "CloudBillReadOnlyRdsInspection",
    "Effect": "Allow",
    "Action": [
      "rds:DescribeDBInstances",
      "cloudwatch:GetMetricStatistics"
    ],
    "Resource": "*"
  }]
}
```

A low-activity review label requires at least 168 hourly datapoints for both CPU and database connections, average CPU at or below 10%, observed peak CPU at or below 40%, average connections at or below 5, and observed peak connections at or below 20. This is only a prompt to review schedules, application demand, failover design, and service-level objectives; it is not proof that a database is idle or safe to resize. Metrics vary by engine and deployment configuration, and unavailable metrics are not treated as zero.

## AWS API retry behavior

The EC2, RDS, and CloudWatch SDK clients are configured for four total attempts using the AWS SDK standard retry strategy. Retryable throttling and transient service errors may therefore be retried automatically. Authorization, invalid-parameter, and other non-retryable errors still fail the inspection and should be corrected in the customer role or request configuration. Mocked adapter tests verify the retry budget and pagination behavior; they do not prove live IAM permissions or exercise the SDK's internal retry middleware.
