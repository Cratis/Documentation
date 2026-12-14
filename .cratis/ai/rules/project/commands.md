---
applyTo: "**/*"
---

## Commands

```bash
cd web
npm ci
npm run dev      # local dev server
npm run build    # production build (CI builds and deploys on merge)
```

The site deploys through `docs-site.yml`; a documentation change merges to
`main` and publishes.
