# Proposal and Architecture Design

- **Team:** Team 16
- **App name:** ClassroomCast
- **Team repository URL:** https://github.com/nguonhour/ClassroomCast
- **Report written by:** Team 16, draft for review
- **Date:** 23 December 2026

## 1. The problem and the users

Teachers need to demonstrate software even when a classroom’s internet connection drops. Students on the teacher’s Wi-Fi should be able to follow the live screen in their browsers. After class, the teacher needs a durable copy of a handout and a way to confirm which upload succeeded. We propose a local classroom server for live teaching and a separate archive in us-east-1.

## 2. Features

### Minimum features (we commit to these)

| # | User story | How we will show it works in the demo |
|---|---|---|
| 1 | As a teacher, I want to check that my handout reached the archive. | Look up a known upload and compare its filename, byte count and timestamp with the original. |
| 2 | As a student, I want to follow the teacher's screen during an internet outage. | Join on classroom Wi-Fi, disconnect the WAN and observe a new screen change. |
| 3 | As a teacher, I want a receipt for each PDF I archive. | Upload a sample PDF, open its receipt and replay the event to check that the same receipt key is reused. |

### Stretch goals (only after the minimum works)

- Record removal of an archived PDF.
- Generate a follow-up list from a synthetic after-class question export.

## 3. Architecture

[Explore the architecture in Archboard](https://archboard.rathpisey.site/share/aJKihN_Y2T60L2vzlY4D8Q)

![Architecture diagram](../architecture/architecture.svg)

### How a request moves through it

1. The teacher submits an authenticated HTTPS request for an upload ID to `team16-lb`.
2. The load balancer chooses a healthy target, `team16-api-a` or `team16-api-b`. The API checks the teacher’s access and uses the ID to look up the receipt key in `team16-receipts`.
3. The API reads the JSON object from `team16-handouts` and returns it through the load balancer. The teacher sees which file was archived and when.

**Event flow.** A teacher with authorized lab access uploads a PDF over HTTPS to the private S3 bucket. Only ObjectCreated:Put events matching prefix `handouts/` and suffix `.pdf` invoke `team16-record-handout`. Lambda writes a deterministic receipt under `receipts/`, then upserts its metadata in DynamoDB. A failed index write must raise an error so a retry can finish both writes. The receipt key falls outside the notification filter.

### Design decisions

| Decision | Why | What we give up |
|---|---|---|
| Keep teaching on the mini PC | The teacher can run a lesson over local Wi-Fi during a WAN outage. | The room depends on its own router and server. |
| Use one ALB across two public subnets | Both private API targets accept the same requests. | Two running instances and the ALB incur hourly charges. |
| Index receipts in DynamoDB and store the JSON in S3 | Lookup by upload ID retrieves one small record and one object. | The handler must recover from a partial write. |

### If one Availability Zone fails

The healthy EC2 target in the surviving zone can receive new requests after ALB health checks detect the failure. An in-flight request can require a retry. Live classroom traffic stays on the LAN.

## 4. AWS services

| Service | Block name(s) in the diagram | What it does in our app | Why this service |
|---|---|---|---|
| VPC | team16-vpc | Separates public entry from private compute | Gives each zone independent subnet routing. |
| Application Load Balancer | team16-lb | Terminates HTTPS and checks both targets | Routes to healthy servers through one address. |
| EC2 | team16-api-a/b | Authenticates lookup requests and returns receipts | Runs the same API image in each zone. |
| S3 | team16-handouts | Stores PDFs and receipts | Supports private object access and upload notifications. |
| Lambda | team16-record-handout | Generates a receipt and indexes the upload | Runs only when triggered. |
| DynamoDB | team16-receipts | Maps upload IDs to receipt keys | Supports key lookups without managing a database host. |

**Proposed deployment.** Associate the single ALB with both public subnets. Route their internet traffic through an Internet Gateway. Give private API instances no public IPs and attach S3 and DynamoDB gateway endpoints to both private route tables. Accept HTTPS at the ALB and allow the API port only from its security group. Configure a lightweight readiness path in the target group. Use scoped IAM roles for API reads and Lambda writes, restrict S3 invoke permission to the source bucket and account, and keep S3 Block Public Access enabled. Teacher upload access is limited to the handouts prefix. Build the API image with its dependencies before launching private instances.

## 5. Cost estimate

Planning estimate for 730 hours in us-east-1, Linux on demand, before credits and tax. Pricing Calculator evidence is pending.

| Item | Settings | Monthly cost (USD) |
|---|---|---:|
| ALB | 730 hours at 0.0225 plus 0.1 average LCU at 0.008/hour | 17.01 |
| EC2 | Two t3.micro at 0.0104/hour | 15.18 |
| Public IPv4 | Two ALB addresses at 0.005/hour | 7.30 |
| EBS | Two 8 GB gp3 root volumes | 1.28 |
| Archive and logs | Planning allowance for 1 GB S3, 100 uploads, 1,000 reads, light Lambda, DynamoDB and log use | 0.25 |
| **Planning total** | No NAT gateway, sustained excess CPU or material outbound transfer assumed | **41.02** |

![Pricing Calculator estimate summary](images/01-cost-estimate.png)

The ALB, EC2 and public IPv4 are the largest items. At session end delete the ALB and terminate disposable instances, confirm root volumes are deleted, then clean up test objects, the table and logs after evidence capture. Check remaining lab credit before rebuilding.

## 6. Team and roles

| Member | Student ID | Role | Owns in the diagram | Proposed backup for |
|---|---|---|---|---|
| HENG Nguonhour | e20221565 | Leader and backend | Integration, receipt handler and submission | Backend |
| HONG Dyhengmesa | e20220997 | Quality and documents | Verification, evidence and report | Frontend demo |
| CHANTHA Mengkorng | e20221526 | Infrastructure | VPC, EC2, ALB and endpoints | Lab demo |
| BUN Sengleang | e20220889 | Backend | Receipt handler, index and API | Backend lead |
| HAK Sengkea | e20220175 | Frontend | Teacher and student demo | QA |

## 7. Risks

| Risk | What we will do if it happens |
|---|---|
| Lab permissions prevent a trigger, endpoint or role assignment | Record the denied action and ask the instructor for an approved configuration. |
| Receipt exists but metadata write fails | Replay the original event and verify one receipt and one matching index entry. |
| Teacher can see another user's receipt | Scope lookup by authenticated owner and test a cross-owner request before the demo. |

## 8. Plan until the next milestone

| Task | Owner | Done when | Due |
|---|---|---|---|
| Rehearse offline lesson | Hak and Hong | Two browsers show the same live change with WAN disconnected | First lab session |
| Build archive and lookup | Bun and Chantha | Authorized upload produces a retrievable receipt and an unrelated file produces none | Second lab session |
| Rehearse failover and review costs | Chantha and Hong | Lookup succeeds after one target is taken out of service and the team records recovery time and calculator evidence | Before progress report 1 |
| Review submission | HENG Nguonhour | Peer approves report and portal checks the merged commit | Portal deadline |
## Before the leader sends

- [x] Open the read-only Archboard link in a private window without signing in. Confirm it shows the same architecture version as the SVG.
- [x] Export the diagram from Archboard using **Export SVG picture** and confirm it is saved at `docs/architecture/architecture.svg`.
- [x] Reopen the SVG in Archboard and confirm its blocks are editable. Check that network containment and compute, data and event paths match this report.
- [x] Confirm GitHub displays the diagram and `docs/proposal/images/01-cost-estimate.png`. Open **Explore the diagram** and verify it loads in the course workspace.
- [x] Open the repository on the course website and confirm **Check the repository** marks every required file **Ready**.
- [x] Every member has read this report and agrees with it.
- [x] The reviewed pull request is merged. The leader will send the latest commit.
