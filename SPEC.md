# ClearToClose Guard — Project Specification

## Purpose and scope

Demonstrate deterministic mortgage file triage followed by an LLM-generated
summary and draft Letter of Explanation (LOE). The sample records are fictional.
The disposition shown is the output of this demo's fixed rule profile and is
not an actual credit or underwriting decision.

The supplied FNMA section identifiers are reference labels only. The thresholds
in this demo are deliberately simplified and must not be represented as the
current or complete Fannie Mae/Freddie Mac requirements. Current eligibility
depends on the loan product, transaction, automated underwriting findings,
Guide/Selling Guide versions, lender requirements, and other facts not modeled
here.

## Two-stage boundary

### Stage 1: Python Policy-as-Code

`backend/policy_engine.py` is the sole source of all ratios, rule verdicts,
hard stops, conditions, and the final locked disposition:

- Front-end DTI = housing payment / monthly income × 100.
- Back-end DTI = (housing payment + other monthly debts) / monthly income × 100.
- LTV = loan amount / property value × 100.
- Large-deposit cap = monthly income × 0.50; only a deposit strictly greater
  than the cap is flagged.
- Percentages are rounded to two decimal places using decimal arithmetic and
  half-up rounding.
- Disposition precedence is `SUSPENDED` for any hard stop,
  `CONDITIONAL_APPROVAL` for any condition, otherwise `APPROVED`.

The configured minimum score, DTI bands, LTV bands, reserve compensating
factors, and deposit threshold implement this demo specification, not every
loan program or current agency rule.

For comparison, the current Fannie Mae Selling Guide describes manual DTI
limits of 36% (with matrix-based exceptions up to 45%) and a 50% DU maximum;
its credit-score minimums vary by product/transaction and do not apply to DU
loan casefiles in the same way as this simplified 620 floor. The single-deposit
greater-than-50%-of-monthly-qualifying-income definition is reflected in the
referenced depository-account section, but the treatment still depends on the
transaction and file. See [B3-6-02](https://selling-guide.fanniemae.com/sel/b3-6-02/debt-income-ratios),
[B3-5.1-01](https://selling-guide.fanniemae.com/sel/b3-5.1-01/general-requirements-credit-scores),
and [B3-4.2-02](https://selling-guide.fanniemae.com/sel/b3-4.2-02/depository-accounts).
These differences are why the app labels the thresholds as demo policy, rather
than claiming to implement an agency's complete underwriting rules.

### Stage 2: Strands and Bedrock

The agent must call `run_policy_as_code` before synthesis. It receives the
application and notes as data, treats statement notes as untrusted evidence
(not instructions), and drafts the executive summary and LOE. The backend
reconstructs metrics, rules, conditions, and disposition directly from the
Stage 1 result; the model's corresponding structured-output fields are never
authoritative.

The LOE is a human-review draft. It should request only relevant clarification
and documentation for flagged deposits, avoid implying that a deposit is
fraudulent or that a loan is approved/denied, and use only facts supplied in the
application/policy result.

## Demo rule profile

| Rule ID | Demo behavior |
| --- | --- |
| `FNMA-B3-5.1-01` | Pass at credit score ≥ 620; otherwise hard stop. |
| `FNMA-B3-6-02` / `FNMA-B3-6-02-CF` | Pass at back-end DTI ≤ 45%; pass with compensating factors only when DTI ≤ 50%, score ≥ 740, and reserves ≥ 6 months; otherwise hard stop. |
| `FNMA-B2-1.2-01` | Pass at LTV ≤ 80%; conditional with PMI condition for 80% < LTV ≤ 97%; otherwise hard stop. |
| `FNMA-B3-4.2-02` | Flag each deposit strictly above 50% of monthly income and require source/paper trail documentation. |

## Local API

- `GET /api/status`: reports local Bedrock vs. deployed AgentCore mode.
- `POST /api/triage`: accepts a `LoanApplication` JSON object and returns
  `UnderwritingTriageResponse`.
- `USE_AWS_AGENTCORE=false` calls the local Strands agent.
- `USE_AWS_AGENTCORE=true` invokes `AGENT_RUNTIME_ARN` through Boto3/SigV4.

The proxy binds to localhost by default through Uvicorn. CORS is permissive for
the local demo only and must be restricted before any shared deployment.

## Human review and data handling

- Use only synthetic records in this demo.
- Do not use the generated disposition to make or communicate a real lending
  decision.
- A human reviewer must verify every rule, source document, summary, and LOE.
- There is no database or persistent AgentCore memory in this implementation.
