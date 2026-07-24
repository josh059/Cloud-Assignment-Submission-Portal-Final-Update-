"""
CASP - Assignment Material Download Handler
-------------------------------------------
Handles GET /assignment-materials/{materialId}/download

Students and lecturers may generate short-lived download links for
assignment materials uploaded by lecturers.
"""

import json
import os

import boto3
from botocore.exceptions import ClientError

s3 = boto3.client("s3")
dynamodb = boto3.resource("dynamodb")

BUCKET_NAME = os.environ["BUCKET_NAME"]
MATERIALS_TABLE_NAME = os.environ["MATERIALS_TABLE_NAME"]
PRESIGNED_URL_TTL_SECONDS = 300

table = dynamodb.Table(MATERIALS_TABLE_NAME)

CORS_HEADERS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type,Authorization",
    "Access-Control-Allow-Methods": "OPTIONS,GET",
}


def _response(status_code, body_dict):
    return {
        "statusCode": status_code,
        "headers": {**CORS_HEADERS, "Content-Type": "application/json"},
        "body": json.dumps(body_dict),
    }


def _get_claims(event):
    return (event.get("requestContext", {}).get("authorizer", {}) or {}).get("claims", {}) or {}


def handler(event, context):
    if event.get("httpMethod") == "OPTIONS":
        return _response(200, {"message": "ok"})

    claims = _get_claims(event)
    if claims.get("custom:role") not in {"student", "lecturer"}:
        return _response(403, {"error": "Only signed-in students and lecturers can download assignment materials."})

    path_params = event.get("pathParameters") or {}
    material_id = path_params.get("materialId")

    if not material_id:
        return _response(400, {"error": "materialId is required in the path."})

    try:
        result = table.get_item(Key={"materialId": material_id})
    except ClientError as exc:
        print(f"DynamoDB get_item failed: {exc}")
        return _response(502, {"error": "Could not look up the assignment material right now."})

    item = result.get("Item")
    if not item:
        return _response(404, {"error": "No assignment material found with that ID."})

    try:
        download_url = s3.generate_presigned_url(
            "get_object",
            Params={
                "Bucket": BUCKET_NAME,
                "Key": item["s3Key"],
                "ResponseContentDisposition": f'attachment; filename="{item["fileName"]}"',
            },
            ExpiresIn=PRESIGNED_URL_TTL_SECONDS,
        )
    except ClientError as exc:
        print(f"generate_presigned_url failed: {exc}")
        return _response(502, {"error": "Could not generate a download link right now."})

    return _response(
        200,
        {
            "downloadUrl": download_url,
            "expiresInSeconds": PRESIGNED_URL_TTL_SECONDS,
            "fileName": item["fileName"],
        },
    )
