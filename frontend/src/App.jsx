import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MetricCard, ValidationCard } from './components/AuditCards'
import { INCOME_TYPES, LOAN_PRODUCTS } from './constants'
import {
  extractText,
  fetchChecklist,
  fetchStatus,
  runFullPipeline,
  validateDocument,
} from './lib/api'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

function sampleText(docType, loanProduct, incomeType) {
  const identity = 'Borrower Name: Demo Borrower\n'
  const property = 'Purchase Price: $475,000.00\nLoan Amount: $380,000.00\n'
  const income = incomeType === 'W2_SALARIED'
    ? 'Monthly Qualifying Income: $8,500.00\nYTD Gross Earnings: $51,000.00\n'
    : 'Monthly Qualifying Income: $7,200.00\nYTD Net Profit: $86,400.00\n'
  const docs = {
    BANK_STATEMENTS_2MO: `2-Month Bank Statement\n${identity}Statement Period: 10/01/2026 - 11/30/2026\n${property}Ending Balance: $68,000.00\nLiquid Reserves: 8 months\n11/14/2026 Zelle deposit $9,500.00 memo: repayment + car split\n`,
    CREDIT_REPORT: `Tri-Merge Credit Report Summary\n${identity}FICO Score: 760\nPITI / Proposed Housing Payment: $2,650.00\nOther Monthly Debts: $1,350.00\n${property}Liquid Reserves: 8 months\n`,
    PAYSTUBS_30D: `Recent Paystub (30 Days)\n${identity}Employer: Demo Employer\n${income}Pay Frequency: Semi-Monthly\n`,
    W2_2YR: `W-2 Forms (2 Years)\n${identity}Employer: Demo Employer\nTax Year 2025 Wages: $102,000.00\nTax Year 2026 Wages: $102,000.00\n${income}`,
    TAX_RETURNS_1040_2YR: `1040 + Schedule C (2 Years)\n${identity}Business: Demo Consulting LLC\nTax Year 2025 Schedule C Net Profit: $86,400.00\nTax Year 2026 Schedule C Net Profit: $86,400.00\n${income}`,
    YTD_PNL: `YTD Profit & Loss Statement\n${identity}Business: Demo Consulting LLC\nMonthly Qualifying Income: $7,200.00\nYTD Net Profit: $86,400.00\n`,
    FHA_EARNEST_GIFT: `FHA Earnest Money & Gift Letter Proof\n${identity}Donor Name: Demo Donor\nGift Funds: $16,625.00\nMinimum required investment: 3.5%\n`,
    VA_COE_DD214: `VA Certificate of Eligibility and DD-214\n${identity}Entitlement Status: Active\nFunding Fee Exempt: Yes\n`,
  }
  return `ClearToClose Guard synthetic document\n${loanProduct}\n${docs[docType] || 'Synthetic supporting document'}`
}

function dispositionClass(value = '') {
  return value.toLowerCase().replaceAll('_', '-')
}

function App() {
  const [loanProduct, setLoanProduct] = useState('')
  const [incomeType, setIncomeType] = useState('')
  const [checklist, setChecklist] = useState([])
  const [documents, setDocuments] = useState({})
  const documentsRef = useRef(documents)
  const [validationEvents, setValidationEvents] = useState([])
  const [result, setResult] = useState(null)
  const [loading, setLoading] = useState(false)
  const [validatingDocType, setValidatingDocType] = useState('')
  const [error, setError] = useState('')
  const [activeStage, setActiveStage] = useState(0)
  const [copyMessage, setCopyMessage] = useState('')
  const [connection, setConnection] = useState({ state: 'checking' })
  const pipelineStarted = useRef(false)

  const chatMessagesRef = useRef(null)
  const [chatOpen, setChatOpen] = useState(true)
  const [chatDraft, setChatDraft] = useState('')
  const [chatGuiding, setChatGuiding] = useState(false)
  const [chatOptions, setChatOptions] = useState(null)
  const [chatMessages, setChatMessages] = useState([
    {
      id: 'welcome',
      role: 'assistant',
      content: "Hi! I'm the ClearToClose Underwriting Co-Pilot. I can guide you through a new loan intake, one step at a time. How can I help?",
    },
  ])

  useEffect(() => {
    fetchStatus()
      .then(status => setConnection({ state: 'ready', status }))
      .catch(error => setConnection({ state: 'error', message: error.message }))
  }, [])

  useEffect(() => {
    if (!loanProduct || !incomeType) return
    let active = true
    fetchChecklist(loanProduct, incomeType)
      .then(body => {
        if (active) setChecklist(body.documents || [])
      })
      .catch(error => {
        if (active) setError(error.message)
      })
    return () => { active = false }
  }, [loanProduct, incomeType])

  const connectionLabel = useMemo(() => connection.state === 'ready'
    ? 'System ready'
    : connection.state === 'error' ? 'Connection issue' : 'Connecting', [connection.state])
  const verifiedCount = checklist.filter(item => {
    const validation = documents[item.doc_type]?.validation
    return validation?.is_valid && validation?.matches_expected
  }).length
  const nextMissingIndex = checklist.findIndex(item => {
    const validation = documents[item.doc_type]?.validation
    return !(validation?.is_valid && validation?.matches_expected)
  })
  const phase = result ? 'UNDERWRITTEN'
    : checklist.length > 0 && verifiedCount === checklist.length ? 'READY_TO_UNDERWRITE'
      : incomeType ? 'COLLECTING_DOCS'
        : loanProduct ? 'INTAKE_INCOME' : 'INTAKE_PRODUCT'
  const phaseLabel = {
    INTAKE_PRODUCT: 'New application',
    INTAKE_INCOME: 'Income details',
    COLLECTING_DOCS: 'Documents needed',
    READY_TO_UNDERWRITE: 'Ready for review',
    UNDERWRITTEN: 'Review complete',
  }[phase]
  const nextDocument = nextMissingIndex >= 0 ? checklist[nextMissingIndex] : null
  const chatPrompt = chatGuiding && phase === 'COLLECTING_DOCS' && nextDocument
    ? `Step ${nextMissingIndex + 1} of ${checklist.length}: Please attach ${nextDocument.title} (.pdf, .txt, .csv). Upload it here or use the Document Vault.`
    : chatGuiding && (phase === 'READY_TO_UNDERWRITE' || (phase === 'UNDERWRITTEN' && loading))
      ? `All required documents are verified (${verifiedCount}/${checklist.length}). Preparing your underwriting review...`
      : ''

  useEffect(() => {
    const messages = chatMessagesRef.current
    if (messages) messages.scrollTo({ top: messages.scrollHeight, behavior: 'smooth' })
  }, [chatMessages, validationEvents, chatPrompt, loading])

  function resetIntake() {
    setLoanProduct('')
    setIncomeType('')
    setChecklist([])
    setDocuments({})
    documentsRef.current = {}
    setValidationEvents([])
    setResult(null)
    setLoading(false)
    setValidatingDocType('')
    setError('')
    setActiveStage(0)
    setCopyMessage('')
    pipelineStarted.current = false
    setChatMessages([{
      id: `welcome-${Date.now()}`,
      role: 'assistant',
      content: "Hi! I'm the ClearToClose Underwriting Co-Pilot. I can guide you through a new loan intake, one step at a time. How can I help?",
    }])
    setChatOptions(null)
    setChatDraft('')
    setChatGuiding(false)
    setChatOpen(true)
  }

  function addChatMessage(role, content) {
    setChatMessages(previous => [...previous, {
      id: `${Date.now()}-${Math.random()}`,
      role,
      content,
    }])
  }

  function selectProduct(value, fromChat = false) {
    if (value === loanProduct) return
    setLoanProduct(value)
    setIncomeType('')
    setChecklist([])
    setDocuments({})
    documentsRef.current = {}
    setValidationEvents([])
    setResult(null)
    setError('')
    setActiveStage(0)
    pipelineStarted.current = false
    if (fromChat) {
      setChatGuiding(true)
      addChatMessage('user', LOAN_PRODUCTS.find(([product]) => product === value)?.[1] || value)
      addChatMessage('assistant', "How is the borrower's qualifying income documented?")
      setChatOptions('income')
    } else {
      setChatMessages([{
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        content: "Hi! I'm the ClearToClose Underwriting Co-Pilot. I can guide you through a new loan intake, one step at a time. How can I help?",
      }])
      setChatGuiding(false)
      setChatOptions(null)
      setChatDraft('')
    }
  }

  function selectIncome(value, fromChat = false) {
    if (value === incomeType) return
    setIncomeType(value)
    setChecklist([])
    setDocuments({})
    documentsRef.current = {}
    setValidationEvents([])
    setResult(null)
    setError('')
    setActiveStage(0)
    pipelineStarted.current = false
    if (fromChat) {
      setChatGuiding(true)
      addChatMessage('user', INCOME_TYPES.find(([type]) => type === value)?.[1] || value)
      addChatMessage('assistant', 'I’ll load the required document checklist and guide you through each item.')
    } else {
      setChatMessages([{
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        content: "Hi! I'm the ClearToClose Underwriting Co-Pilot. I can guide you through a new loan intake, one step at a time. How can I help?",
      }])
      setChatGuiding(false)
      setChatDraft('')
    }
    setChatOptions(null)
  }

  function handleChatSubmit(event) {
    event.preventDefault()
    const message = chatDraft.trim()
    if (!message) return
    setChatGuiding(true)
    addChatMessage('user', message)
    setChatDraft('')

    if (phase === 'INTAKE_PRODUCT') {
      addChatMessage('assistant', "Absolutely, I can help you start a loan intake. Which loan product should we use?")
      setChatOptions('product')
    } else if (phase === 'INTAKE_INCOME') {
      addChatMessage('assistant', "Thanks. Choose how the borrower's qualifying income is documented.")
      setChatOptions('income')
    } else if (phase === 'COLLECTING_DOCS' && nextDocument) {
      addChatMessage('assistant', `The next item is ${nextDocument.title}. Attach it here and I’ll validate it before we continue.`)
    } else if (result) {
      addChatMessage('assistant', result.stage3.underwriter_executive_summary)
    } else if (loading) {
      addChatMessage('assistant', 'The required documents are verified and the three-stage underwriting review is running now.')
    } else {
      addChatMessage('assistant', 'I’m ready to continue as soon as the current intake step is complete.')
    }
  }

  function editDocumentContent(docType, content) {
    const updated = {
      ...documentsRef.current,
      [docType]: { ...documentsRef.current[docType], content, validation: null },
    }
    documentsRef.current = updated
    setDocuments(updated)
  }

  const runPipeline = useCallback(async (pipelineDocuments, source = 'chat') => {
    if (pipelineStarted.current || !loanProduct || !incomeType) return
    pipelineStarted.current = true
    setError('')
    setCopyMessage('')
    setLoading(true)
    setResult(null)
    setActiveStage(1)
    try {
      const body = await runFullPipeline(
        loanProduct,
        incomeType,
        pipelineDocuments,
      )
      setResult(body)
      setActiveStage(3)
      if (source === 'chat') {
        setChatMessages(previous => [...previous, {
          id: `${Date.now()}-${Math.random()}`,
          role: 'assistant',
          content: 'The underwriting review is complete. You can ask me about the findings, supporting evidence, or follow-up items.',
        }])
      }
    } catch (e) {
      pipelineStarted.current = false
      setError(e.message)
      if (source === 'chat') {
        setChatMessages(previous => [...previous, {
          id: `${Date.now()}-${Math.random()}`,
          role: 'assistant',
          content: `The underwriting review could not finish: ${e.message}. You can retry when ready.`,
        }])
      }
    } finally {
      setLoading(false)
    }
  }, [incomeType, loanProduct])

  const processDocument = useCallback(async ({ docType, filename, content, source = 'chat' }) => {
    const eventId = source === 'chat' ? `${Date.now()}-${Math.random()}` : null
    setError('')
    setValidatingDocType(docType || 'packet')
    if (source === 'chat') {
      setChatGuiding(true)
      setChatMessages(previous => [...previous, {
        id: `${Date.now()}-${Math.random()}`,
        role: 'user',
        content: `Attached ${filename}`,
      }])
      setValidationEvents(previous => [...previous, { id: eventId, filename, state: 'validating' }])
    } else {
      setChatMessages([{
        id: `welcome-${Date.now()}`,
        role: 'assistant',
        content: "Hi! I'm the ClearToClose Underwriting Co-Pilot. I can guide you through a new loan intake, one step at a time. How can I help?",
      }])
      setChatGuiding(false)
      setChatOptions(null)
      setChatDraft('')
      setValidationEvents([])
    }
    try {
      const validation = await validateDocument({
        filename,
        content,
        expected_doc_type: docType || null,
        loan_product: loanProduct,
        income_type: incomeType,
      })

      const resolvedDocType = docType || validation.detected_doc_type
      const isRequired = checklist.some(item => item.doc_type === resolvedDocType)
      if (!docType && resolvedDocType && !isRequired) {
        validation.matches_expected = false
        validation.warnings = [...(validation.warnings || []), 'This document is not on the selected loan checklist.']
      }
      if (source === 'chat') {
        const event = { id: eventId, filename, state: 'complete', validation }
        setValidationEvents(previous => previous.map(item => item.id === eventId ? event : item))
      }
      if (!resolvedDocType || !isRequired) {
        if (source === 'chat') {
          setChatMessages(previous => [...previous, {
            id: `${Date.now()}-${Math.random()}`,
            role: 'assistant',
            content: 'I could not match this file to a required document. Please attach the document currently requested in the checklist.',
          }])
        }
        return
      }

      const nextDocuments = {
        ...documentsRef.current,
        [resolvedDocType]: { filename, content, doc_type: resolvedDocType, validation, preview: false },
      }
      documentsRef.current = nextDocuments
      setDocuments(nextDocuments)
      const allDocumentsVerified = checklist.every(item => {
        const itemValidation = nextDocuments[item.doc_type]?.validation
        return itemValidation?.is_valid && itemValidation?.matches_expected
      })
      if (source === 'chat') {
        const nextMissingDocument = checklist.find(item => {
          const itemValidation = nextDocuments[item.doc_type]?.validation
          return !(itemValidation?.is_valid && itemValidation?.matches_expected)
        })
        setChatMessages(previous => [...previous, {
          id: `${Date.now()}-${Math.random()}`,
          role: 'assistant',
          content: validation.is_valid && validation.matches_expected
            ? allDocumentsVerified
              ? `Validated ${checklist.find(item => item.doc_type === resolvedDocType)?.title}. All required documents are verified; I’m processing the file now.`
              : `Validated ${checklist.find(item => item.doc_type === resolvedDocType)?.title}. Next, attach ${nextMissingDocument?.title}.`
            : `I couldn't verify this as ${checklist.find(item => item.doc_type === resolvedDocType)?.title}. Please attach a matching document to continue.`,
        }])
      }
      if (validation.is_valid && validation.matches_expected && allDocumentsVerified) {
        await runPipeline(Object.values(nextDocuments).filter(document =>
          document.validation?.is_valid && document.validation?.matches_expected
        ), source)
      }
    } catch (e) {
      if (source === 'chat') {
        setValidationEvents(previous => previous.map(item => item.id === eventId
          ? { ...item, state: 'complete', message: e.message }
          : item))
      }
      setError(e.message)
    } finally {
      setValidatingDocType('')
    }
  }, [checklist, incomeType, loanProduct, runPipeline])

  async function uploadDocument(docType, event, source = 'vault') {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    await uploadFile(docType, file, source)
  }

  async function uploadFile(docType, file, source = 'chat') {
    try {
      const body = await extractText(file)
      await processDocument({ docType, filename: body.filename, content: body.content, source })
    } catch (e) {
      setError(e.message)
    }
  }

  function attachSample(docType, source = 'vault') {
    return processDocument({
      docType,
      filename: `${docType.toLowerCase()}-sample.txt`,
      content: sampleText(docType, loanProduct, incomeType),
      source,
    })
  }

  async function copyLoe() {
    try {
      await navigator.clipboard.writeText(result.stage3.borrower_loe_email)
      setCopyMessage('LOE copied to clipboard.')
    } catch {
      setCopyMessage('Clipboard access failed. Select and copy the LOE text manually.')
    }
  }

  function handleDrop(event) {
    event.preventDefault()
    const files = Array.from(event.dataTransfer.files)
    if (!nextDocument || validatingDocType || loading) return
    if (files.length !== 1) {
      setError('Attach one document at a time so I can validate it against the next checklist item.')
      return
    }
    void uploadFile(nextDocument.doc_type, files[0], 'chat')
  }

  return (
    <div className={`app-shell${loading ? ' is-processing' : ''}`} aria-busy={loading}>
      <header className="topbar">
        <div className="brand-lockup"><div className="brand-mark">CT</div><div><p className="eyebrow">Loan origination & underwriting</p><h1>ClearToClose <span>Guard</span></h1></div></div>
        <div className="topbar-actions">
          <div className={`connection-pill connection-${connection.state}`}><span className="connection-dot" />{connectionLabel}</div>
          <button className="reset-button" type="button" onClick={resetIntake}>New Loan Intake</button>
        </div>
      </header>
      <main>
        <section className="hero-row">
          <div><p className="eyebrow">Your loan, in one place</p><h2>A clearer path from application to underwriting.</h2><p className="hero-subtitle">Manage loan details, collect supporting documents, and review underwriting findings in one place.</p></div>
          <div className="pipeline-stepper" aria-label="Underwriting review progress">
            {[['01', 'Document review'], ['02', 'Guideline checks'], ['03', 'Review summary']].map(([num, label], index) => (
              <span className={activeStage > index ? 'step-active' : ''} key={num}><b>{num}</b>{label}</span>
            ))}
          </div>
        </section>
        <section className="dashboard-grid">
          <div className="left-column">
            <section className="panel selection-panel">
              <div className="panel-heading"><div><p className="eyebrow">File profile</p><h3>Loan and income type</h3></div></div>
              <label>Loan Product<select value={loanProduct} onChange={e => selectProduct(e.target.value)} disabled={loading || Boolean(validatingDocType)}><option value="">Select a product</option>{LOAN_PRODUCTS.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
              <label>Borrower Income Type<select value={incomeType} onChange={e => selectIncome(e.target.value)} disabled={!loanProduct || loading || Boolean(validatingDocType)}><option value="">Select income type</option>{INCOME_TYPES.map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
              <p className="phase-label">Application status: <strong>{phaseLabel}</strong></p>
            </section>
            <section className="panel checklist-panel">
              <div className="panel-heading"><div><p className="eyebrow">Synchronized document vault</p><h3>Required documents</h3></div><span className="audit-count">{verifiedCount}/{checklist.length} verified</span></div>
              {!checklist.length ? <p className="vault-empty">Choose the loan product and income type in the chat or above to load this file's checklist.</p> : <div className="document-list">
                {checklist.map(item => {
                  const attached = documents[item.doc_type]
                  const verified = attached?.validation?.is_valid && attached?.validation?.matches_expected
                  return <article className="document-card" key={item.doc_type}>
                    <div className="document-heading"><div><strong>{item.title}</strong><small>{item.purpose}</small></div><span className={verified ? 'badge-attached' : 'badge-missing'}>{verified ? 'VERIFIED IN FILE' : attached ? 'MISMATCH / WARNING' : 'MISSING'}</span></div>
                    <div className="document-actions"><label className="upload-button">Upload .pdf/.txt/.csv<input type="file" accept=".pdf,.txt,.csv" disabled={Boolean(validatingDocType) || loading} onChange={e => uploadDocument(item.doc_type, e)} /></label><button type="button" disabled={Boolean(validatingDocType) || loading} onClick={() => attachSample(item.doc_type)}>Attach Standard File</button></div>
                    {attached && <details open={attached.preview}><summary>Preview / edit parsed text</summary><textarea value={attached.content} onChange={e => editDocumentContent(item.doc_type, e.target.value)} /><button type="button" disabled={Boolean(validatingDocType) || loading} onClick={() => processDocument({ docType: item.doc_type, filename: attached.filename, content: attached.content, source: 'vault' })}>Validate edited document</button></details>}
                  </article>
                })}
              </div>}
              {error && <p className="error-message" role="alert">{error}</p>}
            </section>
          </div>

          <div className="right-column">
            {!result ? <section className="panel empty-state"><div className="empty-icon">↗</div><p className="eyebrow">Underwriting review</p><h3>{loading ? 'Review in progress' : 'Your review summary will appear here'}</h3><p>Once your documents are verified, this workspace will show the underwriting findings, supporting evidence, and any items that need follow-up.</p></section> : <>
              <section className="panel stage-card"><div className="panel-heading"><div><p className="eyebrow">Document review</p><h3>Extracted information</h3></div><span className="audit-count">{result.stage1.extraction_citations.length} evidence items</span></div>
                {result.stage1.missing_documents.length > 0 && <div className="conditions-box"><strong>Missing documents</strong><ul>{result.stage1.missing_documents.map(item => <li key={item}>{item}</li>)}</ul></div>}
                <div className="table-scroll"><table><thead><tr><th>Field</th><th>Extracted Value</th><th>Source Document</th><th>Evidence Snippet</th></tr></thead><tbody>{result.stage1.extraction_citations.map((c, i) => <tr key={`${c.field_name}-${i}`}><td>{c.field_name}</td><td>{String(c.extracted_value)}</td><td>{c.source_document}</td><td>{c.evidence_snippet}</td></tr>)}</tbody></table></div>
              </section>

              <section className={`disposition-banner disposition-${dispositionClass(result.stage2.locked_disposition)}`}><div><p className="eyebrow">Preliminary underwriting result</p><h3>{result.stage2.locked_disposition.replaceAll('_', ' ')}</h3></div><span className="lock-icon">FOR REVIEW</span></section>
              <section className="metrics-grid"><MetricCard label="Front-End DTI" value={`${result.stage2.front_end_dti.toFixed(2)}%`} detail="Housing / monthly income" /><MetricCard label="Back-End DTI" value={`${result.stage2.back_end_dti.toFixed(2)}%`} detail="Housing + debts / income" /><MetricCard label="LTV Ratio" value={`${result.stage2.ltv.toFixed(2)}%`} detail="Loan / property value" /><MetricCard label="Large Deposit Cap" value={money.format(result.stage2.large_deposit_threshold)} detail="50% of monthly income" /></section>
              <section className="panel stage-card"><div className="panel-heading"><div><p className="eyebrow">Guideline review</p><h3>Loan program checks</h3></div></div><div className="table-scroll"><table><thead><tr><th>Guideline</th><th>Review item</th><th>Result</th><th>Details</th></tr></thead><tbody>{result.stage2.rules_evaluated.map(rule => <tr key={rule.rule_id}><td className="rule-id">{rule.rule_id}</td><td>{rule.policy_check}</td><td><span className={`verdict verdict-${dispositionClass(rule.verdict)}`}>{rule.verdict.replaceAll('_', ' ')}</span></td><td>{rule.detail}</td></tr>)}</tbody></table></div></section>

              <section className="panel synthesis-panel"><div className="panel-heading"><div><p className="eyebrow">Review summary</p><h3>Findings & follow-up</h3></div><span className="ai-tag">DRAFT · REVIEW REQUIRED</span></div><h4>Underwriting summary</h4><p className="summary-copy">{result.stage3.underwriter_executive_summary}</p><div className="loe-heading"><div><h4>Borrower Letter of Explanation</h4><p>Draft for human review</p></div><button className="copy-button" type="button" onClick={copyLoe}>Copy LOE</button></div>{copyMessage && <p className="copy-message">{copyMessage}</p>}<pre className="loe-box">{result.stage3.borrower_loe_email}</pre></section>
            </>}
          </div>
        </section>
      </main>
      {chatOpen ? <aside className="portal-chat-window" aria-label="Underwriting Co-Pilot chat" onDragOver={event => event.preventDefault()} onDrop={handleDrop}>
        <header className="portal-chat-header">
          <div className="portal-chat-avatar">CT</div>
          <div className="portal-chat-title"><strong>Underwriting Co-Pilot</strong><span><i /> {phaseLabel}</span></div>
          <span className="portal-chat-count">{verifiedCount}/{checklist.length} docs</span>
          <button type="button" aria-label="Minimize chat" title="Minimize chat" onClick={() => setChatOpen(false)}>−</button>
        </header>
        <div className="portal-chat-messages" aria-live="polite" ref={chatMessagesRef}>
          {chatMessages.map(message => <article className={`portal-chat-message ${message.role === 'user' ? 'portal-user-message' : 'portal-assistant-message'}`} key={message.id}>
            {message.role === 'assistant' && <strong>ClearToClose Co-Pilot</strong>}
            <p>{message.content}</p>
          </article>)}
          {chatOptions === 'product' && <div className="quick-replies">{LOAN_PRODUCTS.map(([value, label]) => <button type="button" key={value} onClick={() => selectProduct(value, true)}>{label}</button>)}</div>}
          {chatOptions === 'income' && <div className="quick-replies">{INCOME_TYPES.map(([value, label]) => <button type="button" key={value} onClick={() => selectIncome(value, true)}>{label}</button>)}</div>}
          {chatPrompt && <article className="portal-chat-message portal-assistant-message current-chat-prompt">
            <strong>ClearToClose Co-Pilot</strong>
            <p>{chatPrompt}</p>
            {phase === 'COLLECTING_DOCS' && nextDocument && <div className="chat-attach-actions">
              <label className="upload-button">📎 Attach {nextDocument.title}<input type="file" accept=".pdf,.txt,.csv" disabled={Boolean(validatingDocType) || loading} onChange={e => uploadDocument(nextDocument.doc_type, e, 'chat')} /></label>
              <button type="button" disabled={Boolean(validatingDocType) || loading} onClick={() => attachSample(nextDocument.doc_type, 'chat')}>Attach Standard File</button>
            </div>}
            {phase === 'READY_TO_UNDERWRITE' && !loading && <button className="primary-button" type="button" onClick={() => runPipeline(Object.values(documents))}>Retry underwriting review</button>}
          </article>}
          {validationEvents.map(event => <ValidationCard event={event} key={event.id} />)}
          {loading && <article className="pipeline-progress-card" role="status">
            <div className="pipeline-progress-title"><span className="spinner" /><strong>Processing documents</strong></div>
            <p>All {verifiedCount} required documents are verified. Preparing the underwriting findings and follow-up items.</p>
          </article>}
          {error && <p className="chat-error" role="alert">{error}</p>}
        </div>
        {chatGuiding && phase === 'COLLECTING_DOCS' && <p className="chat-drop-hint">Attach one .pdf, .txt, or .csv document at a time, or upload from the Document Vault.</p>}
        <form className="portal-chat-composer" onSubmit={handleChatSubmit}>
          <input aria-label="Message the Co-Pilot" value={chatDraft} onChange={event => setChatDraft(event.target.value)} placeholder="Type a message…" />
          <button type="submit" disabled={!chatDraft.trim()} aria-label="Send message">Send</button>
        </form>
      </aside> : <button className="portal-chat-launcher" type="button" onClick={() => setChatOpen(true)} aria-label="Open Underwriting Co-Pilot chat">
        <span className="portal-chat-avatar">CT</span><span>Chat with Co-Pilot</span><b>{verifiedCount}/{checklist.length}</b>
      </button>}
    </div>
  )
}

export default App
