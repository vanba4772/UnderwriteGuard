"""Local FastAPI bridge for the React dashboard and AgentCore Runtime."""

import json
import io
import os
from typing import Any
from uuid import uuid4

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import FastAPI, HTTPException, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, ValidationError
from pypdf import PdfReader

from agent import UnderwritingTriageResponse, invoke
from document_agent import ExtractedLoanPackage, parse_attached_documents
from policy_engine import (
    LoanApplication,
    evaluate_underwriting_policy,
    get_required_documents,
)


def _read_boolean(name: str, default: str) -> bool:
    value = os.getenv(name, default).strip().lower()
    if value not in {"true", "false"}:
        raise RuntimeError(f"{name} must be 'true' or 'false', got {value!r}.")
    return value == "true"


USE_AWS_AGENTCORE = _read_boolean("USE_AWS_AGENTCORE", "false")
AWS_REGION = os.getenv("AWS_REGION", os.getenv("AWS_DEFAULT_REGION", "us-east-1"))
BEDROCK_MODEL_ID = os.getenv(
    "BEDROCK_MODEL_ID",
    "us.amazon.nova-pro-v1:0",
)

app = FastAPI(title="ClearToClose Guard API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/status")
def status() -> dict[str, Any]:
    return {
        "mode": "aws_agentcore" if USE_AWS_AGENTCORE else "local_bedrock",
        "model_id": BEDROCK_MODEL_ID,
        "runtime_configured": bool(os.getenv("AGENT_RUNTIME_ARN")),
    }


@app.get("/api/checklist")
def checklist(loan_product: str = "CONVENTIONAL", income_type: str = "W2_SALARIED") -> dict[str, Any]:
    try:
        documents = get_required_documents(loan_product, income_type)
    except ValueError as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    return {
        "loan_product": loan_product,
        "income_type": income_type,
        "documents": documents,
    }


@app.post("/api/extract-text")
async def extract_text(file: UploadFile = File(...)) -> dict[str, str]:
    filename = file.filename or "attached-document"
    suffix = os.path.splitext(filename.lower())[1]
    if suffix not in {".pdf", ".txt", ".csv"}:
        raise HTTPException(status_code=422, detail="Only .pdf, .txt, and .csv files are supported.")

    data = await file.read()
    if not data:
        raise HTTPException(status_code=422, detail="The uploaded file is empty.")

    if suffix == ".pdf":
        try:
            reader = PdfReader(io.BytesIO(data))
            content = "\n".join(page.extract_text() or "" for page in reader.pages)
        except Exception as error:
            raise HTTPException(status_code=422, detail=f"Could not read PDF: {error}") from error
    else:
        try:
            content = data.decode("utf-8")
        except UnicodeDecodeError as error:
            raise HTTPException(status_code=422, detail="The uploaded file must be UTF-8 text.") from error
    return {"filename": filename, "content": content}


def _invoke_agentcore(application: LoanApplication) -> UnderwritingTriageResponse:
    runtime_arn = os.getenv("AGENT_RUNTIME_ARN")
    if not runtime_arn:
        raise HTTPException(
            status_code=500,
            detail="AGENT_RUNTIME_ARN is required when USE_AWS_AGENTCORE=true.",
        )

    client = boto3.client("bedrock-agentcore", region_name=AWS_REGION)
    try:
        response = client.invoke_agent_runtime(
            agentRuntimeArn=runtime_arn,
            runtimeSessionId=str(uuid4()),
            contentType="application/json",
            accept="application/json",
            payload=json.dumps(
                {"application": application.model_dump(mode="json")}
            ).encode("utf-8"),
        )
    except (BotoCoreError, ClientError) as error:
        raise HTTPException(
            status_code=502,
            detail=f"AgentCore Runtime invocation failed: {error}",
        ) from error

    if response.get("statusCode", 200) >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"AgentCore Runtime returned status {response['statusCode']}.",
        )

    body = response.get("response")
    if body is None:
        raise HTTPException(status_code=502, detail="AgentCore Runtime returned no response body.")

    try:
        payload = json.loads(body.read())
        return UnderwritingTriageResponse.model_validate(payload)
    except (json.JSONDecodeError, ValidationError, UnicodeDecodeError) as error:
        raise HTTPException(
            status_code=502,
            detail="AgentCore Runtime returned an invalid triage response.",
        ) from error


@app.post("/api/triage", response_model=UnderwritingTriageResponse)
def triage(application: LoanApplication) -> UnderwritingTriageResponse:
    if USE_AWS_AGENTCORE:
        return _invoke_agentcore(application)
    return invoke(application)


class FullPipelineRequest(BaseModel):
    loan_product: str = "CONVENTIONAL"
    income_type: str = "W2_SALARIED"
    documents: list[dict[str, Any]] = []


@app.post("/api/run-full-pipeline")
def run_full_pipeline(request: FullPipelineRequest) -> dict[str, Any]:
    stage1: ExtractedLoanPackage
    try:
        stage1 = parse_attached_documents(
            request.documents,
            request.loan_product,
            request.income_type,
        )
    except (ValueError, ValidationError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    stage2 = evaluate_underwriting_policy(stage1.loan_application)
    if USE_AWS_AGENTCORE:
        stage3 = _invoke_agentcore(stage1.loan_application)
    else:
        stage3 = invoke(stage1.loan_application)
    return {
        "stage1": stage1.model_dump(mode="json"),
        "stage2": stage2,
        "stage3": stage3.model_dump(mode="json"),
    }
