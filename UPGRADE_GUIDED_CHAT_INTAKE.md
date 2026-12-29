# Upgrade Spec: Guided Conversational Intake, Runtime Document Validation & `test_data/` Suite

## Goal
Enhance **ClearToClose Guard** so the Underwriting Co-Pilot Chat drives a **guided, stateful intake workflow** alongside the synchronized Left-Pane Document Vault, validates every uploaded document **at runtime**, and includes a structured `test_data/` directory of realistic borrower files across Loan Products and Income Types.

---

## 1. Create `test_data/` Folder with Realistic Borrower Packs
Create a top-level `test_data/` directory containing realistic, ready-to-upload `.txt` (and/or `.csv`) mortgage documents organized by scenario so the user can drag-and-drop real files from disk during live demos:

```text
test_data/
├── conventional_w2_conditional/          # Jordan Taylor — 47.06% DTI rescued by FICO 760 + 8 mos reserves, \$9,500 Zelle deposit
│   ├── 01_paystub_jordan_taylor.txt
│   ├── 02_w2_2025_2026_jordan_taylor.txt
│   ├── 03_bank_statement_2mo_taylor.txt
│   └── 04_credit_report_jordan_taylor.txt
├── fha_self_employed_approved/           # Elena Rostova — FHA 3.5% down, Schedule C + YTD P&L, clean gift letter
│   ├── 01_tax_return_1040_schedule_c_rostova.txt
│   ├── 02_ytd_profit_loss_rostova.txt
│   ├── 03_bank_statement_2mo_rostova.txt
│   ├── 04_credit_report_rostova.txt
│   └── 05_fha_gift_letter_earnest_money_rostova.txt
├── va_w2_approved/                       # Marcus Vance — VA 100% LTV (\$0 down), active COE, 38% DTI
│   ├── 01_paystub_marcus_vance.txt
│   ├── 02_w2_2yr_marcus_vance.txt
│   ├── 03_bank_statement_2mo_vance.txt
│   ├── 04_credit_report_marcus_vance.txt
│   └── 05_va_coe_dd214_vance.txt
└── conventional_w2_suspended/            # Casey Morgan — High DTI (49.19%) + low FICO (695) + 2 mos reserves -> SUSPENDED
    ├── 01_paystub_casey_morgan.txt
    ├── 02_w2_2yr_casey_morgan.txt
    ├── 03_bank_statement_2mo_morgan.txt
    └── 04_credit_report_casey_morgan.txt
```
Make sure every file in `test_data/` contains realistic structured text (borrower name, employer/business name, pay period/YTD figures, bank ledger rows with dates/descriptions/balances, credit tradelines/FICO/monthly liabilities, property purchase price & requested loan amount) so Stage 1 & Stage 2 parse them cleanly.

---

## 2. Backend Runtime Document Validation (`backend/document_agent.py` & `backend/local_proxy.py`)

### 2.1 Add `validate_single_document(...)` in `backend/document_agent.py`
Create a fast runtime validation function that inspects a single uploaded file (`filename`, `content`, `expected_doc_type`, `loan_product`, `income_type`):
- **Deterministic Pre-Checks (Instant):**
  - Reject empty or <30-character files (`is_valid = False`, `error = "Document appears empty or unreadable."`).
  - Detect actual document category (`PAYSTUBS_30D`, `W2_2YR`, `TAX_RETURNS_1040_2YR`, `YTD_PNL`, `BANK_STATEMENTS_2MO`, `CREDIT_REPORT`, `VA_COE_DD214`, `FHA_EARNEST_GIFT`) from content keywords + filename.
- **Bedrock Extraction Snippet (via `us.amazon.nova-pro-v1:0`):**
  - Extracts key verification highlights for that specific document (e.g., for Paystub: `Borrower Name`, `Gross Monthly Income`, `YTD Earnings`; for Bank Statement: `Ending Balance`, `Flagged Deposits > $4,000`; for Credit Report: `FICO Score`, `Total Monthly Liabilities`; for VA COE: `Entitlement Status`, `Funding Fee Exempt`).
- **Returns JSON:**
  ```json
  {
    "is_valid": true,
    "detected_doc_type": "PAYSTUBS_30D",
    "matches_expected": true,
    "validation_summary": "Verified 30-Day Paystub for Jordan Taylor (\$8,500.00/mo gross, \$51,000.00 YTD).",
    "key_fields": { "borrower_name": "Jordan Taylor", "monthly_income": "\$8,500.00" },
    "warnings": []
  }
  ```

### 2.2 Add `POST /api/validate-document` to `backend/local_proxy.py`
Accepts `{ "filename": "...", "content": "...", "expected_doc_type": "...", "loan_product": "...", "income_type": "..." }` and returns the runtime validation result above.

---

## 3. Frontend Guided Conversational Intake (`frontend/src/App.jsx`)

### 3.1 Dual-Sync State Machine (Chat + Left Vault Stay Synchronized)
Maintain a unified workflow state (`INTAKE_PRODUCT` → `INTAKE_INCOME` → `COLLECTING_DOCS` → `READY_TO_UNDERWRITE` → `UNDERWRITTEN`):
- **Step 1 (`INTAKE_PRODUCT`):**
  - Chat opens with a professional greeting from **ClearToClose Underwriting Co-Pilot**: *"Select the Loan Product to begin file intake, or upload a borrower packet directly."*
  - Renders clickable quick-reply pills directly in the chat stream: `Conventional (FNMA)`, `FHA (HUD 4000.1)`, `VA (Veterans Affairs)`.
  - Selecting via chat **or** via the Left Pane dropdown advances to `INTAKE_INCOME`.
- **Step 2 (`INTAKE_INCOME`):**
  - Co-Pilot asks: *"How is the borrower's qualifying income documented?"* with clickable pills: `W-2 Salaried` and `Self-Employed (1040 / Schedule C)`.
  - Selecting via chat **or** Left Pane immediately computes the required checklist (`4` or `5` documents) and transitions to `COLLECTING_DOCS`.
- **Step 3 (`COLLECTING_DOCS` — Sequential One-at-a-Time Prompting & Runtime Validation):**
  - Co-Pilot identifies the **next missing required document** in order and prompts:
    - *"Step 1 of 4: Please attach **Bank Statements (2 Months)** (`.pdf`, `.txt`, `.csv`) using the paperclip below, drag-and-drop a file from `test_data/`, or click **Attach Standard File**."*
  - When a file is attached (in chat or left pane):
    1. Calls `POST /api/validate-document` immediately at runtime.
    2. Displays an inline **Runtime Validation Card** inside the chat bubble showing:
       - `✓ VALIDATED` badge (emerald) or `⚠ MISMATCH / WARNING` badge (amber)
       - Extracted key fields (`FICO: 760`, `Monthly Income: $8,500`, etc.)
    3. Updates the Left Pane Document Vault slot to `VERIFIED IN FILE`.
    4. Automatically prompts for the **next missing document** until all required documents are verified.
- **Step 4 (`UNDERWRITTEN` — Auto-Trigger Full Pipeline):**
  - As soon as the last required document passes runtime validation, Co-Pilot posts: *"All required stipulations verified (4/4). Running Agency Policy-as-Code & Bedrock Exception Triage..."*, automatically calls `POST /api/run-full-pipeline`, renders the complete 3-Stage Underwriting Audit Card + Borrower LOE inline, and unlocks follow-up Q&A chat.
- **Reset / New Loan Button:** Include a **"New Loan Intake"** button in the top bar so you can reset the conversational intake cleanly between scenarios during your interview.
