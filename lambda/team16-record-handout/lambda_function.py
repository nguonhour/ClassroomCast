import hashlib
import json
from urllib.parse import unquote_plus

import boto3

s3 = boto3.client("s3")


def lambda_handler(event, context):
    if event.get("Event") == "s3:TestEvent":
        return

    for record in event["Records"]:
        if record["eventName"] != "ObjectCreated:Put":
            continue
        bucket = record["s3"]["bucket"]["name"]
        obj = record["s3"]["object"]
        key = unquote_plus(obj["key"])
        if not (key.startswith("handouts/") and key.endswith(".pdf")):
            continue

        # Identify this PUT, including when a teacher replaces a file at the same key.
        identity = json.dumps([key, obj["sequencer"]]).encode()
        receipt_key = f"receipts/{hashlib.sha256(identity).hexdigest()}.json"
        receipt = {"file": key, "bytes": obj["size"], "uploadedAt": record["eventTime"]}
        s3.put_object(Bucket=bucket, Key=receipt_key, ContentType="application/json",
                      Body=json.dumps(receipt).encode())
        print(f"recorded {key} ({obj['size']} bytes) -> {receipt_key}")
