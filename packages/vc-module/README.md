# vc-module

Path-scoped AI coding rules for VirtoCommerce platform modules, packaged for [APM](https://github.com/microsoft/apm). Claude Code loads a rule only while it works on a file the rule's `paths:` match.

This version ships the security-relevant subset: 13 rules on authorization, write permissions, server-managed fields and request validation. The rest of the backend rules follow in a later version.

## Install

```bash
apm install VirtoCommerce/ai-tools/packages/vc-module#vc-module--v<version> --target claude
```

- Pin the literal tag `vc-module--v<version>`. `ai-tools` also carries other packages' tags and legacy `v*` tags, so a version range can resolve to the wrong one.
- Commit `apm.yml`, `apm.lock.yaml` and `.claude/rules/vc-*.md`. APM adds `apm_modules/` to `.gitignore`.
- Run `apm install` only. While `.claude/rules/` holds the rules, `apm compile --target claude` writes nothing. With `--force-instructions` it also copies them into per-folder `CLAUDE.md` files, so Claude reads each rule twice.

## What it writes

| Rule | Loaded for |
|------|------------|
| `vc-backend-core-models.md` | `src/*.Core/Models/**/*.cs`, `src/*.Core/Extensions/**/*.cs` |
| `vc-backend-rest-api.md` | `src/*.Web/Controllers/**/*.cs` |
| `vc-backend-services.md` | `src/*.Data/Services/**/*.cs` |
| `vc-backend-validation.md` | `src/*.Data/Validation/**/*.cs` |

Every rule is path-scoped: the package ships no rule that loads for every file, and no `CLAUDE.md` or `AGENTS.md`.

## Next to your own rules

- **`vc-` is the package's prefix.** APM rewrites `.claude/rules/vc-*.md` on every install and deletes a rule the package drops. Don't edit them; name your own rules without the prefix, and APM leaves them alone.
- **Your values stay yours.** The rules write `<ModuleName>`, `<ModelName>`, `<table-prefix>`, `<permission-prefix>` and `<route-prefix>`. Set the module's values in its own rules or `CLAUDE.md`, along with its own build gate.
- **Backend only.** The rules cover the regular module layers: Core, Data and Web. They don't cover xAPI modules (`vc-module-x-*`) or a vc-shell app.

## Rule IDs and scopes

Each rule item starts with `<id> · <scope>`, for example `` `R21 · platform` ``.

| Scope | Meaning |
|-------|---------|
| `platform` | What VirtoCommerce modules already do, written down |
| `stricter` | Deliberately stricter than the platform, meant for every module |

An ID names one rule for good: a retired ID is never reused.
