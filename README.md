# ClearToClose Guard

**Deterministic Policy-as-Code & Agentic Mortgage Underwriting Triage on AWS Bedrock**

ClearToClose Guard is a demo of a strict two-stage workflow:

1. **Python Policy-as-Code** calculates DTI/LTV, evaluates the configured demo
   rules, generates conditions, and locks the disposition.
2. **Strands + Amazon Bedrock** must invoke that policy tool, compare flagged
   deposits to the supplied statement notes, and draft reviewer/borrower text.

The LLM does not own the policy calculations or final disposition. The backend
rebuilds the returned metrics and disposition from the deterministic policy
result, regardless of what the model returns in those fields.

> **Demo-only policy profile.** The thresholds and FNMA section labels are a
> simplified, configurable demonstration—not an official Fannie Mae/Freddie Mac
> underwriting decision or a substitute for the current Selling/Guide rules,
> DU/LPA findings, product eligibility, lender overlays, or human review.
> Never enter real borrower information.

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
borrower preset. Bedrock model access and model availability vary by account and
Region; set `BEDROCK_MODEL_ID` to an enabled model if the default is unavailable.
For local Bedrock mode, export it before starting Uvicorn. For an AgentCore
deployment, export it in the same shell before running `agentcore build` and
`agentcore deploy`; the CDK stack forwards it to the Runtime. If unset, the
agent uses its configured default model ID.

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

See [SPEC.md](./SPEC.md) for rule semantics, data flow, and safeguards. This
prototype uses hard-coded sample data from the UI; it is not a production
underwriting system, decision engine, compliance determination, or borrower
communication service.
