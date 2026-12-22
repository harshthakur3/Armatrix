# Deploy Armatrix to AWS

Armatrix uses one EC2 virtual machine to run its React frontend and Express backend in a Docker container. Caddy serves the site over HTTPS and forwards requests to the app. The existing Supabase project continues to handle authentication, data, and STL storage.

```mermaid
flowchart LR
  PR[Pull request] --> CI[GitHub Actions CI]
  CI --> Merge[Merge to main]
  Merge --> Build[Verify and build Docker image]
  Build --> ECR[Amazon ECR]
  Build --> SSM[AWS Systems Manager]
  ECR --> EC2[EC2 with Docker]
  SSM --> EC2
  User[Browser] -->|HTTPS| EC2
  User --> Supabase
  EC2 --> Supabase
```

Docker packages the app and its Node.js dependencies into an image. A running instance of an image is a container. ECR stores the images, so the EC2 machine only needs to download and run each new release. GitHub Actions authenticates with a short-lived AWS IAM role.

## 1. Create the AWS account

1. Open [AWS Free Tier](https://aws.amazon.com/free/) and sign up. If offered a choice of signup experiences, the advanced option gives you direct control over IAM and networking for this setup. Select the **Free plan**.
2. Complete the requested contact, card and identity verification in AWS. Enable MFA for the account login.
3. In your account's AWS Settings or Billing and Cost Management dashboard, check the plan, credit balance and expiration date.
4. Choose one AWS region and use it throughout the setup. We suggest `us-east-1` for the low-cost example; if AWS assigns you a different region, use that region.

AWS offers eligible new accounts $100 in starting credits and up to $100 more through activities. The Free plan lasts up to six months or until its credits run out. An always-running `t3.micro`, IPv4 address, 12 GB disk and small image registry would have a rough usage cost of $12–14/month in `us-east-1` before credits, taxes or significant traffic. AWS pricing varies by region, and a domain is separate. Check the [AWS Free Tier FAQ](https://aws.amazon.com/free/free-tier-faqs/) and [AWS pricing calculator](https://calculator.aws/).

## 2. Claim a domain

If you have an approved [GitHub Student Developer Pack](https://education.github.com/pack), open the [student .tech offer](https://get.tech/github-student-developer-pack). Search for `armvector.tech`, verify that it is a standard domain and that the first year costs $0, then claim it using your GitHub account. Check the renewal price. If the name is unavailable, select a different available one.

If you need something that stays free, you can instead claim an available subdomain from [Duck DNS](https://www.duckdns.org/). The stack accepts either kind of hostname.

## 3. Create infrastructure

Download or locate `deploy/aws-stack.yml` in this repository.

1. Sign into the [AWS console](https://console.aws.amazon.com/) and open **CloudFormation** in your selected region.
2. Choose **Create stack**, then **With new resources (standard)**.
3. Select **Choose an existing template**, **Upload a template file** and upload `deploy/aws-stack.yml`. Choose **Next**.
4. Use `armatrix-production` as the stack name. Enter your website hostname in **Domain**, for example `armvector.tech`. Leave the other values at their defaults unless you need the larger `t3.small` instance.
5. Continue through the stack options. On the review screen, acknowledge creation of IAM resources and choose **Submit**.
6. Wait for `CREATE_COMPLETE`. Open the **Outputs** tab and keep it available.

The stack creates the VPC, EC2 instance, fixed public address, security group, private ECR registry and IAM roles. It assumes this is the first GitHub OIDC provider created in your AWS account. If an existing provider causes a conflict, use that provider in the stack instead.

To check server initialization, go to EC2, select `armatrix-production`, choose **Connect**, and open **Session Manager** once it is available. Run `sudo test -x /opt/armatrix/deploy.sh && sudo docker ps`. The proxy container should appear. If it does not, inspect `sudo tail -n 100 /var/log/cloud-init-output.log`.

## 4. Point DNS to AWS

In your domain registrar's DNS settings, create an A record for the hostname you entered into CloudFormation. For an apex domain, the name is usually `@`. Use the stack output `PublicIP` as the value. Remove conflicting DNS records for that hostname if the registrar added parking records. For Duck DNS, update your subdomain's IPv4 address to the `PublicIP` output.

Wait for DNS to resolve to the new IP. Caddy will automatically obtain and renew a public TLS certificate for your hostname.

## 5. Configure GitHub Actions

Open [the repository's Actions variables](https://github.com/harshthakur3/Armatrix/settings/variables/actions). Under **Repository variables**, create the following entries.

| Variable | Value |
| --- | --- |
| `AWS_REGION` | CloudFormation `AWSRegion` output |
| `AWS_INSTANCE_ID` | CloudFormation `InstanceId` output |
| `AWS_ECR_REPOSITORY` | CloudFormation `EcrRepository` output |
| `AWS_ROLE_ARN` | CloudFormation `GitHubRoleArn` output |
| `PUBLIC_URL` | CloudFormation `PublicURL` output |
| `SUPABASE_URL` | Existing Supabase project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Existing Supabase publishable key |
| `AWS_DEPLOY_ENABLED` | `true` |

The Supabase project URL and publishable key are public client configuration. Do not use a Supabase service-role key, database password, AWS root credentials or AWS access keys.

Push the Dockerfile, workflow and infrastructure changes through GitHub using a pull request. The CI job should pass on the pull request. After merging, the workflow will verify, build, publish and deploy the release. You can also open **Actions → CI / CD → Run workflow** and select `main` for a manual deployment.

## 6. Verify and configure authentication

1. Visit `https://your-domain/health` and check that it returns `{"status":"ok"}`.
2. Visit the main website and sign in with an existing test account. Verify the parts list, upload a test STL, edit and save a seam, then export a weld job.
3. In Supabase, open **Authentication → URL Configuration**. Add `https://your-domain/**` to Redirect URLs. After the new site is ready, set Site URL to `https://your-domain`. Keep existing redirect entries that are still needed.
4. Test the account confirmation flow using the new URL if confirmation emails are enabled.
5. When you're satisfied with the new deployment, you can retire the old Render and Vercel deployments.

## 7. Require CI before merging issues

In the GitHub repo, open **Settings → Rules → Rulesets** (or **Branches → Branch protection rules**). Add a rule for `main` requiring a pull request before merging and requiring the status check `Verify application`. Select that check after the workflow has run at least once. Enable the rule.

For each of your issues, create a feature branch, make the fix, push, and open a pull request to `main`. CI runs lint, unit tests, a production Docker build and HTTP smoke tests. Once CI passes and the PR is merged, the same checks run on `main`, then CD publishes a new Docker image and starts it on EC2. Failed local startup or API smoke checks trigger rollback to the prior container. The pipeline also verifies the public HTTPS endpoint after deployment.

## Local container test

With Docker Desktop running, use PowerShell from the repo root.

```powershell
$env:VITE_SUPABASE_URL = 'https://YOUR_PROJECT.supabase.co'
$env:VITE_SUPABASE_PUBLISHABLE_KEY = 'YOUR_PUBLISHABLE_KEY'
$env:VITE_API_URL = 'http://localhost:3000'
docker build -t armatrix-local --build-arg VITE_SUPABASE_URL --build-arg VITE_SUPABASE_PUBLISHABLE_KEY --build-arg VITE_API_URL .
docker run --rm -p 127.0.0.1:3000:3000 armatrix-local
```

Open `http://localhost:3000` and press Ctrl+C in the terminal when done.

## Ongoing cost and maintenance

Review credit usage and the expiration date in AWS Billing. Create a budget alert, and check any active resources before upgrading to a Paid plan. To remove the AWS deployment entirely, disable `AWS_DEPLOY_ENABLED` in GitHub and delete the CloudFormation stack. Deleting the stack removes its EC2 server, disk, address, registry and images. Your Supabase data is outside the stack. Restore the desired Supabase Site URL and update the DNS record after retirement.
