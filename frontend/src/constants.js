export const API_BASE =
  import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000'

export const LOAN_PRODUCTS = [
  ['CONVENTIONAL', 'Conventional (FNMA)'],
  ['FHA', 'FHA (HUD 4000.1)'],
  ['VA', 'VA (Veterans Affairs)'],
]

export const INCOME_TYPES = [
  ['W2_SALARIED', 'W-2 Salaried'],
  ['SELF_EMPLOYED', 'Self-Employed (1040 / Schedule C)'],
]
