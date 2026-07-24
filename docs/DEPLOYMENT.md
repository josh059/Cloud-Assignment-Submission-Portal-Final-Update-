# Deploying CASP to AWS

This deploys the whole backend (S3, DynamoDB, Lambda, API Gateway) with
AWS SAM in one command, then pushes the static frontend to its own S3
website bucket.

## Prerequisites

- An AWS account with permission to create the resources above
- [AWS CLI](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html), configured (`aws configure`)
- [AWS SAM CLI](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/install-sam-cli.html)
- Python 3.12 (matches the Lambda runtime)
- A sender email address you can verify in Amazon SES for submission alerts (any inbox you control works for testing)

## 0. Verify a sender email in SES

Before deploying, verify the "from" address CASP will send confirmation
emails from:

```bash
aws ses verify-email-identity --email-address no-reply@yourdomain.com
```

Click the confirmation link AWS emails you. You'll pass this address in
as the `SenderEmail` parameter below. Note that new AWS accounts start
in the **SES sandbox**, which only delivers to addresses that are also
verified — verify a test recipient address too, or request production
access later (SES console → Account dashboard → Request production access).

## 1. Deploy the backend

```bash
cd infrastructure
sam build
sam deploy --guided
```

During the guided deploy, accept the defaults or set:

| Prompt                          | Suggested value                     |
|----------------------------------|--------------------------------------|
| Stack Name                       | `casp-dev`                           |
| AWS Region                       | e.g. `eu-west-1`                     |
| Parameter EnvironmentName        | `dev`                                |
| Parameter AllowedOrigin          | `*` for now (tighten later, see below) |
| Parameter SenderEmail            | the SES-verified address from step 0   |
| Confirm changes before deploy    | Y                                    |
| Allow SAM CLI IAM role creation  | Y                                    |
| Save arguments to samconfig.toml | Y                                    |

When it finishes, note the **Outputs** section — you'll need:

- `ApiEndpoint` — the base URL for the REST API
- `FrontendWebsiteUrl` — where the frontend will be reachable
- `SubmissionsBucketName`
- `AssignmentsTableName`
- `UserPoolId` — the Cognito User Pool ID
- `UserPoolClientId` — the Cognito App Client ID

For future deploys, just run `sam deploy` (no `--guided`).

## 2. Point the frontend at your API and User Pool

Open `frontend/js/config.js` and set your real `ApiEndpoint`:

```js
window.CASP_CONFIG = {
  API_BASE_URL: "https://abc123xyz.execute-api.eu-west-1.amazonaws.com/dev",
};
```

Open `frontend/js/cognito-config.js` and set the `UserPoolId` / `UserPoolClientId` outputs:

```js
window.CASP_COGNITO = {
  REGION: "eu-west-1",
  USER_POOL_ID: "eu-west-1_XXXXXXXXX",
  CLIENT_ID: "XXXXXXXXXXXXXXXXXXXXXXXXXX",
};
```

## 3. Upload the frontend to S3

```bash
cd ../frontend
aws s3 sync . s3://<FrontendBucketName-from-outputs> \
  --exclude ".DS_Store"
```

Visit the `FrontendWebsiteUrl` from the stack outputs — you'll land on
`login.html`; create a student and a lecturer account from `signup.html`
to try both roles. Signed-in students land on `/`, and signed-in
lecturers land on `/dashboard.html`, automatically.

## 4. (Recommended) Lock down CORS

Once you know your frontend's website URL, redeploy with that value
instead of `*` so only your site can call the API:

```bash
sam deploy --parameter-overrides AllowedOrigin="http://casp-frontend-dev-<account-id>.s3-website-<region>.amazonaws.com"
```

## 5. (Optional) Add HTTPS + a custom domain

The S3 static website endpoint is HTTP-only. For production, put
CloudFront in front of the `FrontendBucket` (with an Origin Access
Control) and attach an ACM certificate + Route 53 record for a custom
domain. This isn't required to get the app working end to end.

## Updating the app later

- **Backend code change:** edit the file in `backend/functions/`, then
  re-run `sam build && sam deploy` from `infrastructure/`.
- **Frontend change:** edit the HTML/CSS/JS, then re-run the `aws s3
  sync` command from step 3.

## Tearing everything down

```bash
cd infrastructure
sam delete
```

This removes the Lambda functions, API Gateway, DynamoDB table, and
both S3 buckets. Empty the buckets first if `sam delete` reports they
aren't empty (`aws s3 rm s3://<bucket-name> --recursive`).
