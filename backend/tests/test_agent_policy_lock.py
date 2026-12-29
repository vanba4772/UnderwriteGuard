from typing import Any

from agent import UnderwritingTriageResponse, _lock_policy_output


def test_model_cannot_override_policy_values() -> None:
    policy_result: dict[str, Any] = {
        "locked_disposition": "CONDITIONAL_APPROVAL",
        "front_end_dti": 31.18,
        "back_end_dti": 47.06,
        "ltv": 80.0,
        "large_deposit_threshold": 4_250.0,
        "rules_evaluated": [{"rule_id": "DEMO-RULE", "verdict": "PASS"}],
        "conditions_required": ["COND-LOE-DEP: explain flagged deposit"],
    }
    model_output = UnderwritingTriageResponse(
        locked_disposition="APPROVED",
        front_end_dti=0.0,
        back_end_dti=0.0,
        ltv=0.0,
        large_deposit_threshold=0.0,
        rules_evaluated=[],
        conditions_required=[],
        agent_trace=["model-provided trace"],
        underwriter_executive_summary="Human-review summary.",
        borrower_loe_email="Draft email.",
    )

    response = _lock_policy_output(policy_result, model_output, ["Policy tool invoked."])

    assert response.locked_disposition == "CONDITIONAL_APPROVAL"
    assert response.front_end_dti == 31.18
    assert response.back_end_dti == 47.06
    assert response.ltv == 80.0
    assert response.large_deposit_threshold == 4_250.0
    assert response.rules_evaluated == policy_result["rules_evaluated"]
    assert response.conditions_required == policy_result["conditions_required"]
    assert response.underwriter_executive_summary == "Human-review summary."
    assert response.borrower_loe_email == "Draft email."
