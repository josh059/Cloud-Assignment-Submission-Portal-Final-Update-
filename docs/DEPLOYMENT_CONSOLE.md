# Deploying CASP via the AWS Console (no CLI required)

This walks through hosting the whole CASP stack by clicking through the
AWS Management Console — no SAM, no terminal. It takes about 90 minutes
the first time (longer than before, since this version adds sign-in for
both students and lecturers, plus email alerts). Do the sections in
order — later steps reference resources created in earlier ones.

Throughout, replace `<your-account-id>` and pick one AWS Region (e.g.
`eu-west-1` or `us-east-1`) and stick with it for every resource below.

---

## 1. Create the Cognito User Pool

This is what authenticates students and lecturers and decides which
dashboard each one lands on.

1. Console → **Amazon Cognito** → **User pools** → **Create user pool**.
2. **Configure sign-in experience**: authentication provider = Cognito user pool. Under "Cognito user pool sign-in options", check **Email**. Next.
3. **Configure security requirements**: leave the default password policy, or tighten it if you like (min. 8 characters, at least one number and one uppercase letter is a sensible minimum). No MFA needed for this project. Next.
4. **Configure sign-up experience**:
   - Self-registration: **Enable**.
   - Cognito-assisted verification: **Send email**.
   - Required attributes: check **name**.
   - **Custom attributes → Add custom attribute** — add two:
     - `role` — String, Min 1 / Max 20.
     - `user_id` — String, Min 1 / Max 64.
   - Next.
5. **Configure message delivery**: use "Send email with Cognito" (fine for testing; for production, switch this to Amazon SES later). Next.
6. **Integrate your app**:
   - User pool name: `casp-users`.
   - Hosted authentication pages: **not needed** — we're using our own sign-in pages, not the Cognito Hosted UI.
   - **App client** → Create an app client:
     - App type: **Public client**.
     - App client name: `casp-app-client`.
     - **Don't generate a client secret** (leave unchecked).
   - Next → **Create user pool**.
7. Once created, open the pool → note the **User pool ID** (top of the page) and go to **App integration** tab → scroll to **App clients** → open `casp-app-client` → note the **Client ID**. You'll paste both into the frontend shortly.
8. Still on the app client page, click **Edit** under "Authentication flows" and make sure **ALLOW_USER_SRP_AUTH** and **ALLOW_REFRESH_TOKEN_AUTH** are checked. Save changes.

---

## 2. Create the two S3 buckets

### 2a. Submissions bucket (private, stores the actual files)

1. Console → **S3** → **Create bucket**.
2. Bucket name: `casp-submissions-<your-account-id>`.
3. Region: your chosen region.
4. **Block Public Access settings**: leave all four boxes **checked**.
5. **Bucket Versioning**: Enable.
6. **Default encryption**: Enable, SSE-S3 (AES-256).
7. Create bucket.

### 2b. Frontend bucket (public, hosts the website)

1. **Create bucket** again.
2. Bucket name: `casp-frontend-<your-account-id>`.
3. **Block Public Access settings**: uncheck **Block all public access** (confirm the warning).
4. Everything else default → Create bucket.
5. Open the bucket → **Properties** tab → **Static website hosting** → **Edit**.
6. Enable it. Index document: `index.html`. Error document: `index.html`. Save.
7. Note the **Bucket website endpoint** URL — you'll need it later.
8. **Permissions** tab → **Bucket policy** → **Edit** → paste:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadForWebsite",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::casp-frontend-<your-account-id>/*"
    }
  ]
}
```

Save changes.

---

## 3. Create the DynamoDB table

1. Console → **DynamoDB** → **Tables** → **Create table**.
2. Table name: `casp-assignments`.
3. Partition key: `submissionId` (String).
4. Table settings: **Customize settings** → Capacity mode: **On-demand**.
5. Create table.
6. Once `Active`, open it → **Indexes** tab → **Create index**.
7. Partition key: `courseCode` (String). Sort key: `submittedAt` (String).
8. Index name: `CourseIndex`. Projected attributes: **All**.
9. Create index.

---

## 4. Verify a sender email address in SES (for submission alerts)

1. Console → **Amazon SES** → **Verified identities** → **Create identity**.
2. Identity type: **Email address**. Enter the address you want confirmation emails to come *from* (e.g. `no-reply@yourdomain.com`, or your own email if you're just testing).
3. Create identity, then open the confirmation email AWS sends to that address and click the verification link.
4. **Important — SES sandbox:** new AWS accounts start in the SES *sandbox*, which only allows sending **to** addresses that are *also* verified. For testing, go back to **Verified identities → Create identity** and verify a couple of student email addresses too, so you can see the alert emails arrive. When you're ready for real students to receive alerts without pre-verifying their address, request **production access** under **SES → Account dashboard → Request production access**.

---

## 5. Create the IAM policy and role the Lambdas will share

1. Console → **IAM** → **Policies** → **Create policy** → **JSON** tab.
2. Paste (swap in your account ID and region):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::casp-submissions-<your-account-id>/*"
    },
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:PutItem",
        "dynamodb:GetItem",
        "dynamodb:Scan",
        "dynamodb:Query"
      ],
      "Resource": [
        "arn:aws:dynamodb:<region>:<your-account-id>:table/casp-assignments",
        "arn:aws:dynamodb:<region>:<your-account-id>:table/casp-assignments/index/CourseIndex"
      ]
    },
    {
      "Effect": "Allow",
      "Action": ["ses:SendEmail", "ses:SendRawEmail"],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      "Resource": "arn:aws:logs:<region>:<your-account-id>:*"
    }
  ]
}
```

3. Next → name it `CaspLambdaPolicy` → Create policy.

### Create the shared execution role

1. **IAM** → **Roles** → **Create role**.
2. Trusted entity: **AWS service** → Use case: **Lambda**.
3. Attach `CaspLambdaPolicy`.
4. Name it `CaspLambdaExecutionRole` → Create role.

---

## 6. Create the three Lambda functions

Repeat for each. For each one:

1. Console → **Lambda** → **Create function** → **Author from scratch**.
2. Runtime: **Python 3.12**.
3. **Change default execution role** → **Use an existing role** → `CaspLambdaExecutionRole`.
4. Create function.
5. In the **Code** tab, delete the placeholder in `lambda_function.py` and paste in the matching file's contents from `backend/functions/` (`upload_handler.py`, `list_handler.py`, or `download_handler.py`).
6. **Runtime settings → Edit** → set **Handler** to match, e.g. `upload_handler.handler`.
7. **Configuration → Environment variables → Edit** → add:
   - `BUCKET_NAME` = `casp-submissions-<your-account-id>`
   - `TABLE_NAME` = `casp-assignments`
   - For `casp-upload` **only**, also add `SENDER_EMAIL` = the address you verified in SES (step 4).
8. **Configuration → General configuration → Edit** → Timeout `15` sec, Memory `256` MB → Save.
9. Click **Deploy**.

| Function name     | Handler                    | Source file            | Extra env var        |
|--------------------|-----------------------------|--------------------------|------------------------|
| `casp-upload`      | `upload_handler.handler`    | `upload_handler.py`     | `SENDER_EMAIL`          |
| `casp-list`        | `list_handler.handler`      | `list_handler.py`       | —                       |
| `casp-download`    | `download_handler.handler`  | `download_handler.py`   | —                       |

---

## 7. Build the API in API Gateway

### 7a. Create the Cognito authorizer first

1. Console → **API Gateway** → **Create API** → **REST API** (not private) → **Build**.
2. API name: `casp-api`. Endpoint type: Regional. Create API.
3. Left sidebar → **Authorizers** → **Create New Authorizer**.
4. Name: `CaspCognitoAuthorizer`. Type: **Cognito**.
5. Cognito User Pool: select `casp-users` (the pool from step 1).
6. Token Source: `Authorization`.
7. Create.

### 7b. Create the `/assignments` resource

8. **Actions → Create Resource**. Resource name: `assignments`. Create.
9. With `/assignments` selected, **Actions → Create Method** → **POST**.
   - Integration type: **Lambda Function**, enable **Lambda Proxy integration**.
   - Lambda Function: `casp-upload`. Save, confirm the permission prompt.
   - After saving, click **Method Request** → **Authorization** → edit (pencil icon) → select `CaspCognitoAuthorizer` → check mark to save.
10. Still on `/assignments`, **Actions → Create Method** → **GET**.
    - Lambda Proxy integration → `casp-list`. Save, confirm.
    - **Method Request → Authorization** → `CaspCognitoAuthorizer`.

### 7c. Create the `/assignments/{submissionId}/download` resource

11. Select `/assignments` → **Actions → Create Resource**. Resource name: `{submissionId}` (type the curly braces). Create.
12. Select `/{submissionId}` → **Actions → Create Resource**. Resource name: `download`. Create.
13. Select `/download` → **Actions → Create Method** → **GET**.
    - Lambda Proxy integration → `casp-download`. Save, confirm.
    - **Method Request → Authorization** → `CaspCognitoAuthorizer`.

### 7d. Enable CORS (and leave OPTIONS un-authenticated)

For **each** of `/assignments` and `/assignments/{submissionId}/download`:

14. Select the resource → **Actions → Enable CORS**.
15. Access-Control-Allow-Origin: `*` for now (tighten later).
16. Access-Control-Allow-Headers: make sure this includes `Authorization` in addition to the defaults — e.g. `'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'`.
17. **Enable CORS and replace existing CORS headers** → confirm.
18. This creates an `OPTIONS` method automatically — leave its authorization as **NONE** (the default). Browsers can't send auth headers on preflight requests, so this method must stay open.

### 7e. Deploy the API

19. **Actions → Deploy API** → New Stage → Stage name: `dev` → Deploy.
20. On the **Stages** page, copy the **Invoke URL** — e.g. `https://abc123xyz.execute-api.eu-west-1.amazonaws.com/dev`. This is your `API_BASE_URL`.

> Any time you change a method or its authorization, redeploy (**Actions → Deploy API**) or the change won't go live.

---

## 8. Configure the frontend

Open these two files from your project and fill in the placeholders:

**`frontend/js/cognito-config.js`** — from step 1.7:

```js
window.CASP_COGNITO = {
  REGION: "eu-west-1",
  USER_POOL_ID: "eu-west-1_XXXXXXXXX",
  CLIENT_ID: "XXXXXXXXXXXXXXXXXXXXXXXXXX",
};
```

**`frontend/js/config.js`** — from step 7e.20:

```js
window.CASP_CONFIG = {
  API_BASE_URL: "https://abc123xyz.execute-api.eu-west-1.amazonaws.com/dev",
};
```

Save both files.

---

## 9. Upload the frontend to S3

1. Console → **S3** → open `casp-frontend-<your-account-id>`.
2. **Upload** → **Add files** for the top-level pages (`index.html`, `dashboard.html`, `login.html`, `signup.html`), and **Add folder** for `css/` and `js/`.
3. Keep the same folder structure — `css/style.css` and everything in `js/` should stay inside those prefixes, not flattened.
4. Upload.

---

## 10. Test it end to end

1. Visit the **Bucket website endpoint** URL → it should land you on `login.html`'s "Create an account" link, or go straight to `signup.html`.
2. **Create a student account**: fill in Full name, role = Student, Student ID, email, password. Submit.
3. Check that email inbox for the verification code, enter it on the confirmation screen.
4. Sign in — you should land on the student upload portal, with your name and ID already filled in (greyed out).
5. Submit a small test file. You should see the "RECEIVED" stamp, and (if SES is set up and the recipient is verified/production access is on) an email confirming the submission.
6. Sign out, then create a **second** account with role = Lecturer.
7. Sign in as the lecturer — you should land on the dashboard, and see the test submission in the table.
8. Click **Download** — it should redirect straight to the file in S3.
9. Try visiting `dashboard.html` directly while signed in as the student (and `index.html` while signed in as the lecturer) — each should immediately redirect you to the other page, since the frontend guard checks your role.

If something fails, check:
- Browser console (F12) for the exact error.
- A `403` from the API almost always means the Cognito authorizer rejected the token, or the `custom:role` claim doesn't match what the Lambda expects — double check the role you chose at sign-up.
- CORS errors usually mean step 7d wasn't redeployed (repeat 7d–7e).
- **Lambda → your function → Monitor → View CloudWatch logs** for server-side errors.
- No confirmation email arriving: check whether SES is still in sandbox mode (step 4) and whether the recipient address is verified.

---

## 11. Tighten security once it's working

- In the API Gateway CORS settings, replace `*` with your exact frontend URL, then redeploy.
- Request SES **production access** before relying on this for real students, otherwise only pre-verified addresses will receive alerts.
- Consider adding **account recovery** (forgot password) via Cognito if you'll use this beyond a demo — it's a small addition to the sign-in page using `CognitoUser.forgotPassword()`.
