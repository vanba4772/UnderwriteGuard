import io
import json

from fastapi.testclient import TestClient

import local_proxy
from agent import UnderwritingTriageResponse
from policy_engine import LoanApplication


def _application() -> LoanApplication:
    return LoanApplication(
        monthly_income=8_500,
        proposed_housing_payment=2_650,
        other_monthly_debts=1_350,
        credit_score=760,
        liquid_reserves_months=8,
        loan_amount=380_000,
        property_value=475_000,
        recent_deposits=[],
        bank_statement_notes="Synthetic demo record.",
    )


def _response() -> UnderwritingTriageResponse:
    return UnderwritingTriageResponse(
        locked_disposition="APPROVED",
        front_end_dti=31.18,
        back_end_dti=47.06,
        ltv=80.0,
        large_deposit_threshold=4_250.0,
        rules_evaluated=[],
        conditions_required=[],
        agent_trace=["Synthetic test trace."],
        underwriter_executive_summary="Synthetic test summary.",
        borrower_loe_email="No LOE generated.",
    )


def test_local_mode_calls_strands_invoke(monkeypatch) -> None:
    expected = _response()
    monkeypatch.setattr(local_proxy, "USE_AWS_AGENTCORE", False)
    monkeypatch.setattr(local_proxy, "invoke", lambda application: expected)

    response = TestClient(local_proxy.app).post(
        "/api/triage",
        json=_application().model_dump(mode="json"),
    )

    assert response.status_code == 200
    assert response.json()["locked_disposition"] == "APPROVED"


def test_validate_document_endpoint_returns_runtime_summary() -> None:
    response = TestClient(local_proxy.app).post(
        "/api/validate-document",
        json={
            "filename": "paystub_jordan.txt",
            "content": (
                "Recent Paystub (30 Days)\nBorrower Name: Jordan Taylor\n"
                "Monthly Gross Income: $8,500.00\nYTD Gross Earnings: $51,000.00"
            ),
            "expected_doc_type": "PAYSTUBS_30D",
            "loan_product": "CONVENTIONAL",
            "income_type": "W2_SALARIED",
        },
    )

    assert response.status_code == 200
    result = response.json()
    assert result["is_valid"] is True
    assert result["matches_expected"] is True
    assert result["key_fields"]["borrower_name"] == "Jordan Taylor"


def test_agentcore_mode_uses_sigv4_boto_client(monkeypatch) -> None:
    expected = _response()
    captured: dict[str, object] = {}

    class FakeClient:
        def invoke_agent_runtime(self, **kwargs):
            captured.update(kwargs)
            return {
                "statusCode": 200,
                "response": io.BytesIO(
                    json.dumps(expected.model_dump(mode="json")).encode("utf-8")
                ),
            }

    def fake_boto3_client(service_name: str, *, region_name: str):
        assert service_name == "bedrock-agentcore"
        assert region_name == local_proxy.AWS_REGION
        return FakeClient()

    monkeypatch.setenv("AGENT_RUNTIME_ARN", "arn:aws:bedrock-agentcore:us-east-1:123:runtime/demo")
    monkeypatch.setattr(local_proxy.boto3, "client", fake_boto3_client)

    response = local_proxy._invoke_agentcore(_application())

    assert response == expected
    assert captured["agentRuntimeArn"] == "arn:aws:bedrock-agentcore:us-east-1:123:runtime/demo"
    assert captured["contentType"] == "application/json"
    assert json.loads(captured["payload"])["application"]["credit_score"] == 760
