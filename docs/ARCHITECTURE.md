# CASP Architecture

```
                     ┌─────────────────────────┐
                     │        Student /         │
                     │        Lecturer          │
                     │   (browser, any device)  │
                     └───────────┬───────────────┘
                                 │  HTTPS
                                 ▼
                  ┌───────────────────────────────┐
                  │   S3 static website bucket      │
                  │   login.html · signup.html      │
                  │   index.html (student)          │
                  │   dashboard.html (lecturer)      │
                  └───────────────┬───────────────────┘
                                  │
                    sign-up / sign-in (SRP)
                                  ▼
                  ┌───────────────────────────────┐
                  │      Amazon Cognito User Pool   │
                  │  attributes: name, custom:role, │
                  │  custom:user_id                 │
                  └───────────────┬───────────────────┘
                                  │  ID token (JWT) on every
                                  │  request, as Authorization header
                                  ▼
                  ┌───────────────────────────────────┐
                  │   Amazon API Gateway                │
                  │   Cognito authorizer on every route  │
                  │   POST /assignments        (student)  │
                  │   GET  /assignments        (lecturer)  │
                  │   GET  /assignments/{id}/download (lecturer)│
                  │   POST /assignment-materials (lecturer)│
                  │   GET  /assignment-materials (student/lecturer)│
                  │   GET  /assignment-materials/{id}/download │
                  └───────────────┬───────────────────────┘
                                  │
             ┌────────────────────┼────────────────────┐
             ▼                    ▼                     ▼
   ┌──────────────────┐ ┌──────────────────┐  ┌──────────────────────┐
   │  UploadFunction  │ │  ListFunction    │  │  DownloadFunction     │
   │  (Lambda)        │ │  (Lambda)        │  │  (Lambda)             │
   │  checks role ==  │ │  checks role ==  │  │  checks role ==       │
   │  "student"        │ │  "lecturer"       │  │  "lecturer"            │
   └─────────┬─────────┘ └────────┬─────────┘  └───────────┬───────────┘
             │                    │                        │
             ▼                    ▼                        ▼
   ┌──────────────────┐ ┌──────────────────┐  ┌──────────────────────┐
   │  S3 submissions   │ │  DynamoDB        │  │  Presigned S3 GET URL │
   │  bucket (private, │ │  Assignments     │  │  (5 min expiry)        │
   │  AES-256)          │ │  table + GSI     │  │                        │
   └──────────────────┘ └──────────────────┘  └──────────────────────┘
             │
             ▼
   ┌──────────────────┐
   │  Amazon SES        │
   │  "Assignment        │
   │  received" email      │
   │  to the student       │
   └──────────────────┘

All resources are also monitored via Amazon CloudWatch (Lambda logs +
metrics are enabled by default through AWS SAM).
```

## Authentication & authorization

- **Sign-up** (`signup.html`) collects full name, role (student or
  lecturer), ID number, email, and password, and creates the account
  directly against the Cognito User Pool using the
  `amazon-cognito-identity-js` SDK (SRP auth — the password itself
  never leaves the browser). Role and ID number are stored as the
  custom attributes `custom:role` and `custom:user_id`.
- **Email verification**: Cognito emails a one-time code, entered on
  the same page, before the account can sign in.
- **Sign-in** (`login.html`) authenticates against the pool and reads
  the `custom:role` claim from the returned ID token to redirect the
  user to the right page — students to `index.html`, lecturers to
  `dashboard.html`.
- **Page guard**: both `index.html` and `dashboard.html` call
  `CaspAuth.requireAuth(role)` on load, which redirects to `login.html`
  if there's no valid session, or to the *other* page if the signed-in
  user's role doesn't match what that page expects. This means a
  student can never land on the lecturer dashboard (and vice versa)
  even by typing the URL directly.
- **API-level enforcement**: every API Gateway method also has a
  Cognito User Pool authorizer attached, so a valid ID token is
  required just to reach the Lambda at all. Each Lambda additionally
  checks the `custom:role` claim itself (403s otherwise), so
  authorization doesn't rely on the frontend alone.
- **Identity, not user input**: the upload Lambda takes the student's
  name, ID, and email from the verified token claims — not from the
  request body — so a student can't submit under someone else's name.

## Request flow

**Submitting an assignment**
1. The student signs in, is routed to `index.html`, and fills in course
   code, assignment title, and a file (name/ID are pre-filled and
   locked, since they come from the account).
2. The browser calls `POST /assignments` with the file (base64) and an
   `Authorization: <ID token>` header.
3. API Gateway validates the token against the Cognito authorizer
   before invoking `UploadFunction`.
4. `UploadFunction` re-checks `custom:role == "student"`, stores the
   file in `SubmissionsBucket`, writes a metadata row to
   `AssignmentsTable`, and calls `ses:SendEmail` to the student's own
   (verified) email address confirming the submission.
5. The API responds with the `submissionId` and timestamp; the
   frontend renders it as the "RECEIVED" stamp.

**Publishing assignment materials (lecturer)**
1. The lecturer signs in, is routed to `dashboard.html`, and fills in
   course code, assignment title, optional notes, and the assignment file.
2. The browser calls `POST /assignment-materials` with the file (base64)
   and the lecturer's ID token.
3. `MaterialUploadFunction` checks `custom:role == "lecturer"`, stores
   the file under `assignment-materials/` in the private S3 bucket, and
   writes a metadata row to `AssignmentMaterialsTable`.

**Accessing assignment materials (student)**
1. `index.html` calls `GET /assignment-materials` with the student's ID
   token, optionally filtered by `courseCode`.
2. The student clicks "Download"; the frontend calls
   `GET /assignment-materials/{materialId}/download`.
3. `MaterialDownloadFunction` checks the caller is a signed-in student
   or lecturer and returns a presigned S3 URL valid for 5 minutes.

**Browsing submissions (lecturer)**
1. `dashboard.html` calls `GET /assignments` (optionally with
   `?courseCode=...`) with the lecturer's ID token attached.
2. `ListFunction` checks `custom:role == "lecturer"`, then queries the
   `CourseIndex` GSI (if filtering) or scans the table.

**Downloading a submission**
1. The lecturer clicks "Download" on a row; the frontend calls
   `GET /assignments/{submissionId}/download` with their ID token.
2. `DownloadFunction` checks the role claim, looks up the S3 key in
   DynamoDB, and returns a presigned S3 URL valid for 5 minutes.

## Data model — `AssignmentsTable`

| Attribute        | Type   | Notes                                   |
|-------------------|--------|------------------------------------------|
| `submissionId`    | String | Partition key (UUID)                     |
| `courseCode`      | String | GSI partition key (`CourseIndex`)         |
| `submittedAt`     | String | ISO-8601 UTC timestamp; GSI sort key      |
| `studentName`     | String | From the Cognito `name` claim             |
| `studentId`       | String | From the Cognito `custom:user_id` claim   |
| `studentEmail`    | String | From the Cognito `email` claim; used for the SES alert |
| `assignmentTitle` | String |                                            |
| `fileName`        | String | Sanitized on upload                       |
| `fileSizeBytes`   | Number |                                            |
| `s3Key`           | String | Never returned to the frontend directly   |
| `status`          | String | `submitted` today; room to add a review workflow later |

## Data model — `AssignmentMaterialsTable`

| Attribute         | Type   | Notes                                      |
|-------------------|--------|--------------------------------------------|
| `materialId`      | String | Partition key (UUID)                       |
| `courseCode`      | String | GSI partition key (`MaterialCourseIndex`)  |
| `uploadedAt`      | String | ISO-8601 UTC timestamp; GSI sort key       |
| `assignmentTitle` | String | Student-facing assignment name             |
| `notes`           | String | Optional notes from the lecturer           |
| `lecturerName`    | String | From the Cognito `name` claim              |
| `lecturerId`      | String | From `custom:user_id` or Cognito `sub`     |
| `fileName`        | String | Sanitized on upload                        |
| `fileSizeBytes`   | Number |                                            |
| `s3Key`           | String | Never returned to the frontend directly    |
| `status`          | String | `available` today                          |

## Security notes

- The submissions bucket blocks all public access; every file is only
  reachable through a short-lived presigned URL.
- Files are server-side encrypted (AES-256) at rest in S3.
- Every API route requires a valid Cognito ID token, and every Lambda
  re-checks the caller's role — a compromised or tampered frontend
  can't bypass authorization on its own.
- Uploads are capped at 15 MB per file and filenames are sanitized
  before being used as S3 keys, to avoid path traversal.
- CORS on the API is restricted to the `AllowedOrigin` parameter — set
  this to your frontend's URL once deployed instead of leaving it as `*`.
- The frontend has no AWS credentials embedded anywhere; the browser
  only ever talks to Cognito (for auth) and API Gateway (for data)
  over HTTPS.
- A failed SES send never fails the submission itself — the file and
  metadata are already safely stored before the email is attempted.

## Known limitations / future improvements

- **SES sandbox**: until production access is granted, confirmation
  emails will only deliver to pre-verified addresses. See the
  deployment guides for how to request production access.
- **No password reset flow yet** — `CognitoUser.forgotPassword()` is a
  natural next addition to `login.html`.
- **No file-type restriction** — currently any file type up to 15 MB
  is accepted; consider allow-listing extensions (PDF, DOCX, ZIP, etc.)
  in `upload_handler.py`.
- **No deadlines/late-submission flags** — would need an
  `AssignmentDefinitions` table storing due dates per course, checked
  at upload time.
- **No file versioning for resubmissions** — a second submission for
  the same course/assignment currently creates a separate record
  rather than replacing the first.
