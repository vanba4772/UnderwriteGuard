import { useEffect, useMemo, useState } from 'react'

const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

function sampleText(docType, loanProduct, incomeType) {
  const base = `ClearToClose Guard synthetic document\n`
  const income = incomeType === 'W2_SALARIED'
    ? 'Monthly Gross Income: $8,500.00\nYTD Gross Earnings: $102,000.00\nPay Frequency: Semi-Monthly'
    : 'Net self-employment income: $7,200.00 per month\nYTD Profit and Loss Net Profit: $86,400.00'
  const docs = {
    BANK_STATEMENTS_2MO: '2-Month Bank Statement\nLiquid Reserves: 8 months\nRecent Deposit: $9,500.00 Zelle transfer memo: repayment + car split',
    CREDIT_REPORT: 'Tri-Merge Credit Report Summary\nFICO Score: 760\nPITI / Proposed Housing Payment: $2,650.00\nOther Monthly Debts: $1,350.00\nLoan Amount: $380,000.00\nProperty Value / Appraised Value: $475,000.00',
    PAYSTUBS_30D: `${base}Recent Paystub (30 Days)\n${income}`,
    W2_2YR: `${base}W-2 Forms (2 Years)\nAnnual wages: $102,000.00`,
    TAX_RETURNS_1040_2YR: `${base}1040 + Schedule C (2 Years)\nNet self-employment income: $86,400.00 annual`,
    YTD_PNL: `${base}YTD Profit & Loss Statement\nMonthly net cash flow: $7,200.00`,
    FHA_EARNEST_GIFT: `${base}FHA Earnest Money & Gift Letter Proof\nGift funds: $16,625.00\nMinimum required investment 3.5% documented`,
    VA_COE_DD214: `${base}VA Certificate of Eligibility\nCOE status: Active entitlement\nFunding fee status: Veteran eligible`,
  }
  return `${base}${loanProduct}\n${docs[docType] || 'Synthetic supporting document'}`
}

function dispositionClass(value = '') {
  return value.toLowerCase().replaceAll('_', '-')
}

function MetricCard({ label, value, detail }) {
  return <article className="metric-card"><span className="metric-label">{label}</span><strong className="metric-value">{value}</strong><span className="metric-detail">{detail}</span></article>
}

function App() {
  const [loanProduct, setLoanProduct] = useState('CONVENTIONAL')
  const [incomeType, setIncomeType] = useState('W2_SALARIED')
  const [checklist, setChecklist] = useState([])
  const [documents, setDocuments] = useState({})
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [activeStage, setActiveStage] = useState(0)
  const [copyMessage, setCopyMessage] = useState('')
  const [connection, setConnection] = useState({ state: 'checking' })

  useEffect(() => {
    fetch(`${API_BASE}/api/status`).then(r => r.json()).then(status => setConnection({ state: 'ready', status })).catch(e => setConnection({ state: 'error', message: e.message }))
  }, [])

  useEffect(() => {
    fetch(`${API_BASE}/api/checklist?loan_product=${loanProduct}&income_type=${incomeType}`)
      .then(r => r.json()).then(body => setChecklist(body.documents || [])).catch(() => setChecklist([]))
  }, [loanProduct, incomeType])

  const connectionLabel = useMemo(() => connection.state === 'ready'
    ? (connection.status.mode === 'aws_agentcore' ? 'Live · AWS AgentCore' : 'Local · AWS Bedrock')
    : connection.state === 'error' ? 'Backend unavailable' : 'Checking backend', [connection])

  function attachSample(docType) {
    setDocuments(prev => ({ ...prev, [docType]: { filename: `${docType.toLowerCase()}-sample.txt`, content: sampleText(docType, loanProduct, incomeType), doc_type: docType, preview: true } }))
  }

  function loadCompleteDemo() {
    const next = {}
    checklist.forEach(item => {
      next[item.doc_type] = { filename: `${item.doc_type.toLowerCase()}-sample.txt`, content: sampleText(item.doc_type, loanProduct, incomeType), doc_type: item.doc_type, preview: false }
    })
    setDocuments(next)
  }

  async function uploadDocument(docType, event) {
    const file = event.target.files?.[0]
    if (!file) return
    setError('')
    const form = new FormData()
    form.append('file', file)
    try {
      const response = await fetch(`${API_BASE}/api/extract-text`, { method: 'POST', body: form })
      const body = await response.json()
      if (!response.ok) throw new Error(body.detail || 'Document text extraction failed')
      setDocuments(prev => ({ ...prev, [docType]: { ...body, doc_type: docType, preview: false } }))
    } catch (e) {
      setError(e.message)
    }
  }

  async function runPipeline(event) {
    event.preventDefault()
    setError('')
    setCopyMessage('')
    setLoading(true)
    setResult(null)
    setActiveStage(1)
    try {
      const response = await fetch(`${API_BASE}/api/run-full-pipeline`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ loan_product: loanProduct, income_type: incomeType, documents: Object.values(documents) }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.detail || `Pipeline request failed (${response.status})`)
      setResult(body)
      setActiveStage(3)
    } catch (e) {
      setError(e.message)
    } finally {
      setLoading(false)
    }
  }

  async function copyLoe() {
    try {
      await navigator.clipboard.writeText(result.stage3.borrower_loe_email)
      setCopyMessage('LOE copied to clipboard.')
    } catch {
      setCopyMessage('Clipboard access failed. Select and copy the LOE text manually.')
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand-lockup"><div className="brand-mark">CT</div><div><p className="eyebrow">Mortgage file review workspace</p><h1>ClearToClose <span>Guard</span></h1></div></div>
        <div className={`connection-pill connection-${connection.state}`}><span className="connection-dot" />{connectionLabel}</div>
      </header>
      <main>
        <section className="hero-row">
          <div><p className="eyebrow">Deterministic first. Agentic second.</p><h2>Underwriting triage, with the rules in control.</h2><p className="hero-subtitle">Stage 1: Document Agent → Stage 2: Deterministic Policy-as-Code → Stage 3: AWS Bedrock Exception Triage</p></div>
          <div className="pipeline-stepper" aria-label="3-stage pipeline">
            {[['01', 'Document extraction'], ['02', 'Policy verdict'], ['03', 'Bedrock triage']].map(([num, label], index) => (
              <span className={activeStage > index ? 'step-active' : ''} key={num}><b>{num}</b>{label}</span>
            ))}
          </div>
        </section>
        <section className="dashboard-grid">
          <form className="left-column" onSubmit={runPipeline}>
            <section className="panel selection-panel">
              <div className="panel-heading"><div><p className="eyebrow">File profile</p><h3>Loan and income type</h3></div></div>
              <label>Loan Product<select value={loanProduct} onChange={e => { setLoanProduct(e.target.value); setDocuments({}); setResult(null) }}><option value="CONVENTIONAL">Conventional (FNMA)</option><option value="FHA">FHA (HUD 4000.1)</option><option value="VA">VA (Veterans Affairs)</option></select></label>
              <label>Borrower Income Type<select value={incomeType} onChange={e => { setIncomeType(e.target.value); setDocuments({}); setResult(null) }}><option value="W2_SALARIED">W-2 Salaried</option><option value="SELF_EMPLOYED">Self-Employed (1040 / Schedule C)</option></select></label>
              <button className="demo-button" type="button" onClick={loadCompleteDemo}>Load Complete Demo Docs</button>
            </section>
            <section className="panel checklist-panel">
              <div className="panel-heading"><div><p className="eyebrow">Dynamic checklist</p><h3>Required documents</h3></div><span className="audit-count">{Object.keys(documents).length}/{checklist.length} attached</span></div>
              <div className="document-list">
                {checklist.map(item => {
                  const attached = documents[item.doc_type]
                  return <article className="document-card" key={item.doc_type}>
                    <div className="document-heading"><div><strong>{item.title}</strong><small>{item.purpose}</small></div><span className={attached ? 'badge-attached' : 'badge-missing'}>{attached ? 'ATTACHED' : 'MISSING'}</span></div>
                    <div className="document-actions"><label className="upload-button">Upload .pdf/.txt/.csv<input type="file" accept=".pdf,.txt,.csv" onChange={e => uploadDocument(item.doc_type, e)} /></label><button type="button" onClick={() => attachSample(item.doc_type)}>Attach Sample Doc</button></div>
                    {attached && <details open={attached.preview}><summary>Preview / edit parsed text</summary><textarea value={attached.content} onChange={e => setDocuments(prev => ({ ...prev, [item.doc_type]: { ...prev[item.doc_type], content: e.target.value } }))} /></details>}
                  </article>
                })}
              </div>
              {error && <p className="error-message" role="alert">{error}</p>}
              <button className="primary-button" disabled={loading} type="submit">{loading ? <><span className="spinner" />Running 3-stage pipeline…</> : 'Run 3-Stage Underwriting Pipeline'}{!loading && <span>→</span>}</button>
            </section>
          </form>

          <div className="right-column">
            {!result ? <section className="panel empty-state"><div className="empty-icon">↗</div><p className="eyebrow">3-stage results workspace</p><h3>Attach documents and run the audit</h3><p>Stage 1 parses evidence, Stage 2 locks agency rules, and Stage 3 drafts human-review notes.</p></section> : <>
              <section className="panel stage-card"><div className="panel-heading"><div><p className="eyebrow">Stage 1 · Document Agent</p><h3>Extraction & lineage</h3></div><span className="audit-count">{result.stage1.extraction_citations.length} citations</span></div>
                {result.stage1.missing_documents.length > 0 && <div className="conditions-box"><strong>Missing documents</strong><ul>{result.stage1.missing_documents.map(item => <li key={item}>{item}</li>)}</ul></div>}
                <div className="table-scroll"><table><thead><tr><th>Field</th><th>Extracted Value</th><th>Source Document</th><th>Evidence Snippet</th></tr></thead><tbody>{result.stage1.extraction_citations.map((c, i) => <tr key={`${c.field_name}-${i}`}><td>{c.field_name}</td><td>{String(c.extracted_value)}</td><td>{c.source_document}</td><td>{c.evidence_snippet}</td></tr>)}</tbody></table></div>
              </section>

              <section className={`disposition-banner disposition-${dispositionClass(result.stage2.locked_disposition)}`}><div><p className="eyebrow">Stage 2 · Locked disposition</p><h3>{result.stage2.locked_disposition.replaceAll('_', ' ')}</h3></div><span className="lock-icon">LOCKED</span></section>
              <section className="metrics-grid"><MetricCard label="Front-End DTI" value={`${result.stage2.front_end_dti.toFixed(2)}%`} detail="Housing / monthly income" /><MetricCard label="Back-End DTI" value={`${result.stage2.back_end_dti.toFixed(2)}%`} detail="Housing + debts / income" /><MetricCard label="LTV Ratio" value={`${result.stage2.ltv.toFixed(2)}%`} detail="Loan / property value" /><MetricCard label="Large Deposit Cap" value={money.format(result.stage2.large_deposit_threshold)} detail="50% of monthly income" /></section>
              <section className="panel stage-card"><div className="panel-heading"><div><p className="eyebrow">Stage 2 · Deterministic output</p><h3>Agency Rule Audit</h3></div></div><div className="table-scroll"><table><thead><tr><th>Rule ID</th><th>Policy check</th><th>Verdict</th><th>Detail</th></tr></thead><tbody>{result.stage2.rules_evaluated.map(rule => <tr key={rule.rule_id}><td className="rule-id">{rule.rule_id}</td><td>{rule.policy_check}</td><td><span className={`verdict verdict-${dispositionClass(rule.verdict)}`}>{rule.verdict.replaceAll('_', ' ')}</span></td><td>{rule.detail}</td></tr>)}</tbody></table></div></section>

              <section className="panel synthesis-panel"><div className="panel-heading"><div><p className="eyebrow">Stage 3 · AWS Bedrock</p><h3>Exception Triage & Borrower LOE</h3></div><span className="ai-tag">AGENT DRAFT</span></div><h4>Underwriter executive summary</h4><p className="summary-copy">{result.stage3.underwriter_executive_summary}</p><h4 className="trace-title">Agent trace</h4><ol className="trace-list">{result.stage3.agent_trace.map((step, i) => <li key={i}><span>{i + 1}</span>{step}</li>)}</ol><div className="loe-heading"><div><h4>Borrower Letter of Explanation</h4><p>Draft only · Human review required</p></div><button className="copy-button" type="button" onClick={copyLoe}>Copy LOE</button></div>{copyMessage && <p className="copy-message">{copyMessage}</p>}<pre className="loe-box">{result.stage3.borrower_loe_email}</pre></section>
            </>}
          </div>
        </section>
      </main>
    </div>
  )
}

export default App
