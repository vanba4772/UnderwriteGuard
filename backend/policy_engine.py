"""Deterministic, illustrative policy rules for the ClearToClose Guard demo."""

from datetime import date
from decimal import Decimal, ROUND_HALF_UP
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat


Disposition = Literal["APPROVED", "CONDITIONAL_APPROVAL", "SUSPENDED"]
Verdict = Literal["PASS", "PASS_WITH_COMP_FACTORS", "CONDITIONAL", "FAIL", "EXCEPTION_TRIGGERED"]
_CENT = Decimal("0.01")


class DepositItem(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    amount: FiniteFloat = Field(gt=0)
    date: date
    description: str = Field(min_length=1, max_length=250)


class LoanApplication(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    loan_product: Literal["CONVENTIONAL", "FHA", "VA"] = "CONVENTIONAL"
    income_type: Literal["W2_SALARIED", "SELF_EMPLOYED"] = "W2_SALARIED"
    monthly_income: FiniteFloat = Field(gt=0)
    proposed_housing_payment: FiniteFloat = Field(ge=0)
    other_monthly_debts: FiniteFloat = Field(ge=0)
    credit_score: int = Field(ge=300, le=850, strict=True)
    liquid_reserves_months: FiniteFloat = Field(ge=0)
    loan_amount: FiniteFloat = Field(gt=0)
    property_value: FiniteFloat = Field(gt=0)
    recent_deposits: list[DepositItem] = Field(default_factory=list)
    bank_statement_notes: str = Field(default="", max_length=4_000)


def get_required_documents(loan_product: str, income_type: str) -> list[dict[str, str]]:
    """Return the shared deterministic document checklist for the selected product and income."""
    if loan_product not in {"CONVENTIONAL", "FHA", "VA"}:
        raise ValueError(f"Unsupported loan product: {loan_product}")
    if income_type not in {"W2_SALARIED", "SELF_EMPLOYED"}:
        raise ValueError(f"Unsupported income type: {income_type}")

    documents = [
        {
            "doc_type": "BANK_STATEMENTS_2MO",
            "title": "Bank Statements (2 Months)",
            "purpose": "Asset seasoning & large deposit audit",
        },
        {
            "doc_type": "CREDIT_REPORT",
            "title": "Tri-Merge Credit Report Summary",
            "purpose": "FICO score & monthly liability obligations",
        },
    ]
    if income_type == "W2_SALARIED":
        documents.extend(
            [
                {
                    "doc_type": "PAYSTUBS_30D",
                    "title": "Recent Paystubs (30 Days)",
                    "purpose": "YTD earnings & pay frequency",
                },
                {
                    "doc_type": "W2_2YR",
                    "title": "W-2 Forms (2 Years)",
                    "purpose": "Historical base/bonus verification",
                },
            ]
        )
    else:
        documents.extend(
            [
                {
                    "doc_type": "TAX_RETURNS_1040_2YR",
                    "title": "Personal 1040 Tax Returns + Schedule C (2 Years)",
                    "purpose": "Net self-employment income",
                },
                {
                    "doc_type": "YTD_PNL",
                    "title": "YTD Profit & Loss Statement",
                    "purpose": "Current-year business cash flow stability",
                },
            ]
        )
    if loan_product == "FHA":
        documents.append(
            {
                "doc_type": "FHA_EARNEST_GIFT",
                "title": "Earnest Money & Gift Letter Proof",
                "purpose": "Minimum required investment (3.5%) & donor verification",
            }
        )
    elif loan_product == "VA":
        documents.append(
            {
                "doc_type": "VA_COE_DD214",
                "title": "VA Certificate of Eligibility (COE) & DD-214",
                "purpose": "Veteran entitlement & funding fee status",
            }
        )
    return documents


def _raw_percentage(numerator: Decimal, denominator: Decimal) -> Decimal:
    return numerator / denominator * Decimal("100")


def _display_percentage(value: Decimal) -> float:
    return float(value.quantize(_CENT, rounding=ROUND_HALF_UP))


def _currency(value: float) -> str:
    return f"${value:,.2f}"


def evaluate_underwriting_policy(app: LoanApplication) -> dict[str, Any]:
    """Evaluate the demo rule profile and return its immutable policy result."""
    monthly_income = Decimal(str(app.monthly_income))
    housing_payment = Decimal(str(app.proposed_housing_payment))
    other_monthly_debts = Decimal(str(app.other_monthly_debts))
    loan_amount = Decimal(str(app.loan_amount))
    property_value = Decimal(str(app.property_value))

    raw_front_end_dti = _raw_percentage(housing_payment, monthly_income)
    raw_back_end_dti = _raw_percentage(
        housing_payment + other_monthly_debts,
        monthly_income,
    )
    raw_ltv = _raw_percentage(loan_amount, property_value)
    front_end_dti = _display_percentage(raw_front_end_dti)
    back_end_dti = _display_percentage(raw_back_end_dti)
    ltv = _display_percentage(raw_ltv)
    deposit_threshold = monthly_income * Decimal("0.50")
    large_deposit_threshold = float(deposit_threshold)

    hard_stops: list[str] = []
    conditions_required: list[str] = []
    rules_evaluated: list[dict[str, str]] = []

    if app.loan_product == "CONVENTIONAL":
        credit_pass = app.credit_score >= 620
        credit_verdict: Verdict = "PASS" if credit_pass else "FAIL"
        credit_detail = (
            f"Credit score {app.credit_score} is at least 620."
            if credit_pass else f"Credit score {app.credit_score} is below 620."
        )
        if not credit_pass:
            hard_stops.append(f"HARD-STOP-CREDIT: Credit score {app.credit_score} is below 620.")
        rules_evaluated.append({"rule_id": "FNMA-B3-5.1-01", "policy_check": "Minimum FICO Score", "verdict": credit_verdict, "detail": credit_detail})

        if raw_back_end_dti <= Decimal("45.0"):
            dti_verdict = "PASS"
            dti_detail = f"Displayed back-end DTI {back_end_dti:.2f}% is at or below 45.00%."
        elif raw_back_end_dti <= Decimal("50.0") and app.credit_score >= 740 and app.liquid_reserves_months >= 6.0:
            dti_verdict = "PASS_WITH_COMP_FACTORS"
            dti_detail = f"DTI {back_end_dti:.2f}% has compensating factors: FICO 740+ and 6+ months reserves."
        else:
            dti_verdict = "FAIL"
            dti_detail = f"Back-end DTI {back_end_dti:.2f}% exceeds 45.00% without required compensating factors."
            hard_stops.append(f"HARD-STOP-DTI: {dti_detail}")
        rules_evaluated.append({"rule_id": "FNMA-B3-6-02", "policy_check": "Back-End DTI / Compensating Factors", "verdict": dti_verdict, "detail": dti_detail})

        if raw_ltv <= Decimal("80.0"):
            ltv_verdict = "PASS"
            ltv_detail = f"LTV {ltv:.2f}% is at or below 80.00%."
        elif raw_ltv <= Decimal("97.0"):
            ltv_verdict = "CONDITIONAL"
            ltv_detail = f"LTV {ltv:.2f}% is above 80.00% and at or below 97.00%."
            conditions_required.append("COND-PMI: Obtain active Private Mortgage Insurance binder")
        else:
            ltv_verdict = "FAIL"
            ltv_detail = f"LTV {ltv:.2f}% exceeds 97.00%."
            hard_stops.append(f"HARD-STOP-LTV: {ltv_detail}")
        rules_evaluated.append({"rule_id": "FNMA-B2-1.2-01", "policy_check": "LTV & PMI Gate", "verdict": ltv_verdict, "detail": ltv_detail})
        deposit_rule_id = "FNMA-B3-4.2-02"

    elif app.loan_product == "FHA":
        credit_pass = app.credit_score >= 580
        credit_verdict = "PASS" if credit_pass else "FAIL"
        credit_detail = f"FICO {app.credit_score} meets the FHA 580 minimum." if credit_pass else f"FICO {app.credit_score} is below the FHA 580 minimum."
        if not credit_pass:
            hard_stops.append(f"HARD-STOP-CREDIT: FICO {app.credit_score} is below 580.")
        rules_evaluated.append({"rule_id": "FHA-4000.1-FICO", "policy_check": "Minimum FICO for 3.5% Down", "verdict": credit_verdict, "detail": credit_detail})

        if raw_back_end_dti <= Decimal("46.99"):
            dti_verdict = "PASS"
            dti_detail = f"Back-end DTI {back_end_dti:.2f}% is at or below 46.99%."
        elif raw_back_end_dti <= Decimal("55.0") and app.credit_score >= 680 and app.liquid_reserves_months >= 3.0:
            dti_verdict = "PASS_WITH_COMP_FACTORS"
            dti_detail = f"DTI {back_end_dti:.2f}% has compensating factors: FICO 680+ and 3+ months reserves."
        else:
            dti_verdict = "FAIL"
            dti_detail = f"Back-end DTI {back_end_dti:.2f}% is outside FHA parameters."
            hard_stops.append(f"HARD-STOP-DTI: {dti_detail}")
        rules_evaluated.append({"rule_id": "FHA-4000.1-DTI", "policy_check": "Back-End DTI & Compensating Factors", "verdict": dti_verdict, "detail": dti_detail})

        if raw_ltv <= Decimal("96.5"):
            ltv_verdict = "CONDITIONAL"
            ltv_detail = f"LTV {ltv:.2f}% is at or below 96.50%; FHA MIP must be verified."
            conditions_required.append("COND-UFMIP: Verify FHA Upfront & Annual MIP calculation")
        else:
            ltv_verdict = "FAIL"
            ltv_detail = f"LTV {ltv:.2f}% exceeds 96.50%."
            hard_stops.append(f"HARD-STOP-LTV: {ltv_detail}")
        rules_evaluated.append({"rule_id": "FHA-4000.1-LTV", "policy_check": "FHA LTV & MIP Gate", "verdict": ltv_verdict, "detail": ltv_detail})
        deposit_rule_id = "FHA-4000.1-DEP"

    else:
        credit_pass = app.credit_score >= 580
        credit_verdict = "PASS" if credit_pass else "FAIL"
        credit_detail = f"FICO {app.credit_score} meets the VA lender overlay 580 minimum." if credit_pass else f"FICO {app.credit_score} is below the VA lender overlay 580 minimum."
        if not credit_pass:
            hard_stops.append(f"HARD-STOP-CREDIT: FICO {app.credit_score} is below 580.")
        rules_evaluated.append({"rule_id": "VA-26-7-FICO", "policy_check": "Lender Overlay Minimum FICO", "verdict": credit_verdict, "detail": credit_detail})

        if raw_ltv <= Decimal("100.0"):
            ltv_verdict = "PASS"
            ltv_detail = f"LTV {ltv:.2f}% is at or below 100.00%; no monthly PMI."
        else:
            ltv_verdict = "FAIL"
            ltv_detail = f"LTV {ltv:.2f}% exceeds 100.00%."
            hard_stops.append(f"HARD-STOP-LTV: {ltv_detail}")
        rules_evaluated.append({"rule_id": "VA-26-7-LTV", "policy_check": "VA LTV / Zero-Down Eligibility", "verdict": ltv_verdict, "detail": ltv_detail})

        if raw_back_end_dti <= Decimal("41.0"):
            dti_verdict = "PASS"
            dti_detail = f"Back-end DTI {back_end_dti:.2f}% is at or below 41.00%."
        elif raw_back_end_dti <= Decimal("55.0") and app.credit_score >= 680 and app.liquid_reserves_months >= 3.0:
            dti_verdict = "PASS_WITH_COMP_FACTORS"
            dti_detail = f"DTI {back_end_dti:.2f}% has strong residual income and reserve offsets."
        else:
            dti_verdict = "FAIL"
            dti_detail = f"Back-end DTI {back_end_dti:.2f}% exceeds 41.00% without required VA offsets."
            hard_stops.append(f"HARD-STOP-DTI: {dti_detail}")
        rules_evaluated.append({"rule_id": "VA-26-7-DTI", "policy_check": "Back-End DTI / Residual Income Factors", "verdict": dti_verdict, "detail": dti_detail})
        conditions_required.append("COND-VA-COE: Verify active Certificate of Eligibility (COE) & Funding Fee exemption status")
        rules_evaluated.append({"rule_id": "VA-26-7-COE", "policy_check": "Certificate of Eligibility & Funding Fee", "verdict": "CONDITIONAL", "detail": "Verify active COE and funding fee exemption status."})
        deposit_rule_id = "VA-26-7-DEP"

    flagged_deposits = [
        deposit
        for deposit in app.recent_deposits
        if Decimal(str(deposit.amount)) > deposit_threshold
    ]
    if flagged_deposits:
        deposit_verdict: Verdict = "EXCEPTION_TRIGGERED"
        deposit_details: list[str] = []
        for deposit in flagged_deposits:
            detail = (
                f"COND-LOE-DEP: Source & paper-trail {_currency(deposit.amount)} deposit on "
                f"{deposit.date.isoformat()} ({deposit.description})"
            )
            conditions_required.append(detail)
            deposit_details.append(detail)
        deposit_detail = "; ".join(deposit_details)
    else:
        deposit_verdict = "PASS"
        deposit_detail = (
            f"No recent deposit exceeds the demo cap of {_currency(large_deposit_threshold)}."
        )
    rules_evaluated.append(
        {
            "rule_id": deposit_rule_id,
            "policy_check": "Large Deposit Audit",
            "verdict": deposit_verdict,
            "detail": deposit_detail,
        }
    )

    if hard_stops:
        disposition: Disposition = "SUSPENDED"
    elif conditions_required:
        disposition = "CONDITIONAL_APPROVAL"
    else:
        disposition = "APPROVED"

    return {
        "locked_disposition": disposition,
        "front_end_dti": front_end_dti,
        "back_end_dti": back_end_dti,
        "ltv": ltv,
        "large_deposit_threshold": large_deposit_threshold,
        "large_deposits_flagged": [
            deposit.model_dump(mode="json") for deposit in flagged_deposits
        ],
        "rules_evaluated": rules_evaluated,
        "conditions_required": conditions_required,
        "hard_stops": hard_stops,
        "policy_profile": f"ClearToClose Guard {app.loan_product} policy profile",
    }
