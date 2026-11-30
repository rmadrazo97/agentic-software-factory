# WP-6 request: ship pack.yaml

What: in `packs/core/package.json`, add `"pack.yaml"` to `files`.
Why: `loadCorePack` reads and checks `pack.yaml` and fails closed without it. Today the package is
only used through the workspace link, so nothing breaks; a packed copy would refuse to load.

```diff
   "files": [
     "dist",
     "agents",
     "skills",
-    "kit"
+    "kit",
+    "pack.yaml"
   ],
```
- Applied by coordinator 2026-11-30.
