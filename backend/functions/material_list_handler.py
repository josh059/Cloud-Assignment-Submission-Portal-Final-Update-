"""
CASP - Assignment Material List Handler
---------------------------------------
Handles GET /assignment-materials and GET /assignment-materials?courseCode=XYZ

Students and lecturers may list available assignment materials. Raw S3 keys
are never exposed; downloads go through the presigned-URL endpoint.
"""

import json
import os

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

dynamodb = boto3.resource("dynamodb")

MATERIALS_TABLE_NAME = os.environ["MATERIALS_TABLE_NAME"]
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
        "body": json.dumps(body_dict, default=str),
    }


def _get_claims(event):
    return (event.get("requestContext", {}).get("authorizer", {}) or {}).get("claims", {}) or {}


def handler(event, context):
    if event.get("httpMethod") == "OPTIONS":
        return _response(200, {"message": "ok"})

    claims = _get_claims(event)
    if claims.get("custom:role") not in {"student", "lecturer"}:
        return _response(403, {"error": "Only signed-in students and lecturers can view assignment materials."})

    query_params = event.get("queryStringParameters") or {}
    course_code = (query_params.get("courseCode") or "").strip().upper()

    try:
        if course_code:
            result = table.query(
                IndexName="MaterialCourseIndex",
                KeyConditionExpression=Key("courseCode").eq(course_code),
                ScanIndexForward=False,
            )
        else:
            result = table.scan()
    except ClientError as exc:
        print(f"DynamoDB read failed: {exc}")
        return _response(502, {"error": "Could not retrieve assignment materials right now."})

    items = result.get("Items", [])
    items.sort(key=lambda i: i.get("uploadedAt", ""), reverse=True)

    for item in items:
        item.pop("s3Key", None)
        item.pop("lecturerId", None)

    return _response(200, {"count": len(items), "materials": items})
