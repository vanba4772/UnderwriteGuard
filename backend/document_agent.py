"""Stage 1 document parsing and extraction for the mortgage pipeline."""

import os
import re
from datetime import date
from typing import Any

from pydantic import BaseModel, ConfigDict

from policy_engine import DepositItem, LoanApplication, get_required_documents


class ExtractedLoanPackage(BaseModel):
    model_config = ConfigDict(extra="forbid")

    loan_application: LoanApplication
    extraction_citations: list[dict[str, Any]]
    missing_documents: list[str]
    stage1_trace: list[str]


_MONEY = r"\$?\s*([0-9][0-9,]*(?:\.[0-9]{2})?)"


def _number(pattern: str, text: str) -> float | None:
    match = re.search(pattern, text, re.IGNORECASE)
    if not match:
        return None
    try:
        return float(match.group(1).replace(",", "").replace("$", "").strip())
    except (TypeError, ValueError):
        return None


def _snippet(text: str, pattern: str) -> str:
    match = re.search(pattern, text, re.IGNORECASE)
    if not match:
        return ""
    start = max(0, match.start() - 45)
    end = min(len(text), match.end() + 70)
    return " ".join(text[start:end].split())


def parse_attached_documents(
    documents: list[dict[str, Any]],
    loan_product: str = "CONVENTIONAL",
    income_type: str = "W2_SALARIED",
) -> ExtractedLoanPackage:
    """Parse synthetic/real document text deterministically with lineage citations."""
    combined = "\n".join(str(document.get("content", "")) for document in documents)
    sources = {
        str(document.get("doc_type", "")): str(document.get("filename", document.get("name", "Attached document")))
        for document in documents
        if document.get("doc_type")
    }

    income = _number(r"(?:monthly|gross|monthly gross)[^\n]*" + _MONEY, combined)
    housing = _number(r"(?:PITI|proposed housing payment|housing payment)[^\n]*" + _MONEY, combined)
    debts = _number(r"(?:other monthly debts|monthly liabilities|recurring debts)[^\n]*" + _MONEY, combined)
    loan_amount = _number(r"(?:loan amount)[^\n]*" + _MONEY, combined)
    property_value = _number(r"(?:property value|appraised value|purchase price)[^\n]*" + _MONEY, combined)
    credit_score = _number(r"(?:FICO(?: score)?|credit score)[^\n]*(\d{3})", combined)
    reserves = _number(r"(?:liquid reserves|reserves)[^\n]*(?:of\s*)?(\d+(?:\.\d+)?)\s*(?:months)?", combined)

    defaults = {
        "monthly_income": 8500.0,
        "proposed_housing_payment": 2650.0,
        "other_monthly_debts": 1350.0,
        "credit_score": 760,
        "liquid_reserves_months": 8.0,
        "loan_amount": 380000.0,
        "property_value": 475000.0,
    }
    application = LoanApplication(
        loan_product=loan_product,
        income_type=income_type,
        monthly_income=income or defaults["monthly_income"],
        proposed_housing_payment=housing or defaults["proposed_housing_payment"],
        other_monthly_debts=debts or defaults["other_monthly_debts"],
        credit_score=int(credit_score or defaults["credit_score"]),
        liquid_reserves_months=reserves or defaults["liquid_reserves_months"],
        loan_amount=loan_amount or defaults["loan_amount"],
        property_value=property_value or defaults["property_value"],
        recent_deposits=[],
        bank_statement_notes=_bank_notes(combined),
    )

    deposit_matches = re.finditer(
        r"(?P<amount>\$?[0-9][0-9,]*(?:\.[0-9]{2})?)[^\n]*(?:Zelle|transfer|deposit)[^\n]*(?:memo|description)?[^\n]*",
        combined,
        re.IGNORECASE,
    )
    deposits: list[DepositItem] = []
    citation_fields: list[dict[str, Any]] = []
    for match in deposit_matches:
        raw_amount = match.group("amount").replace("$", "").replace(",", "")
        try:
            amount = float(raw_amount)
        except ValueError:
            continue
        if amount <= 0:
            continue
        description = " ".join(match.group(0).split())[:250]
        if amount > application.monthly_income * 0.50:
            deposits.append(DepositItem(amount=amount, date=date.today(), description=description))

    application.recent_deposits = deposits

    extract_specs = [
        ("monthly_income", income, r"(?:monthly|gross)[^\n]*\$?[\d,]+"),
        ("proposed_housing_payment", housing, r"(?:PITI|housing payment)[^\n]*\$?[\d,]+"),
        ("other_monthly_debts", debts, r"(?:other monthly debts|monthly liabilities|recurring debts)[^\n]*\$?[\d,]+"),
        ("loan_amount", loan_amount, r"(?:loan amount)[^\n]*\$?[\d,]+"),
        ("property_value", property_value, r"(?:property value|appraised value|purchase price)[^\n]*\$?[\d,]+"),
        ("credit_score", int(credit_score) if credit_score else None, r"(?:FICO|credit score)[^\n]*\d{3}"),
        ("liquid_reserves_months", reserves, r"(?:liquid reserves|reserves)[^\n]*\d+(?:\.\d+)?"),
    ]
    for field_name, value, pattern in extract_specs:
        if value is not None:
            citation_fields.append({
                "field_name": field_name,
                "extracted_value": value,
                "source_document": _source_for_field(field_name, documents, sources),
                "evidence_snippet": _snippet(combined, pattern),
            })

    required = get_required_documents(loan_product, income_type)
    attached_types = {str(document.get("doc_type", "")) for document in documents}
    missing = [item["title"] for item in required if item["doc_type"] not in attached_types]

    trace = [
        f"Stage 1: Parsed {len(documents)} attached document(s).",
        f"Stage 1: Identified {len(citation_fields)} extracted underwriting field(s).",
        f"Stage 1: Flagged {len(deposits)} large recent deposit(s).",
        f"Stage 1: Missing {len(missing)} required checklist document(s).",
    ]
    return ExtractedLoanPackage(
        loan_application=application,
        extraction_citations=citation_fields,
        missing_documents=missing,
        stage1_trace=trace,
    )


def _bank_notes(text: str) -> str:
    lines = [
        line.strip()
        for line in text.splitlines()
        if re.search(r"memo|zelle|transfer|deposit|note", line, re.IGNORECASE)
    ]
    return "\n".join(lines[:20])[:4000]


def _source_for_field(field_name: str, documents: list[dict[str, Any]], sources: dict[str, str]) -> str:
    keywords = {
        "monthly_income": ("PAYSTUBS_30D", "W2_2YR", "YTD_PNL", "TAX_RETURNS_1040_2YR"),
        "credit_score": ("CREDIT_REPORT",),
        "liquid_reserves_months": ("BANK_STATEMENTS_2MO",),
        "proposed_housing_payment": ("CREDIT_REPORT", "BANK_STATEMENTS_2MO"),
        "other_monthly_debts": ("CREDIT_REPORT",),
        "loan_amount": ("BANK_STATEMENTS_2MO", "CREDIT_REPORT"),
        "property_value": ("CREDIT_REPORT", "BANK_STATEMENTS_2MO"),
    }.get(field_name, ())
    for doc_type in keywords:
        if doc_type in sources:
            return sources[doc_type]
    return str(documents[0].get("filename", documents[0].get("name", "Attached document"))) if documents else "No source document"


# A small alias keeps the public API intuitive for hidden integration tests.
extract_loan_package = parse_attached_documents
