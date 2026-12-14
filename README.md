# Ad Manager web app

React 19 + TypeScript + Vite + Tailwind. It talks to the API (`../backend`) at `/api`.

## Run

```powershell
npm install
npm run dev        # http://localhost:5173, proxies /api and /health to the backend
npm run build      # type-check and build to dist/
```

Start the backend first (see `../backend/README.md`). If it is not on `http://127.0.0.1:5025`, copy `.env.example` to `.env.local` and set `VITE_DEV_API_URL`.

## Environment variables

| Variable | When | Purpose |
|---|---|---|
| `VITE_DEV_API_URL` | development only | Where the dev server proxies `/api` and `/health`. Default `http://127.0.0.1:5025`. |
| `VITE_API_BASE_URL` | build time, optional | Call an API origin directly (for example `https://api.example.com`) instead of the same-origin `/api`. The API must then allow this site in `Cors:AllowedOrigins`. |

Never put provider keys (Anthropic, fal, Higgsfield) in Vite variables. Users enter them in the app after sign-in, and the server stores them encrypted.

## Deploying

The frontend is plain static files (`dist/`). Pick one of these ways to reach the API:

1. **Same origin through a proxy rule (recommended, used by `../render.yaml`).** The static host rewrites `/api/*` to the API service. The browser sees one origin, so the cookie is first-party and no CORS is needed. On Render this is a `routes` rewrite on the static site; keep the destination in step with the API service's public URL.
2. **Two subdomains of one domain**, for example `app.example.com` and `api.example.com`. Set `VITE_API_BASE_URL=https://api.example.com` at build time and `Cors__AllowedOrigins__0=https://app.example.com` on the API. The cookie stays same-site.
3. **Different domains** (for example two `*.onrender.com` services calling each other directly). Needs `Auth__CrossSiteCookies=true` plus CORS, and browsers that block third-party cookies will not keep the login. Avoid this.

`npm ci` needs `package-lock.json` to match `package.json`. If you change dependencies, run `npm install` and commit the lock file.
