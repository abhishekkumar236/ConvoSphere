# web

The ConvoSphere web app (Next.js 16, App Router). Plan and decisions: [docs/web-plan.md](../../docs/web-plan.md).

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on http://localhost:3001 (needs the api on :9090 for login) |
| `npm run check-types` | TypeScript check |
| `npm run lint` | Oxlint; warnings fail the run |
| `npm test` | Vitest unit tests |
| `npm run test:e2e` | Playwright flows in Chrome (starts the dev server if it isn't running) |
| `npm run build` | Production build (standalone output for Docker) |

`API_URL` (in `.env`, see `.env.example`) is where Next's server reaches the api.
