import { API_BASE } from '../constants'

async function parseResponse(response, fallbackMessage) {
  const body = await response.json()
  if (!response.ok) {
    throw new Error(body.detail || fallbackMessage)
  }
  return body
}

export async function fetchStatus() {
  const response = await fetch(`${API_BASE}/api/status`)
  return parseResponse(response, 'Could not connect to the underwriting API')
}

export async function fetchChecklist(loanProduct, incomeType) {
  const params = new URLSearchParams({
    loan_product: loanProduct,
    income_type: incomeType,
  })
  const response = await fetch(`${API_BASE}/api/checklist?${params}`)
  return parseResponse(response, 'Could not load document checklist')
}

export async function validateDocument(payload) {
  const response = await fetch(`${API_BASE}/api/validate-document`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  return parseResponse(response, 'Document validation failed')
}

export async function extractText(file) {
  const form = new FormData()
  form.append('file', file)
  const response = await fetch(`${API_BASE}/api/extract-text`, {
    method: 'POST',
    body: form,
  })
  return parseResponse(response, 'Document text extraction failed')
}

export async function runFullPipeline(loanProduct, incomeType, documents) {
  const response = await fetch(`${API_BASE}/api/run-full-pipeline`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      loan_product: loanProduct,
      income_type: incomeType,
      documents,
    }),
  })
  return parseResponse(response, `Pipeline request failed (${response.status})`)
}
