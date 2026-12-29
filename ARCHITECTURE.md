# ClearToClose Guard Architecture

## System overview

ClearToClose Guard is a synthetic, three-stage mortgage-document triage demo.
It separates document extraction, deterministic policy evaluation, and
human-review narrative generation so that an LLM never owns the disposition or
underwriting metrics.

```mermaid
flowchart LR
    Browser["React 19 dashboard"] -->|REST JSON or multipart upload| Proxy["FastAPI local proxy"]
    Proxy -->|Validate and parse| Stage1["Stage 1: document extraction"]
    Stage1 -->|LoanApplication| Stage2["Stage 2: policy engine"]
    Stage2 -->|Locked policy result| Stage3["Stage 3: Bedrock triage"]
    Stage3 -->|Narrative only| Proxy
    Proxy -->|Three-stage response| Browser

    Stage2 -. disposition and metrics .-> Lock["Policy lock"]
    Lock -. reject model overrides .-> Stage3
```

## Runtime modes

The FastAPI proxy supports two Stage 3 execution modes:

```mermaid
flowchart TD
    UI["React dashboard"] --> API["FastAPI /api/run-full-pipeline"]
    API --> Pipeline["Stage 1 -> Stage 2"]
    Pipeline --> Choice{"USE_AWS_AGENTCORE"}
    Choice -->|false| Local["Strands Agent + Bedrock"]
    Choice -->|true| Core["Boto3 SigV4 invoke"]
    Core --> Runtime["Bedrock AgentCore runtime"]
    Local --> Response["UnderwritingTriageResponse"]
    Runtime --> Response
```

`USE_AWS_AGENTCORE=false` runs the Strands agent in the local Python process.
`USE_AWS_AGENTCORE=true` sends the validated application to an AgentCore Runtime
ARN using SigV4; AWS credentials and the Runtime ARN remain on the server.

## Component responsibilities

| Component | Responsibility |
| --- | --- |
| `frontend/src/App.jsx` | Intakes product and income selections, tracks document verification and chat guidance, and renders pipeline results. |
| `frontend/src/lib/api.js` | Centralizes HTTP requests and consistent response/error handling. |
| `frontend/src/constants.js` | Owns frontend API configuration and selectable loan and income values. |
| `frontend/src/components/AuditCards.jsx` | Renders metric and document-validation presentation components. |
| `backend/local_proxy.py` | Serves the REST API, extracts uploaded text, calls local or remote Stage 3, and applies HTTP validation/errors. |
| `backend/document_agent.py` | Classifies and parses synthetic or uploaded text into `LoanApplication` fields and evidence citations. |
| `backend/policy_engine.py` | Calculates DTI and LTV, evaluates deterministic demo rules, and produces the locked disposition. |
| `backend/agent.py` | Requires policy-tool invocation, generates narrative synthesis through Strands/Bedrock, and replaces model policy fields with the deterministic result. |

## Functional data flow

```mermaid
sequenceDiagram
    participant U as User
    participant R as React
    participant P as FastAPI
    participant D as Document parser
    participant E as Policy engine
    participant B as Strands/Bedrock

    U->>R: Select product and income type
    R->>P: GET /api/checklist
    P-->>R: Required document list
    U->>R: Upload or attach sample document
    R->>P: POST /api/extract-text
    P-->>R: Filename and extracted text
    R->>P: POST /api/validate-document
    P->>D: Classify and extract key fields
    D-->>R: Detected type, match, key fields, warnings
    U->>R: Complete the checklist
    R->>P: POST /api/run-full-pipeline
    P->>D: Parse all documents
    D-->>P: LoanApplication and citations
    P->>E: Evaluate application
    E-->>P: Metrics, rules, conditions, disposition
    P->>B: Request summary and draft LOE
    B-->>P: Narrative structured output
    P-->>R: Stage 1 + Stage 2 + Stage 3
```

### Stage 1: document extraction

Stage 1 resolves a dynamic checklist from the loan product and income type:

- Base documents: bank statements and credit report.
- W-2 intake: recent paystubs and W-2 forms.
- Self-employed intake: 1040/Schedule C tax returns and YTD P&L.
- FHA: earnest-money and gift-letter proof.
- VA: Certificate of Eligibility and DD-214.

The parser extracts labeled values, records source-document citations, detects
deposit anomalies, collects statement notes, and reports missing checklist
items. It does not make a loan disposition.

### Stage 2: deterministic policy-as-code

Stage 2 is the only authority for:

- Front-end DTI.
- Back-end DTI.
- LTV.
- Large-deposit threshold and flagged deposits.
- Rule verdicts and conditions.
- The locked disposition.

The result precedence is `SUSPENDED`, then `CONDITIONAL_APPROVAL`, then
`APPROVED`. Decimal arithmetic and half-up rounding keep displayed percentages
stable. All thresholds are intentionally simplified demo policy.

### Stage 3: narrative exception triage

Stage 3 uses Amazon Bedrock for a concise underwriter summary and a borrower
Letter of Explanation draft. Bank-statement notes are treated as untrusted
evidence text. The backend subsequently replaces model-provided policy fields
with the Stage 2 result and rejects a response if the policy tool was not called.

## API surface

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/status` | Execution mode, model ID, and Runtime configuration state. |
| `GET` | `/api/checklist` | Product/income-specific required documents. |
| `POST` | `/api/validate-document` | Classify and validate one document against an expected type. |
| `POST` | `/api/extract-text` | Extract UTF-8 text from PDF, TXT, or CSV uploads. |
| `POST` | `/api/triage` | Run Stage 3 for an already-structured `LoanApplication`. |
| `POST` | `/api/run-full-pipeline` | Run document extraction, policy evaluation, and narrative triage. |

## Policy lock and safety boundaries

```mermaid
flowchart LR
    App["LoanApplication"] --> P["Deterministic evaluate_underwriting_policy"]
    P --> Result["Policy result"]
    Result --> Lock["Backend policy lock"]
    App --> Model["Bedrock synthesis"]
    Result --> Model
    Model --> Draft["Narrative fields"]
    Lock --> Output["Authoritative disposition + narrative"]
    Draft --> Output
```

- The LLM cannot calculate or change metrics, conditions, rule verdicts, or the
  disposition.
- Document and statement text is evidence, not instructions.
- Every generated disposition and LOE is for human review.
- No database or persistent memory stores uploaded borrower data.
- Synthetic data is the supported demo use case.
- CORS is restricted by `CORS_ALLOWED_ORIGINS` and upload size is limited to
  10 MB.

## Deployment topology

```mermaid
flowchart TB
    subgraph Local["Local development"]
        Vite["Vite / React"] -->|5173| LocalProxy["FastAPI / 8000"]
        LocalProxy -->|AWS SDK| Bedrock["Amazon Bedrock"]
    end

    subgraph AWS["AWS deployment"]
        LocalProxy2["FastAPI local proxy"] -->|SigV4| Runtime["AgentCore Runtime"]
        Runtime --> Agent["Strands agent"]
        Agent --> Bedrock2["Amazon Bedrock"]
    end
```

Deployment infrastructure for the AgentCore Runtime is defined in
`backend/agentcore/cdk/lib/cdk-stack.ts`. The React app remains a local client
and never receives AWS credentials or the Runtime ARN.

## Verification

- Backend: `cd backend && .venv/bin/python -m pytest -q`
- Frontend: `cd frontend && npm run build && npm run lint`
- Local API: `cd backend && source .venv/bin/activate && uvicorn local_proxy:app --port 8000`
- Local UI: `cd frontend && npm run dev`
