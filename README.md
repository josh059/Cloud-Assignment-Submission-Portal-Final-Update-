# Cloud Assignment Submission Portal (CASP)

A serverless AWS web app that lets lecturers upload assignment materials,
students download those files before submitting, and students submit their
completed assignments securely from anywhere — with Cognito sign-in for both
roles and an email alert the moment a submission is received.

## What's in this repo

```
casp-app/
├── frontend/                  Static site — auth pages + student portal + lecturer dashboard
│   ├── login.html             Sign in (routes to the right dashboard by role)
│   ├── signup.html            Create account (captures name, role, ID)
│   ├── index.html             Student assignment upload page (student-only)
│   ├── dashboard.html         Lecturer dashboard (lecturer-only)
│   ├── css/style.css
│   └── js/
│       ├── cognito-config.js  Set your Cognito User Pool ID + Client ID here
│       ├── config.js          Set your deployed API URL here
│       ├── auth.js            Cognito sign-up/in/out + page-role guard
│       ├── login.js           Sign-in page logic
│       ├── signup.js          Sign-up + email verification logic
│       ├── app.js             Student upload page logic
│       └── dashboard.js       Lecturer dashboard logic
├── backend/
│   ├── functions/
│   │   ├── upload_handler.py              POST /assignments (student-only; sends SES alert)
│   │   ├── list_handler.py                GET  /assignments (lecturer-only)
│   │   ├── download_handler.py            GET  /assignments/{id}/download (lecturer-only)
│   │   ├── material_upload_handler.py     POST /assignment-materials (lecturer-only)
│   │   ├── material_list_handler.py       GET  /assignment-materials (student + lecturer)
│   │   └── material_download_handler.py   GET  /assignment-materials/{id}/download
│   └── requirements.txt
├── infrastructure/
│   └── template.yaml           AWS SAM template (Cognito, S3, DynamoDB, Lambda, API Gateway)
└── docs/
    ├── DEPLOYMENT.md            SAM CLI deploy instructions
    ├── DEPLOYMENT_CONSOLE.md    Step-by-step AWS Console deploy instructions
    └── ARCHITECTURE.md          Request flow, data model, security notes
```

## Features

- **Cognito authentication for both roles** — students and lecturers
  each create an account with their name, role, and ID number; signing
  in routes them straight to their own page, and each page refuses
  access to the wrong role (enforced both in the frontend and at the
  API).
- Student assignment upload, with drag-and-drop, name/ID pre-filled
  from the signed-in account, and a timestamped "received" stamp
  on-screen.
- Lecturer assignment-material upload, so lecturers can publish briefs,
  rubrics, starter files, or question files from the dashboard.
- Student assignment-material browser, with course filtering and secure
  downloads before submission.
- **Email alert on successful submission** — Amazon SES sends the
  student a confirmation email with the course, file name, and
  submission ID as soon as their upload is stored.
- Secure, encrypted cloud storage (Amazon S3, private + AES-256).
- Assignment submission and assignment-material metadata storage (Amazon DynamoDB).
- Lecturer dashboard to browse and filter submissions by course.
- Time-limited download links (presigned S3 URLs) — no public files.
- Fully serverless: no servers to patch or scale.

## Technology

| Layer          | Tech                                              |
|-----------------|-----------------------------------------------------|
| Frontend        | HTML5, CSS3, vanilla JavaScript, amazon-cognito-identity-js |
| Auth            | Amazon Cognito User Pool (custom `role` + `user_id` attributes) |
| Backend         | Python 3.12 on AWS Lambda                            |
| Storage         | Amazon S3 (files) + Amazon DynamoDB (metadata)       |
| API             | Amazon API Gateway (REST), Cognito authorizer on every route |
| Alerts          | Amazon SES (submission confirmation emails)           |
| IAM             | Least-privilege roles                                   |
| Monitoring      | Amazon CloudWatch (logs + metrics)                       |
| IaC             | AWS SAM (`infrastructure/template.yaml`)                  |

## Quick start

Pick one:

- **AWS Console (no CLI)** — see [docs/DEPLOYMENT_CONSOLE.md](docs/DEPLOYMENT_CONSOLE.md).
- **AWS SAM CLI** — see [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Short version:

```bash
cd infrastructure
sam build && sam deploy --guided
# copy the ApiEndpoint / UserPoolId / UserPoolClientId outputs into
# frontend/js/config.js and frontend/js/cognito-config.js
cd ../frontend
aws s3 sync . s3://<FrontendBucketName-from-outputs>
```

Then open the `FrontendWebsiteUrl` from the stack outputs and create a
student and a lecturer account to try both roles.

## Architecture

See **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** for the request flow diagram, the DynamoDB schema, and security notes.

## Future improvements

- Password reset ("forgot password") on the sign-in page
- Assignment deadlines with late-submission flags
- File versioning for resubmissions
- An analytics dashboard (submission volume, on-time rate, etc.)
