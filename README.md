# MoveWise

Open Agentic Web Challenge project: an open agentic housing ecosystem connecting rental auditing with local and intercity movers.

## Phase 2: MoveWise Rentals

The standalone rental storefront lives in [`rentals/`](rentals/). It is a static ES-module site with no build step or runtime dependencies. The curated listings, deterministic rupee calculator, filters, and demo visit requests work without AI or a backend.

Serve it from the repository root with Python:

```powershell
python -m http.server 8080 --directory rentals
```

Then open <http://127.0.0.1:8080/>. Visit requests are stored in the browser's local storage and are not sent to landlords. The dataset is illustrative rather than live housing inventory. See [`rentals/policies.html`](rentals/policies.html) for the full limitations and data notes.

Run the core tests from the repository root:

```powershell
node --test rentals/tests/rentals-core.test.mjs
```
