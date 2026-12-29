export function MetricCard({ label, value, detail }) {
  return (
    <article className="metric-card">
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      <span className="metric-detail">{detail}</span>
    </article>
  )
}

export function ValidationCard({ event }) {
  const successful =
    event.validation?.is_valid && event.validation?.matches_expected
  const status =
    event.state === 'validating'
      ? 'VALIDATING'
      : successful
        ? 'VALIDATED'
        : 'MISMATCH / WARNING'

  return (
    <article
      className={`runtime-card ${successful ? 'runtime-success' : 'runtime-warning'}`}
    >
      <div className="runtime-card-heading">
        <strong>{status}</strong>
        <span>{event.filename}</span>
      </div>
      {event.validation?.validation_summary && (
        <p>{event.validation.validation_summary}</p>
      )}
      {event.validation?.key_fields &&
        Object.keys(event.validation.key_fields).length > 0 && (
          <dl>
            {Object.entries(event.validation.key_fields).map(([field, value]) => (
              <div key={field}>
                <dt>{field.replaceAll('_', ' ')}</dt>
                <dd>
                  {Array.isArray(value)
                    ? value.join('; ') || 'None'
                    : String(value)}
                </dd>
              </div>
            ))}
          </dl>
        )}
      {event.validation?.warnings?.map((warning) => (
        <small key={warning}>{warning}</small>
      ))}
      {event.message && <small>{event.message}</small>}
    </article>
  )
}
