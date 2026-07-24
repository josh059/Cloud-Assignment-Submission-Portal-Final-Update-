"""
CASP - Assignment Material Upload Handler
-----------------------------------------
Handles POST /assignment-materials (behind a Cognito User Pool authorizer)

Only lecturers can upload assignment materials. Files are stored privately
in S3, and metadata is written to the assignment materials DynamoDB table
so students can find the file before submitting their work.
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
dynamodb = boto3.resource("dynamodb")

BUCKET_NAME = os.environ["BUCKET_NAME"]
MATERIALS_TABLE_NAME = os.environ["MATERIALS_TABLE_NAME"]
MAX_FILE_SIZE_BYTES = 15 * 1024 * 1024

table = dynamodb.Table(MATERIALS_TABLE_NAME)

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
    filename = os.path.basename(filename)
    filename = re.sub(r"[^A-Za-z0-9._-]", "_", filename)
    return filename[:150] if filename else "assignment-material.dat"


def _get_claims(event):
    return (event.get("requestContext", {}).get("authorizer", {}) or {}).get("claims", {}) or {}


def handler(event, context):
    if event.get("httpMethod") == "OPTIONS":
        return _response(200, {"message": "ok"})

    claims = _get_claims(event)
    if claims.get("custom:role") != "lecturer":
        return _response(403, {"error": "Only lecturer accounts can upload assignment materials."})

    lecturer_name = claims.get("name") or "Lecturer"
    lecturer_id = claims.get("custom:user_id") or claims.get("sub")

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
        return _response(413, {"error": "File exceeds the 15 MB upload limit."})

    material_id = str(uuid.uuid4())
    safe_filename = _sanitize_filename(payload["fileName"])
    course_code = payload["courseCode"].strip().upper()
    assignment_title = payload["assignmentTitle"].strip()
    uploaded_at = datetime.now(timezone.utc).isoformat()
    notes = (payload.get("notes") or "").strip()

    s3_key = f"assignment-materials/{course_code}/{material_id}/{safe_filename}"

    try:
        s3.put_object(
            Bucket=BUCKET_NAME,
            Key=s3_key,
            Body=file_bytes,
            ContentType=payload.get("fileType", "application/octet-stream"),
            ServerSideEncryption="AES256",
            Metadata={
                "material-id": material_id,
                "lecturer-id": str(lecturer_id)[:64],
            },
        )
    except ClientError as exc:
        print(f"S3 put_object failed: {exc}")
        return _response(502, {"error": "Could not store the assignment material. Please try again."})

    item = {
        "materialId": material_id,
        "courseCode": course_code,
        "assignmentTitle": assignment_title,
        "notes": notes,
        "lecturerName": lecturer_name.strip(),
        "lecturerId": str(lecturer_id).strip(),
        "fileName": safe_filename,
        "fileSizeBytes": len(file_bytes),
        "s3Key": s3_key,
        "uploadedAt": uploaded_at,
        "status": "available",
    }

    try:
        table.put_item(Item=item)
    except ClientError as exc:
        print(f"DynamoDB put_item failed: {exc}")
        try:
            s3.delete_object(Bucket=BUCKET_NAME, Key=s3_key)
        except ClientError:
            pass
        return _response(502, {"error": "Could not record the assignment material. Please try again."})

    return _response(
        201,
        {
            "message": "Assignment material uploaded.",
            "materialId": material_id,
            "uploadedAt": uploaded_at,
            "fileName": safe_filename,
            "courseCode": course_code,
            "assignmentTitle": assignment_title,
        },
    )
