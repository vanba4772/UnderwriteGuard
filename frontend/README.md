# ClearToClose Guard Frontend

The React 19/Vite dashboard provides loan intake, dynamic document checklists,
document validation, chat-guided collection, and the three-stage review UI.

## Run locally

```bash
npm install
npm run dev
```

By default, API requests target `http://127.0.0.1:8000`. Set
`VITE_API_BASE_URL` before startup to use a different FastAPI origin.

## Verify

```bash
npm run build
npm run lint
```

Architecture and API flow are documented in
[ARCHITECTURE.md](../ARCHITECTURE.md).
