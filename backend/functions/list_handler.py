"""
CASP - List Handler
--------------------
Handles GET /assignments and GET /assignments?courseCode=XYZ
(behind a Cognito User Pool authorizer)

Only callers with custom:role = "lecturer" on their Cognito ID token
may list submissions. Returns submission metadata for the lecturer
dashboard; if a courseCode query parameter is supplied, results are
filtered using the CourseIndex GSI, otherwise every submission is
returned (newest first).
"""

import json
import os

import boto3
from boto3.dynamodb.conditions import Key
from botocore.exceptions import ClientError

dynamodb = boto3.resource("dynamodb")
TABLE_NAME = os.environ["TABLE_NAME"]
table = dynamodb.Table(TABLE_NAME)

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
    if claims.get("custom:role") != "lecturer":
        return _response(403, {"error": "Only lecturer accounts can view submissions."})

    query_params = event.get("queryStringParameters") or {}
    course_code = (query_params.get("courseCode") or "").strip().upper()

    try:
        if course_code:
            result = table.query(
                IndexName="CourseIndex",
                KeyConditionExpression=Key("courseCode").eq(course_code),
                ScanIndexForward=False,  # newest first
            )
        else:
            result = table.scan()
    except ClientError as exc:
        print(f"DynamoDB read failed: {exc}")
        return _response(502, {"error": "Could not retrieve submissions right now."})

    items = result.get("Items", [])
    items.sort(key=lambda i: i.get("submittedAt", ""), reverse=True)

    # Never expose the raw S3 key to the client; downloads go through the
    # dedicated presigned-URL endpoint instead.
    for item in items:
        item.pop("s3Key", None)

    return _response(200, {"count": len(items), "submissions": items})
