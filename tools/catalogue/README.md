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
