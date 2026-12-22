# Catalogue tool

Python tool that loads the Unika NZ/AU catalogue into Shopify via `shopify store execute`.

```
python3 -m venv tools/catalogue/.venv
tools/catalogue/.venv/bin/pip install -r tools/catalogue/requirements.txt
tools/catalogue/.venv/bin/pytest -q          # run from repo root
tools/catalogue/.venv/bin/python -m tools.catalogue.shopify   # smoke: prints shop name
```

Store auth: `shopify store auth --store unika-nz.myshopify.com --scopes <see plan>`.
Scopes rejected during auth: none noted yet.

`snapshots/` and `out/` are git-ignored. `tools/*` is in `.shopifyignore` so none of this uploads to the theme.

## Owner approvals

Go-live (`apply_golive.py`) refuses to run unless both lines below carry a date.

- Prices approved: 2026-12-22
- Dev theme approved: 2026-12-22
- Redesign test theme approved, go-live approved: 2026-12-22

Also decided by the owner on 2026-12-22: keep the spreadsheet shipping weights on live products.
