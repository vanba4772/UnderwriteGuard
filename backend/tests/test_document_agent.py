from pathlib import Path

import pytest

from document_agent import parse_attached_documents, validate_single_document
from policy_engine import evaluate_underwriting_policy, get_required_documents


def test_validate_single_document_extracts_paystub_fields() -> None:
    content = (
        "Recent Paystub (30 Days)\n"
        "Borrower Name: Jordan Taylor\n"
        "Monthly Gross Income: $8,500.00\n"
        "YTD Gross Earnings: $51,000.00\n"
    )

    result = validate_single_document(
        "paystub_jordan.txt",
        content,
        "PAYSTUBS_30D",
    )

    assert result["is_valid"] is True
    assert result["matches_expected"] is True
    assert result["detected_doc_type"] == "PAYSTUBS_30D"
    assert result["key_fields"] == {
        "borrower_name": "Jordan Taylor",
        "monthly_income": "$8,500.00",
        "ytd_earnings": "$51,000.00",
    }


@pytest.mark.parametrize("content", ["", "not enough text"])
def test_validate_single_document_rejects_empty_or_short_content(content: str) -> None:
    result = validate_single_document("document.txt", content, "CREDIT_REPORT")

    assert result["is_valid"] is False
    assert result["validation_summary"] == "Document appears empty or unreadable."


def test_validate_single_document_reports_document_type_mismatch() -> None:
    result = validate_single_document(
        "statement.txt",
        "Bank Statement\nBorrower Name: Jordan Taylor\nEnding Balance: $69,440.00",
        "CREDIT_REPORT",
    )

    assert result["is_valid"] is True
    assert result["matches_expected"] is False
    assert result["detected_doc_type"] == "BANK_STATEMENTS_2MO"
    assert result["warnings"]


def test_validate_single_document_accepts_ampersand_in_ytd_pnl_title() -> None:
    result = validate_single_document(
        "ytd_pnl-sample.txt",
        "YTD Profit & Loss Statement\n"
        "Borrower Name: Demo Borrower\n"
        "Business: Demo Consulting LLC\n"
        "Monthly Qualifying Income: $7,200.00\n"
        "YTD Net Profit: $86,400.00\n",
        "YTD_PNL",
        "CONVENTIONAL",
        "SELF_EMPLOYED",
    )

    assert result["is_valid"] is True
    assert result["detected_doc_type"] == "YTD_PNL"
    assert result["matches_expected"] is True


@pytest.mark.parametrize(
    ("folder", "product", "income_type", "monthly_income", "credit_score", "back_end_dti"),
    [
        ("conventional_w2_conditional", "CONVENTIONAL", "W2_SALARIED", 8_500, 760, 47.06),
        ("fha_self_employed_approved", "FHA", "SELF_EMPLOYED", 12_000, 792, 30.83),
        ("va_w2_approved", "VA", "W2_SALARIED", 8_500, 760, 38.0),
        ("conventional_w2_suspended", "CONVENTIONAL", "W2_SALARIED", 6_200, 695, 49.19),
    ],
)
def test_borrower_scenario_documents_validate_and_parse(
    folder: str,
    product: str,
    income_type: str,
    monthly_income: float,
    credit_score: int,
    back_end_dti: float,
) -> None:
    scenario_dir = Path(__file__).parents[2] / "test_data" / folder
    expected = get_required_documents(product, income_type)
    parsed_documents = []

    for requirement in expected:
        matching_file = next(
            path
            for path in scenario_dir.glob("*.txt")
            if validate_single_document(
                path.name,
                path.read_text(encoding="utf-8"),
                requirement["doc_type"],
            )["matches_expected"]
        )
        content = matching_file.read_text(encoding="utf-8")
        validation = validate_single_document(
            matching_file.name,
            content,
            requirement["doc_type"],
            product,
            income_type,
        )
        assert validation["is_valid"] is True
        assert validation["matches_expected"] is True
        parsed_documents.append(
            {
                "filename": matching_file.name,
                "content": content,
                "doc_type": requirement["doc_type"],
            }
        )

    package = parse_attached_documents(parsed_documents, product, income_type)
    assert package.missing_documents == []
    assert package.loan_application.loan_product == product
    assert package.loan_application.income_type == income_type
    assert package.loan_application.monthly_income == monthly_income
    assert package.loan_application.credit_score == credit_score
    policy_result = evaluate_underwriting_policy(package.loan_application)
    assert policy_result["back_end_dti"] == back_end_dti
    if folder == "conventional_w2_conditional":
        assert len(policy_result["large_deposits_flagged"]) == 1
        assert policy_result["large_deposits_flagged"][0]["amount"] == 9_500
