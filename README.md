# snoozedb-audit

Finds AWS RDS waste from your terminal, with read-only calls and your own AWS credentials.

**Zero telemetry, runs 100% locally.** No account, no sign-up. The only network calls go to AWS.

![Sample report: Extended Support, off-hours scheduling and orphaned snapshots](docs/screenshot.svg)

## Why now

On 1 March 2027, RDS for PostgreSQL 14 enters paid Extended Support, and the PostgreSQL 12 rate
doubles from $0.10 to $0.20 per vCPU-hour in us-east-1. A `db.r6g.xlarge` Multi-AZ instance on
PostgreSQL 12 goes from about $584 to $1,168 a month, on top of its normal price.

## Usage

Requires Node.js 22 or later. The package is not on npm yet, so do not install `snoozedb-audit` from
there. Run it from source:

```bash
git clone https://github.com/snoozeCorp/snoozedb-audit.git
cd snoozedb-audit
npm ci --ignore-scripts
npm run build
```

```bash
node dist/bin.js --region eu-west-3
```

```bash
node dist/bin.js --all-regions --extended --profile my-sso-profile
```

| Option             | Effect                                                             |
| ------------------ | ------------------------------------------------------------------ |
| `--region <code>`  | Region to scan. Default: your AWS environment or profile.          |
| `--all-regions`    | Scan every region enabled for the account.                         |
| `--profile <name>` | AWS profile, including SSO. Default: the AWS SDK credential chain. |
| `--extended`       | Also check Elastic IPs and EBS volumes.                            |
| `--format <name>`  | `table` (default), `json`, `markdown` or `csv`.                    |
| `--no-cta`         | Hide the SnoozeDB line at the end.                                 |

Exit codes: 0 complete, 1 AWS error or incomplete scan, 2 usage error. Finding waste is not an
error.

## IAM policy

The tool can only call these five actions. A test fails if the code imports any other.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "rds:DescribeDBInstances",
        "rds:DescribeDBSnapshots",
        "ec2:DescribeRegions",
        "ec2:DescribeAddresses",
        "ec2:DescribeVolumes"
      ],
      "Resource": "*"
    }
  ]
}
```

`ec2:DescribeRegions` is only used by `--all-regions`. `ec2:DescribeAddresses` and
`ec2:DescribeVolumes` are only used by `--extended`.

## What it checks

A month is 730 hours. RDS prices come from the public AWS price list and are embedded in the package.
Every report shows their date. With `--format csv`, the date, scan errors and skipped clusters go to
stderr.

**RDS Extended Support.** For RDS for MySQL and PostgreSQL: vCPUs x regional rate x 730, doubled for
Multi-AZ because AWS also bills the standby. Shows the charge today and the next increase.

**Off-hours scheduling.** For instances whose name, or `Name`, `env`, `environment` or `stage` tag,
contains a word such as `dev`, `staging`, `test`, `qa` or `preview`, and no word such as `prod` or
`live`: the on-demand compute saved by running only Monday to Friday, 08:00 to 19:00 (67.3%).
Single-AZ instances with no such word are listed for review, without an amount.

**Orphaned manual snapshots.** Manual snapshots whose source instance no longer exists in the
region, at the regional backup storage price.

**Elastic IPs and EBS volumes** (`--extended`). Unassociated Elastic IPs at $3.65 a month, and
unattached EBS volumes.

## Known limits

- The total only includes exact amounts. Snapshots, EBS volumes outside us-east-1 and future
  increases are shown separately.
- Snapshot costs are upper bounds: AWS bills the stored size, but its API only returns the allocated
  size.
- EBS volumes are priced at us-east-1 storage rates, without provisioned IOPS or throughput.
- Prices are on-demand, without Reserved Instances, credits or private discounts.
- Aurora and Multi-AZ DB clusters are counted but not analyzed.
- Instances in a [state AWS does not bill for compute](https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/accessing-monitoring.html),
  such as `stopped` or `failed`, count as $0.
- AWS has not listed PostgreSQL 14, PostgreSQL 15 or MySQL 8.4 Extended Support rates yet.
  Projections use the rate shared by every other version in the region.
- Profiles that ask for an MFA code are not supported. Export temporary credentials first.

## Development

```bash
npm ci --ignore-scripts
npm run check
```

`npm run update-prices` rebuilds `data/prices.json` from the public AWS price list, without AWS
credentials. The Extended Support dates are in `src/calendar.ts`, with links to the AWS pages.

## License

MIT. Made by the team behind [SnoozeDB](https://snoozedb.com).
