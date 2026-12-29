# ClearToClose Guard

**Three-Stage Mortgage Underwriting Pipeline on AWS Bedrock**

ClearToClose Guard demonstrates:

1. **Document extraction**: a structured document agent parses uploaded or
   synthetic paystubs, tax documents, bank statements, credit reports, and
   government eligibility or gift documentation.
2. **Deterministic Policy-as-Code**: Python calculates DTI/LTV, evaluates
   Conventional, FHA, or VA rules, flags large deposits, and locks the disposition.
3. **Bedrock exception triage**: Strands plus Amazon Bedrock summarizes the
   policy result and drafts a borrower Letter of Explanation for human review.

The LLM does not calculate policy metrics or change the final disposition.
Stage 2 results remain authoritative; Stage 3 only provides narrative synthesis.

> **Demo-only policy profile.** The thresholds are simplified demonstrations,
> not official agency underwriting decisions or substitutes for current agency
> guides, DU/LPA findings, lender overlays, or human review. Never enter real
> borrower information.

## Technology stack

- **Frontend:** React 19, Vite 8, JavaScript, CSS
- **Backend:** Python 3.11–3.14, FastAPI, Uvicorn
- **Validation:** Pydantic
- **Document parsing:** `pypdf`, `python-multipart`
- **Agent framework:** Strands Agents
- **AI model:** Amazon Bedrock Nova Pro by default
  (`us.amazon.nova-pro-v1:0`)
- **AWS integration:** boto3 and Bedrock AgentCore
- **Infrastructure:** AWS CDK
- **Testing:** pytest

## Requirements

- Python 3.11–3.14
- Node.js 22+
- AWS CLI v2 and the AgentCore CLI for AWS deployment
- An AWS identity authorized to invoke the selected Bedrock model; AgentCore
  deployment additionally needs the applicable CDK/CloudFormation permissions

Install the deployment tools (macOS with Homebrew):

```bash
brew install uv
npm install --global @aws/agentcore
agentcore --version
```

## Run policy tests

```bash
cd backend
python3.11 -m venv .venv
source .venv/bin/activate
python -m pip install -e ".[dev]"
pytest
```

The policy tests use synthetic presets and do not call AWS or a language model.

To install the complete runtime dependencies from the requirements file:

```bash
python -m pip install -r requirements.txt
```

## Run the application locally

Configure AWS credentials using your approved local method (for example,
`aws configure sso`) and verify the account with `aws sts get-caller-identity`.
The local mode calls Bedrock directly through Strands; it does not require the
AgentCore Runtime ARN.

Terminal 1:

```bash
cd backend
source .venv/bin/activate
export AWS_REGION=us-east-1
export USE_AWS_AGENTCORE=false
uvicorn local_proxy:app --port 8000
```

Terminal 2:

```bash
cd frontend
npm install
npm run dev
```

Open the Vite URL (usually `http://localhost:5173`) and select a synthetic
loan product and income type. The dynamic checklist provides real document
upload controls and one-click sample document loaders. Bedrock model access and
model availability vary by account and Region; set `BEDROCK_MODEL_ID` to an
enabled model if the default is unavailable.
For local Bedrock mode, export it before starting Uvicorn. For an AgentCore
deployment, export it in the same shell before running `agentcore build` and
`agentcore deploy`; the CDK stack forwards it to the Runtime. If unset, the
agent uses `us.amazon.nova-pro-v1:0`.

## Deploy the AgentCore Runtime

From `backend/`, with AWS credentials active:

```bash
export AWS_REGION=us-east-1
# Optional: export BEDROCK_MODEL_ID="your-enabled-model-id"
agentcore build
agentcore deploy --region us-east-1
```

Copy the Runtime ARN printed by deployment and configure the local proxy in
Terminal 1:

```bash
export USE_AWS_AGENTCORE=true
export AGENT_RUNTIME_ARN="arn:aws:bedrock-agentcore:us-east-1:ACCOUNT_ID:runtime/RUNTIME_ID"
export AWS_REGION=us-east-1
uvicorn local_proxy:app --port 8000
```

The React app continues to call `localhost:8000`; the proxy invokes the
authenticated Runtime with the local AWS credentials and SigV4. The ARN and AWS
credentials stay on the backend, never in the browser.

## API endpoints

- `GET /api/status`: reports local or AgentCore execution mode
- `GET /api/checklist`: returns the required documents for a loan product and
  income type
- `POST /api/extract-text`: extracts text from uploaded `.pdf`, `.txt`, or
  `.csv` documents
- `POST /api/run-full-pipeline`: runs document extraction, deterministic policy
  evaluation, and Bedrock exception triage
- `POST /api/triage`: retains the existing direct policy and triage interface

Set a small AWS Budgets notification before deploying. Credits may offset
eligible charges, but are not a spending cap. Tear down the AgentCore project
after the demo. From `backend/`, these commands temporarily empty the project
resource list so AgentCore can remove its stack, then restore the project
configuration:

```bash
cp agentcore/agentcore.json /tmp/cleartoclose-agentcore.json
agentcore status --region us-east-1
agentcore remove all --yes
agentcore deploy --region us-east-1 --yes
cp /tmp/cleartoclose-agentcore.json agentcore/agentcore.json
```

Verify the Runtime and project CloudFormation stack are gone. This does not
remove the account's CDK bootstrap stack, which may be shared by other
deployments and should not be deleted as part of this demo cleanup.

## Architecture and limitations

See [ARCHITECTURE.md](./ARCHITECTURE.md) for component diagrams, runtime
topologies, API flow, and the policy-lock boundary. See [SPEC.md](./SPEC.md)
for rule semantics, data flow, and safeguards.

This prototype uses synthetic and hard-coded sample data from the UI; it is not
a production underwriting system, decision engine, compliance determination, or
borrower communication service.
