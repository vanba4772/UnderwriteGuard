# Upgrade Spec: 3-Stage Mortgage Pipeline (Product + Income Checklist → Policy-as-Code → Bedrock Triage)

## Architectural Goal
Upgrade **ClearToClose Guard** into a **3-Stage Mortgage Underwriting Pipeline** grounded in real mortgage origination domain rules:
1. **Stage 1 — Dynamic Document Checklist & Document Parsing Agent (AWS Bedrock Nova Pro):**
   - Separates **Loan Product** (`CONVENTIONAL`, `FHA`, `VA`) from **Borrower Income Type** (`W2_SALARIED`, `SELF_EMPLOYED`).
   - Dynamically computes required documents across three layers: **Base Asset/Credit Docs**, **Income Type Docs**, and **Loan Product Docs**.
   - Parses uploaded files (`.pdf`, `.txt`, `.csv`) or 1-click realistic demo documents to extract structured figures, evidence citations, and unstructured bank statement notes.
2. **Stage 2 — Deterministic Policy-as-Code Engine (`backend/policy_engine.py`):**
   - Evaluates product-specific agency rules (**Fannie Mae / Freddie Mac**, **FHA HUD 4000.1**, and **VA Pamphlet 26-7**).
   - Locks metrics (`front_end_dti`, `back_end_dti`, `ltv`, `large_deposit_threshold`), compensating factors, conditions, and final disposition (`APPROVED`, `CONDITIONAL_APPROVAL`, `SUSPENDED`). **Zero LLM math.**
3. **Stage 3 — Exception Triage & Borrower LOE Agent (`backend/agent.py`):**
   - Reads the locked disposition and Stage 1 bank statement anomalies, synthesizes an underwriter summary, and drafts a tailored borrower **Letter of Explanation (LOE)**.

---

## 2. Dynamic Document Checklist Matrix (Domain-Accurate)

Build a helper `get_required_documents(loan_product: str, income_type: str) -> list[dict]` shared by backend validation and frontend rendering:

1. **Base Asset & Credit Docs (Required for ALL loans):**
   - `BANK_STATEMENTS_2MO`: **Bank Statements (2 Months)** — Asset seasoning & large deposit audit
   - `CREDIT_REPORT`: **Tri-Merge Credit Report Summary** — FICO score & monthly liability obligations
2. **Income Type Docs (Driven by `income_type`):**
   - If `W2_SALARIED`:
     - `PAYSTUBS_30D`: **Recent Paystubs (30 Days)** — YTD earnings & pay frequency
     - `W2_2YR`: **W-2 Forms (2 Years)** — Historical base/bonus verification
   - If `SELF_EMPLOYED`:
     - `TAX_RETURNS_1040_2YR`: **Personal 1040 Tax Returns + Schedule C (2 Years)** — Net self-employment income
     - `YTD_PNL`: **YTD Profit & Loss Statement** — Current-year business cash flow stability
3. **Loan Product Docs (Driven by `loan_product`):**
   - If `CONVENTIONAL`: *(No extra government eligibility doc required)*
   - If `FHA`:
     - `FHA_EARNEST_GIFT`: **Earnest Money & Gift Letter Proof** — Minimum required investment (3.5%) & donor verification
   - If `VA`:
     - `VA_COE_DD214`: **VA Certificate of Eligibility (COE) & DD-214** — Veteran entitlement & funding fee status

---

## 3. Backend Implementation (`backend/`)

### 3.1 Dependencies (`backend/requirements.txt`)
Ensure `pypdf` and `python-multipart` are installed in `backend/.venv` (`pip install pypdf python-multipart`) alongside `strands-agents`, `bedrock-agentcore`, `fastapi`, `uvicorn`, `boto3`, `pydantic`, and `pytest`.

### 3.2 `backend/policy_engine.py` (Product-Specific Deterministic Rules)
Update `LoanApplication` to include:
- `loan_product: Literal["CONVENTIONAL", "FHA", "VA"] = "CONVENTIONAL"`
- `income_type: Literal["W2_SALARIED", "SELF_EMPLOYED"] = "W2_SALARIED"`

Apply deterministic rules per `loan_product`:
- **`CONVENTIONAL` (Fannie Mae / Freddie Mac):**
  - `FNMA-B3-5.1-01`: Minimum FICO `>= 620` (else `FAIL` hard stop).
  - `FNMA-B3-6-02`: Back-End DTI `<= 45.0%` (`PASS`), or `45.01% - 50.0%` if `credit_score >= 740` AND `liquid_reserves_months >= 6.0` (`PASS_WITH_COMP_FACTORS`), else `FAIL` hard stop.
  - `FNMA-B2-1.2-01`: LTV `<= 80.0%` (`PASS`), `80.01% - 97.0%` (`CONDITIONAL` -> `COND-PMI: Obtain active Private Mortgage Insurance binder`), `> 97.0%` (`FAIL` hard stop).
  - `FNMA-B3-4.2-02`: Flag deposits `> 50%` of `monthly_income` (`EXCEPTION_TRIGGERED` -> `COND-LOE-DEP`).
- **`FHA` (HUD Handbook 4000.1):**
  - `FHA-4000.1-FICO`: Minimum FICO `>= 580` for 3.5% down (`PASS`), else `FAIL` hard stop.
  - `FHA-4000.1-DTI`: Back-End DTI `<= 46.99%` (`PASS`), or `47.0% - 55.0%` if `credit_score >= 680` AND `liquid_reserves_months >= 3.0` (`PASS_WITH_COMP_FACTORS`), else `FAIL` hard stop.
  - `FHA-4000.1-LTV`: LTV `<= 96.5%` (`CONDITIONAL` -> `COND-UFMIP: Verify FHA Upfront & Annual MIP calculation`), `> 96.5%` (`FAIL` hard stop).
  - `FHA-4000.1-DEP`: Flag deposits `> 50%` of `monthly_income` (`EXCEPTION_TRIGGERED` -> `COND-LOE-DEP`).
- **`VA` (VA Pamphlet 26-7 — Core Freedom Mortgage Product):**
  - `VA-26-7-FICO`: Lender overlay minimum FICO `>= 580` (`PASS`), else `FAIL` hard stop.
  - `VA-26-7-LTV`: LTV `<= 100.0%` (`PASS` — 0% down eligible, no monthly PMI), `> 100.0%` (`FAIL` hard stop).
  - `VA-26-7-DTI`: Back-End DTI `<= 41.0%` (`PASS`), or `41.01% - 55.0%` if `credit_score >= 680` AND `liquid_reserves_months >= 3.0` (`PASS_WITH_COMP_FACTORS` — strong residual income & reserves offset >41% DTI benchmark), else `FAIL` hard stop.
  - `VA-26-7-COE`: Add `COND-VA-COE: Verify active Certificate of Eligibility (COE) & Funding Fee exemption status` if `loan_product == "VA"`.
  - `VA-26-7-DEP`: Flag deposits `> 50%` of `monthly_income` (`EXCEPTION_TRIGGERED` -> `COND-LOE-DEP`).

### 3.3 `backend/document_agent.py` (Stage 1 Document Parsing Agent)
Use `strands.Agent` with `os.getenv("BEDROCK_MODEL_ID", "us.amazon.nova-pro-v1:0")` and `structured_output_model=ExtractedLoanPackage`:
- **`ExtractedLoanPackage` Pydantic schema:**
  - `loan_application: LoanApplication`
  - `extraction_citations: list[dict]` (`field_name`, `extracted_value`, `source_document`, `evidence_snippet`)
  - `missing_documents: list[str]` (computed deterministically via `get_required_documents(loan_product, income_type)` against attached `doc_type` keys)
  - `stage1_trace: list[str]`
- Extracts income, PITI housing payment, recurring debts, loan amount, property value, FICO score, liquid reserves (in months), itemized recent deposits, and bank statement notes directly from the attached documents.

### 3.4 `backend/local_proxy.py` (Unified API Endpoints)
Keep existing `/api/status` and `/api/triage`, and add:
- `GET /api/checklist?loan_product=CONVENTIONAL&income_type=W2_SALARIED`: Returns the required document checklist for the UI.
- `POST /api/extract-text`: Accepts multipart `UploadFile` (`.pdf`, `.txt`, `.csv`), extracts text via `pypdf` (for PDF) or UTF-8 decode, and returns `{ "filename": ..., "content": ... }`.
- `POST /api/run-full-pipeline`: Accepts `{ "loan_product": "...", "income_type": "...", "documents": [...] }`, runs **Stage 1 (`document_agent.py`)** -> **Stage 2 (`policy_engine.py`)** -> **Stage 3 (`agent.py`)**, and returns `{ "stage1": ..., "stage2": ..., "stage3": ... }`.

---

## 4. Frontend Implementation (`frontend/src/App.jsx`)

### 4.1 Header & 3-Stage Pipeline Stepper
- Title: **ClearToClose Guard** | Subtitle: *Stage 1: Document Agent → Stage 2: Deterministic Policy-as-Code → Stage 3: AWS Bedrock Exception Triage*
- Visual 3-step progress bar highlighting active/completed stages during execution.

### 4.2 Left Panel: Loan Product + Income Type Selectors & Dynamic Document Checklist
- **Two Separate Selectors:**
  1. **Loan Product:** `Conventional (FNMA)` | `FHA (HUD 4000.1)` | `VA (Veterans Affairs)`
  2. **Borrower Income Type:** `W-2 Salaried` | `Self-Employed (1040 / Schedule C)`
- **Quick Demo Pack Loader ("Load Complete Demo Docs"):**
  - Includes rich, realistic sample document packs tailored to the selected `loan_product` + `income_type` (e.g., for `VA` + `W2_SALARIED`: Paystub showing `$8,500/mo` gross, W-2s, 2-Month Bank Statement with `$9,500` Zelle transfer memo `"repayment + car split"`, Tri-Merge Credit Report showing `760` FICO, and VA COE).
- **Interactive Document Checklist Cards:**
  - Renders each required document for the chosen Product + Income Type.
  - Each card supports:
    - Real file upload (`<input type="file" accept=".pdf,.txt,.csv" />` calling `/api/extract-text`),
    - One-click **"Attach Sample Doc"** button, and
    - Expandable preview/edit of the parsed document text.
  - Shows clear `ATTACHED` (green) vs. `MISSING` (amber/red) badges.
- **Primary Action Button:** **"Run 3-Stage Underwriting Pipeline"**

### 4.3 Right Panel: Stacked 3-Stage Audit Output
1. **Stage 1 Card — Document Agent Extraction & Lineage:**
   - Displays extracted numbers + Citation Lineage Table (`Field` | `Extracted Value` | `Source Document` | `Evidence Snippet`) + any `missing_documents` alert.
2. **Stage 2 Card — Deterministic Policy-as-Code Verdict:**
   - Locked Disposition badge (`APPROVED`, `CONDITIONAL_APPROVAL`, `SUSPENDED`), DTI/LTV/Large Deposit KPI cards, and Agency Rule Table (`FNMA` / `FHA` / `VA` rule IDs + Pass/Fail verdicts).
3. **Stage 3 Card — AWS Bedrock Exception Triage & Borrower LOE:**
   - Executive underwriter summary, agent execution trace, and copyable borrower **Letter of Explanation (LOE)** email.
