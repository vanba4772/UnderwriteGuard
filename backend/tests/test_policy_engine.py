from datetime import date

import pytest
from pydantic import ValidationError

from policy_engine import DepositItem, LoanApplication, evaluate_underwriting_policy


@pytest.fixture
def borderline_application() -> LoanApplication:
    return LoanApplication(
        monthly_income=8_500,
        proposed_housing_payment=2_650,
        other_monthly_debts=1_350,
        credit_score=760,
        liquid_reserves_months=8,
        loan_amount=380_000,
        property_value=475_000,
        recent_deposits=[
            DepositItem(
                amount=9_500,
                date=date(2026, 12, 10),
                description="Zelle transfer",
            )
        ],
        bank_statement_notes="Zelle memo reads 'repayment + car split'.",
    )


def test_borderline_preset_is_conditional_and_flags_deposit(
    borderline_application: LoanApplication,
) -> None:
    result = evaluate_underwriting_policy(borderline_application)

    assert result["locked_disposition"] == "CONDITIONAL_APPROVAL"
    assert result["front_end_dti"] == 31.18
    assert result["back_end_dti"] == 47.06
    assert result["ltv"] == 80.0
    assert result["large_deposit_threshold"] == 4_250.0
    assert len(result["large_deposits_flagged"]) == 1
    assert result["conditions_required"] == [
        "COND-LOE-DEP: Source & paper-trail $9,500.00 deposit on 2026-12-10 (Zelle transfer)"
    ]
    assert result["rules_evaluated"][1]["verdict"] == "PASS_WITH_COMP_FACTORS"


def test_high_dti_without_compensating_factors_is_suspended() -> None:
    application = LoanApplication(
        monthly_income=6_200,
        proposed_housing_payment=2_300,
        other_monthly_debts=750,
        credit_score=695,
        liquid_reserves_months=2,
        loan_amount=360_000,
        property_value=400_000,
    )

    result = evaluate_underwriting_policy(application)

    assert result["locked_disposition"] == "SUSPENDED"
    assert result["back_end_dti"] == 49.19
    assert result["ltv"] == 90.0
    assert result["rules_evaluated"][1]["verdict"] == "FAIL"
    assert result["rules_evaluated"][2]["verdict"] == "CONDITIONAL"
    assert result["hard_stops"]


def test_clean_conventional_preset_is_approved() -> None:
    application = LoanApplication(
        monthly_income=12_000,
        proposed_housing_payment=3_100,
        other_monthly_debts=600,
        credit_score=792,
        liquid_reserves_months=12,
        loan_amount=500_000,
        property_value=650_000,
    )

    result = evaluate_underwriting_policy(application)

    assert result["locked_disposition"] == "APPROVED"
    assert result["front_end_dti"] == 25.83
    assert result["back_end_dti"] == 30.83
    assert result["ltv"] == 76.92
    assert result["conditions_required"] == []


@pytest.mark.parametrize(
    ("score", "expected"),
    [(620, "PASS"), (619, "FAIL")],
)
def test_credit_score_threshold(score: int, expected: str) -> None:
    application = LoanApplication(
        monthly_income=5_000,
        proposed_housing_payment=1_000,
        other_monthly_debts=500,
        credit_score=score,
        liquid_reserves_months=0,
        loan_amount=100_000,
        property_value=200_000,
    )

    result = evaluate_underwriting_policy(application)

    assert result["rules_evaluated"][0]["verdict"] == expected


def test_deposit_equal_to_cap_is_not_flagged() -> None:
    application = LoanApplication(
        monthly_income=8_500,
        proposed_housing_payment=2_000,
        other_monthly_debts=0,
        credit_score=760,
        liquid_reserves_months=8,
        loan_amount=100_000,
        property_value=200_000,
        recent_deposits=[
            DepositItem(
                amount=4_250,
                date=date(2026, 12, 10),
                description="exactly at threshold",
            )
        ],
    )

    result = evaluate_underwriting_policy(application)

    assert result["rules_evaluated"][3]["verdict"] == "PASS"
    assert result["large_deposits_flagged"] == []


@pytest.mark.parametrize(
    ("housing", "debts", "score", "reserves", "expected"),
    [
        (0, 4_500, 620, 0, "PASS"),
        (0, 4_500.01, 740, 6, "PASS_WITH_COMP_FACTORS"),
        (0, 5_000.01, 800, 12, "FAIL"),
    ],
)
def test_dti_thresholds_use_unrounded_ratio(
    housing: float,
    debts: float,
    score: int,
    reserves: float,
    expected: str,
) -> None:
    application = LoanApplication(
        monthly_income=10_000,
        proposed_housing_payment=housing,
        other_monthly_debts=debts,
        credit_score=score,
        liquid_reserves_months=reserves,
        loan_amount=100_000,
        property_value=200_000,
    )

    result = evaluate_underwriting_policy(application)

    assert result["back_end_dti"] in {45.0, 50.0}
    assert result["rules_evaluated"][1]["verdict"] == expected


@pytest.mark.parametrize(
    ("loan_amount", "expected"),
    [
        (80_000, "PASS"),
        (80_000.1, "CONDITIONAL"),
        (97_000, "CONDITIONAL"),
        (97_000.1, "FAIL"),
    ],
)
def test_ltv_thresholds_use_unrounded_ratio(loan_amount: float, expected: str) -> None:
    application = LoanApplication(
        monthly_income=10_000,
        proposed_housing_payment=2_000,
        other_monthly_debts=0,
        credit_score=700,
        liquid_reserves_months=0,
        loan_amount=loan_amount,
        property_value=100_000,
    )

    result = evaluate_underwriting_policy(application)

    assert result["rules_evaluated"][2]["verdict"] == expected


def test_zero_monthly_income_is_rejected() -> None:
    with pytest.raises(ValidationError):
        LoanApplication(
            monthly_income=0,
            proposed_housing_payment=0,
            other_monthly_debts=0,
            credit_score=700,
            liquid_reserves_months=0,
            loan_amount=1,
            property_value=1,
        )


def test_fha_product_rules() -> None:
    application = LoanApplication(
        loan_product="FHA",
        income_type="W2_SALARIED",
        monthly_income=8_000,
        proposed_housing_payment=2_000,
        other_monthly_debts=2_200,
        credit_score=680,
        liquid_reserves_months=3,
        loan_amount=193_000,
        property_value=200_000,
    )
    result = evaluate_underwriting_policy(application)
    assert result["rules_evaluated"][0]["rule_id"] == "FHA-4000.1-FICO"
    assert result["rules_evaluated"][0]["verdict"] == "PASS"
    assert result["rules_evaluated"][1]["verdict"] == "PASS_WITH_COMP_FACTORS"
    assert result["rules_evaluated"][2]["verdict"] == "CONDITIONAL"
    assert "COND-UFMIP" in " ".join(result["conditions_required"])


def test_va_product_rules_and_coe() -> None:
    application = LoanApplication(
        loan_product="VA",
        income_type="W2_SALARIED",
        monthly_income=8_500,
        proposed_housing_payment=2_650,
        other_monthly_debts=1_350,
        credit_score=760,
        liquid_reserves_months=8,
        loan_amount=475_000,
        property_value=475_000,
    )
    result = evaluate_underwriting_policy(application)
    assert result["rules_evaluated"][0]["rule_id"] == "VA-26-7-FICO"
    assert result["rules_evaluated"][1]["rule_id"] == "VA-26-7-LTV"
    assert result["rules_evaluated"][1]["verdict"] == "PASS"
    assert any("COND-VA-COE" in condition for condition in result["conditions_required"])
