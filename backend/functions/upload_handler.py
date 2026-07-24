"""
CASP - Upload Handler
----------------------
Handles POST /assignments (behind a Cognito User Pool authorizer)

The caller must be signed in as a "student" (enforced via the
custom:role claim on their Cognito ID token). Student name, ID, and
email are taken from the verified token claims rather than the request
body, so they can't be spoofed by the client.

Stores the uploaded file in S3, writes a metadata record to DynamoDB,
then sends the student a confirmation email via Amazon SES.

Environment variables (set by the SAM template):
    BUCKET_NAME    - S3 bucket that stores submitted files
    TABLE_NAME     - DynamoDB table that stores submission metadata
    SENDER_EMAIL   - SES-verified "from" address for confirmation emails
"""

import base64
import binascii
import json
import os
import re
import uuid
from datetime import datetime, timezone

import boto3
from botocore.exceptions import ClientError

s3 = boto3.client("s3")
ses = boto3.client("ses")
dynamodb = boto3.resource("dynamodb")

BUCKET_NAME = os.environ["BUCKET_NAME"]
TABLE_NAME = os.environ["TABLE_NAME"]
SENDER_EMAIL = os.environ.get("SENDER_EMAIL", "")
MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024  # 15 MB cap per submission

table = dynamodb.Table(TABLE_NAME)

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Allow-Methods": "OPTIONS,POST",
}


def _response(status_code, body_dict):
    return {
        "statusCode": status_code,
        "headers": {**CORS_HEADERS, "Content-Type": "application/json"},
        "body": json.dumps(body_dict),
    }


def _sanitize_filename(filename):
    """Strip path separators and unsafe characters from a user-supplied filename."""
    filename = os.path.basename(filename)
    filename = re.sub(r"[^A-Za-z0-9._-]", "_", filename)
    return filename[:150] if filename else "submission.dat"


def _get_claims(event):
    """Pull the verified Cognito claims that API Gateway attaches to the request."""
    return (event.get("requestContext", {}).get("authorizer", {}) or {}).get("claims", {}) or {}


def _send_confirmation_email(to_address, student_name, item):
    if not SENDER_EMAIL or not to_address:
        print("Skipping confirmation email: SENDER_EMAIL or recipient address missing.")
        return
    try:
        ses.send_email(
            Source=SENDER_EMAIL,
            Destination={"ToAddresses": [to_address]},
            Message={
                "Subject": {"Data": f"Assignment received: {item['assignmentTitle']}"},
                "Body": {
                    "Text": {
                        "Data": (
                            f"Hi {student_name},\n\n"
                            f"Your submission has been received.\n\n"
                            f"Course: {item['courseCode']}\n"
                            f"Assignment: {item['assignmentTitle']}\n"
                            f"File: {item['fileName']}\n"
                            f"Submitted: {item['submittedAt']}\n"
                            f"Submission ID: {item['submissionId']}\n\n"
                            f"Keep the submission ID above for your records.\n\n"
                            f"— CASP"
                        )
                    }
                },
            },
        )
    except ClientError as exc:
        # A failed notification should never fail the submission itself.
        print(f"SES send_email failed: {exc}")


def handler(event, context):
    if event.get("httpMethod") == "OPTIONS":
        return _response(200, {"message": "ok"})

    claims = _get_claims(event)
    if claims.get("custom:role") != "student":
        return _response(403, {"error": "Only student accounts can submit assignments."})

    student_name = claims.get("name")
    student_id = claims.get("custom:user_id")
    student_email = claims.get("email")

    if not student_name or not student_id or not student_email:
        return _response(400, {"error": "Your account is missing required profile information. Please contact support."})

    try:
        payload = json.loads(event.get("body") or "{}")
    except json.JSONDecodeError:
        return _response(400, {"error": "Request body must be valid JSON."})

    required_fields = ["courseCode", "assignmentTitle", "fileName", "fileContentBase64"]
    missing = [f for f in required_fields if not payload.get(f)]
    if missing:
        return _response(400, {"error": f"Missing required field(s): {', '.join(missing)}"})

    try:
        file_bytes = base64.b64decode(payload["fileContentBase64"], validate=True)
    except (binascii.Error, ValueError):
        return _response(400, {"error": "fileContentBase64 is not valid base64 data."})

    if len(file_bytes) == 0:
        return _response(400, {"error": "Uploaded file is empty."})

    if len(file_bytes) > MAX_FILE_SIZE_BYTES:
        return _response(413, {"error": "File exceeds the 15 MB submission limit."})

    submission_id = str(uuid.uuid4())
    safe_filename = _sanitize_filename(payload["fileName"])
    course_code = payload["courseCode"].strip().upper()
    submitted_at = datetime.now(timezone.utc).isoformat()

    s3_key = f"submissions/{course_code}/{submission_id}/{safe_filename}"

    try:
        s3.put_object(
            Bucket=BUCKET_NAME,
            Key=s3_key,
            Body=file_bytes,
            ContentType=payload.get("fileType", "application/octet-stream"),
            ServerSideEncryption="AES256",
            Metadata={
                "submission-id": submission_id,
                "student-id": str(student_id)[:64],
            },
        )
    except ClientError as exc:
        print(f"S3 put_object failed: {exc}")
        return _response(502, {"error": "Could not store the file in cloud storage. Please try again."})

    item = {
        "submissionId": submission_id,
        "courseCode": course_code,
        "studentName": student_name.strip(),
        "studentId": str(student_id).strip(),
        "studentEmail": student_email,
        "assignmentTitle": payload["assignmentTitle"].strip(),
        "fileName": safe_filename,
        "fileSizeBytes": len(file_bytes),
        "s3Key": s3_key,
        "submittedAt": submitted_at,
        "status": "submitted",
    }

    try:
        table.put_item(Item=item)
    except ClientError as exc:
        print(f"DynamoDB put_item failed: {exc}")
        # Roll back the stored file so we don't leave an orphaned object.
        try:
            s3.delete_object(Bucket=BUCKET_NAME, Key=s3_key)
        except ClientError:
            pass
        return _response(502, {"error": "Could not record the submission. Please try again."})

    _send_confirmation_email(student_email, student_name, item)

    return _response(
        201,
        {
            "message": "Assignment received.",
            "submissionId": submission_id,
            "submittedAt": submitted_at,
            "fileName": safe_filename,
            "courseCode": course_code,
        },
    )
