# Lambda Plan

- **Team:** Team 16
- **Project name:** ClassroomCast
- **Team repository URL:** https://github.com/nguonhour/ClassroomCast (leader to verify against the course Workspace)
- **Lab session date:** 15 December 2026
- **Members present:** Hak Sengkea, Bun Sengleang, Hong Dyhengmesa, Chantha Mengkong, HENG Nguonhour (team leader)
- **Report written by:** Team 16

## 1. Our app and where Lambda fits

ClassroomCast lets a teacher share a screen and lesson materials with student browsers on a local network. For the cloud lab, we propose that a teacher can upload a separate copy of a lesson handout after class and get a receipt automatically. Live teaching continues to use local services, including when the internet is unavailable. [System architecture design](../plan-in-decade/ClassroomCast_System_Architecture_Design.pdf) · [Offline evaluation plan](../plan-in-decade/ClassroomCast_Testing_and_Evaluation_Design.pdf) · [Functional requirements, including T10](../requirements/functional-requirements.md)

### Architecture and tools

| Where it runs | Tools | Job in this design |
|---|---|---|
| Classroom LAN | React teacher and student interfaces, NestJS API, PostgreSQL, LiveKit | Classroom management, local records and media. After class, the teacher selects a sample PDF for the separate archive lab. |
| AWS lab | AWS Management Console, private S3 bucket | The teacher uploads a PDF under `handouts/`. A filtered S3 notification starts the function. The same bucket stores receipts under `receipts/`. |
| AWS Lambda | Python 3.12, Boto3, IAM LabRole | The handler reads upload metadata and writes a JSON receipt. The function policy lets the bucket invoke it. Its execution role authorizes the receipt write and logging. |
| Monitoring | Amazon CloudWatch Logs and Lambda metrics | Match the receipt key to a log line. Use Invocations, Errors, Throttles and Duration to investigate a missing or delayed receipt. |
| Team workspace | Git, GitHub pull requests, Markdown and the course portal | Version the code and report, review the change, then submit the merged commit. |

[AWS S3 and Lambda permissions](https://docs.aws.amazon.com/lambda/latest/dg/with-s3.html) · [AWS Lambda metrics](https://docs.aws.amazon.com/lambda/latest/dg/monitoring-metrics-types.html)

## 2. Event inventory

The roadmap puts classroom recovery in the V1.0 Portable MVP and classroom Q&A and lesson materials in V1.5 Interaction. The version labels below identify the underlying classroom feature. The AWS actions are proposed lab extensions. “Now” means the team can exercise the trigger with Lab 6 skills. Use synthetic data for each demonstration. [Master visual plan](../plan-in-decade/ClassroomCast_Master_Visual_Plan.pdf) · [V1.5 API design](../plan-in-decade/ClassroomCast_API_Design_and_Contracts.pdf) · [F13 and F15 recovery workflows](../architecture/02-system-workflows.md)

| # | When this happens | Event source and filter | Function name | Then the function | Result goes to | Now / Later |
|---|---|---|---|---|---|---|
| 1 | **V1.5 materials.** A teacher uploads a lesson PDF for the archive | S3 ObjectCreated:Put, handouts/, .pdf | team16-record-handout | Records a receipt for that upload | S3 receipts/ | Now |
| 2 | **V1.5 materials.** A teacher deletes an archived PDF | S3 ObjectRemoved:Delete, handouts/, .pdf (unversioned lab bucket) | team16-record-removal | Records that the archived copy was removed | S3 removals/ | Now |
| 3 | **V1.0 recovery.** A teacher ends class and the local server cannot confirm that classroom media access has closed | Proposed EventBridge rule matching source `classroomcast.recovery` and detail type `MediaClosureUnresolved` | team16-notify-operator | Sends the on-duty operator a notice to check local diagnostics | SNS operator topic | Later · needs an outbound event publisher and subscribed operator |
| 4 | **V1.5 classroom Q&A.** After class, the teacher uploads a snapshot of question IDs and answer counts for follow-up | S3 ObjectCreated:Put, prefix `questions/`, suffix `.json` | team16-list-unanswered | Lists the IDs of questions with zero answers so the teacher can revisit them next lesson | S3 `follow-ups/` | Now with a synthetic file · automatic export is a proposed V1.5 extension |

For row 3, the LAN records the unresolved outcome immediately and handles recovery even while offline. A future publisher could forward an incident reference when connectivity returns.

**Row 4 lab example.** Upload `questions/lesson-01.json` containing `[{"id":"Q1","answers":2},{"id":"Q2","answers":0}]`. The proposed function would write `{"unanswered":["Q2"]}` to `follow-ups/lesson-01.json`. The teacher can look up Q2 in the local classroom. Student names and question text stay on the LAN.

## 3. The first function we will build

| Item | Our answer |
|---|---|
| Function name | team16-record-handout |
| User story it serves | As a teacher, I want a receipt when I archive a lesson PDF so I can check which file reached the archive. |
| Trigger | Bucket team16-handouts-ACCOUNTID (replace ACCOUNTID with the 12-digit lab account ID), event ObjectCreated:Put, prefix handouts/, suffix .pdf. |
| What it reads from the event | For each record, read eventName, eventTime, bucket name, URL-encoded object key, size in bytes and sequencer. |
| What it does, step by step | 1. Select matching PUT records. 2. Decode the key. 3. Hash the key and S3 sequencer to identify this upload. 4. Write a JSON receipt. 5. Log the successful write. |
| What it writes, and where | One object at receipts/<hash>.json in the same unversioned bucket. It contains file, bytes and uploadedAt. Replaying one event writes identical content at the same key. A replacement upload receives its own receipt. |
| Runtime | Python 3.12, handler lambda_function.lambda_handler. |
| Execution role | LabRole. The function needs S3 PutObject on receipts/* and CloudWatch log permissions. S3 also needs permission to invoke the function through the trigger. |
| Memory and timeout | Start with 128 MB and 10 seconds. The handler processes metadata and makes one small write per matching record. Check Duration during the lab. |
| What it writes to CloudWatch Logs | Expected pattern in /aws/lambda/team16-record-handout is recorded handouts/demo.pdf (N bytes) -> receipts/<hash>.json. |
| What happens if it fails | A failed S3 write raises an error. By default Lambda retries function errors twice. If retries run out, check the error log, fix the permission or configuration, then replay the event. The PDF remains in S3. [AWS retry behavior](https://docs.aws.amazon.com/lambda/latest/dg/invocation-async-error-handling.html) |

### Loop check

Yes, the function writes to the triggering bucket. Every receipt starts with receipts/ and ends in .json. The notification selects only handouts/ keys ending in .pdf.

## 4. Event flow

The teacher finishes class locally. Later, when internet access is available, the teacher uses the AWS lab console to archive a sample PDF. The upload is the only manual step before the receipt appears.

![Detailed handout archive flow showing the S3 notification filter, Lambda record processing, receipt write, CloudWatch success log, and failure recovery](images/01-event-flow.png)

**Reading one receipt.** If the teacher uploads a 512-byte file named `week 1.pdf`, the event key can arrive as `handouts/week+1.pdf`. The handler decodes the space and writes the following receipt, using the time from the S3 event. This is an illustrative example.

```json
{"file": "handouts/week 1.pdf", "bytes": 512, "uploadedAt": "2026-12-15T09:00:00Z"}
```

**Repeat delivery and replacement.** A retry reprocesses the event, including any earlier records in the batch. The same key and sequencer produce the same receipt path and contents, even if two invocations overlap. Another successful write can produce another log line. Uploading a replacement PDF at the same path produces a new sequencer and a separate receipt.

**Other inputs.** S3 filters out unrelated uploads before invocation. If a manual test contains a mix of records, the handler skips each nonmatching record and continues with the next. An S3 configuration test event returns immediately.

## 5. Test plan

| # | What we do | What we expect to see |
|---|---|---|
| 1 | Upload a small demo.pdf to handouts/ using a single PUT. | One new receipt names handouts/demo.pdf, reports its actual byte count and upload time, and matches a success log. |
| 2 | Upload notes.txt to handouts/ and demo.pdf to other/. | Neither key appears in a receipt or success log. The first upload tests the suffix, the second the prefix. |
| 3 | Invoke the handler twice with the identical saved S3 event. | Both calls succeed. The second call leaves the same receipt key and content. |
| 4 | Upload a replacement PDF at handouts/demo.pdf. | A new receipt records the second upload. Both receipts remain available, even if the notifications arrive out of order. |

A handler prototype is available and has been exercised locally. AWS execution evidence is pending. [Function code](../../lambda/team16-record-handout/lambda_function.py)

## 7. Who did what

All five members attended. The portal roles are confirmed. The assignments below are proposed for the milestone. Each member can record their actual result and evidence in the pull request.

| Member and role | Responsibility and tools | What to hand over |
|---|---|---|
| Hak Sengkea · Frontend | Act as the teacher in the demo. Use the S3 console to upload a synthetic PDF and open the receipt. | Give QA the original file name, byte count and matching receipt key. |
| Bun Sengleang · Backend | Maintain the Python/Boto3 handler. In the Lambda test console, replay the same event and then test a replacement upload. | Give QA the results showing one receipt for a replay and a distinct receipt for a new upload. |
| Hong Dyhengmesa · Quality and documents | Run the section 5 cases, including wrong folder and suffix. Record actual outcomes in Markdown, check the diagram and review the leader's GitHub PR. | Attach evidence from the lab if run. Merge the PR after the checks pass. |
| Chantha Mengkong · Infrastructure | Configure S3, the Lambda trigger, LabRole and CloudWatch in the lab Region. Diagnose configuration errors and clean up the dedicated lab resources after evidence capture. | Give QA the trigger screenshot and successful log line, then tell the leader which resources remain. |
| HENG Nguonhour · Backend, team leader | Coordinate the handoffs, check that the report matches the handler, and open the PR against main. | Verify the merged commit and rendered report in the course Workspace, then send the milestone. |

### Managing the AWS lab

1. **Before deployment**, Chantha Mengkong records the Region, bucket and function names in the PR, keeps the bucket private and applies the course tag `Project=team16`. The function runs under the existing LabRole. Members use their course-provided access.
2. **During the demo**, Hak Sengkea uploads one known sample. If the receipt is missing, Chantha Mengkong checks the S3 filter and Lambda Invocations. If the function ran and reported an error, Bun Sengleang checks the exception in CloudWatch. Hong Dyhengmesa records the retest result and matching receipt key.
3. **After testing**, Hong Dyhengmesa saves evidence before cleanup. Chantha Mengkong removes the disposable trigger, function, bucket contents, bucket and log group when the lab is finished. HENG Nguonhour checks the resource list and submission status. For a plan-only submission, record AWS testing as pending.

## 8. Questions

1. **Why Lambda for this job?** S3 already knows when the upload finished and how large it was. Lambda can write the receipt at that moment, so the classroom web server can continue serving teachers and students without polling the archive.
2. **Why defer the operator notification in row 3?** ClassroomCast can detect unresolved media cleanup locally. Reaching an off-site operator also requires an outbound publisher, an agreed event payload and a subscribed recipient. The local recovery workflow must continue when the WAN is unavailable.
3. **What if fifty users upload in one minute?** Lambda can process multiple notifications concurrently up to the available concurrency, and some events may wait or retry. On EC2 our team would need to queue the work, size the workers and arrange retries while leaving enough capacity for classroom traffic.

## Before the leader sends

- [x] **Planned names verified.** The resource names, handler path, planned branch `lambda-plan`, tag `Project=team16` and image `images/01-event-flow.png` match the teacher’s naming rules.
- [x] **Event inventory verified.** Four events cover three user stories: managing lesson materials, recovering from unresolved media cleanup, and following up on unanswered questions.
- [x] **Section 3 reviewed against the handler.** Only PUT events for `handouts/*.pdf` qualify. The handler writes to `receipts/<hash>.json`, which falls outside the trigger filter.
- [ ] **Course Workspace image check.** The linked PNG opens locally. After merge, open the report in the course Workspace and verify that the event-flow diagram is visible.
- [ ] **Peer review and merge.** Have another team member review and merge the report into `main`. Record the merged PR link.
- [ ] **AWS cleanup.** In the course lab account, verify that disposable Lab 6 resources were deleted and that any retained prototype resources follow the naming rules.
