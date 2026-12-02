"""Check the CloudFormation presence handler without calling AWS."""

import json
import os
import unittest
from pathlib import Path
from unittest.mock import patch

import boto3
import yaml
from botocore.stub import Stubber

TABLE = "demo-test"
ORIGIN = "https://example.github.io"
SESSION = "12345678-4321-4321-8321-123456789abc"
OTHER_SESSION = "87654321-4321-4321-8321-123456789abc"
TEMPLATE = Path(__file__).resolve().parents[1] / "packaging/demo/template.yaml"


class PresenceTests(unittest.TestCase):
    def setUp(self):
        self.db = boto3.client(
            "dynamodb",
            region_name="eu-north-1",
            aws_access_key_id="test",
            aws_secret_access_key="test",
        )
        template = yaml.safe_load(TEMPLATE.read_text())
        code = template["Resources"]["PresenceFunction"]["Properties"]["Code"][
            "ZipFile"
        ]
        namespace = {}
        with (
            patch.object(boto3, "client", return_value=self.db),
            patch.dict(os.environ, {"TABLE_NAME": TABLE, "ALLOWED_ORIGINS": ORIGIN}),
        ):
            exec(compile(code, str(TEMPLATE), "exec"), namespace)  # noqa: S102
        self.handler = namespace["handler"]

    def heartbeat(self, session=SESSION, origin=ORIGIN):
        return self.handler(
            {
                "headers": {"origin": origin},
                "rawPath": "/",
                "requestContext": {"http": {"method": "POST"}},
                "body": session,
            },
            None,
        )

    def test_only_valid_heartbeats_reach_the_table(self):
        with Stubber(self.db):
            foreign = self.heartbeat(origin=ORIGIN + ".invalid")
            self.assertEqual(foreign["statusCode"], 403)
            self.assertNotIn("Access-Control-Allow-Origin", foreign["headers"])
            self.assertEqual(self.heartbeat(session="invalid")["statusCode"], 400)

    def test_window_deduplicates_sessions_across_paginated_buckets(self):
        current = {"bucket": {"N": "2"}, "session_id": {"S": SESSION}}
        previous = {"bucket": {"N": "1"}, "session_id": {"S": OTHER_SESSION}}
        query = {
            "TableName": TABLE,
            "ConsistentRead": True,
            "KeyConditionExpression": "#bucket = :bucket",
            "FilterExpression": "expires_at > :now",
            "ExpressionAttributeNames": {"#bucket": "bucket"},
            "ProjectionExpression": "session_id",
            "ExpressionAttributeValues": {":bucket": {"N": "2"}, ":now": {"N": "241"}},
        }
        with Stubber(self.db) as stub, patch("time.time", return_value=241):
            stub.add_response(
                "put_item",
                {},
                {"TableName": TABLE, "Item": {**current, "expires_at": {"N": "361"}}},
            )
            stub.add_response(
                "query", {"Items": [{"session_id": current["session_id"]}]}, query
            )
            old_query = {
                **query,
                "ExpressionAttributeValues": {
                    ":bucket": {"N": "1"},
                    ":now": {"N": "241"},
                },
            }
            stub.add_response(
                "query", {"Items": [], "LastEvaluatedKey": previous}, old_query
            )
            stub.add_response(
                "query",
                {
                    "Items": [
                        {"session_id": {"S": session}}
                        for session in (SESSION, OTHER_SESSION)
                    ]
                },
                {**old_query, "ExclusiveStartKey": previous},
            )
            result = self.heartbeat()
            stub.assert_no_pending_responses()
        self.assertEqual(result["statusCode"], 200)
        self.assertEqual(result["headers"]["Access-Control-Allow-Origin"], ORIGIN)
        self.assertEqual(result["headers"]["Cache-Control"], "no-store")
        self.assertEqual(json.loads(result["body"]), {"active_sessions": 2})
