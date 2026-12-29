---
description: "Core domain models and the extension methods that derive from them."
applyTo: "src/*.Core/Models/**/*.cs,src/*.Core/Extensions/**/*.cs"
---

# Core domain models (Core/Models)

- `C04 · platform` **Models carry data, not logic** — properties plus plumbing only: `ICloneable.Clone` / `GetCopy`, `ReduceDetails`, equality, cache keys. Exceptions by design: condition / reward trees (marketing, loyalty) and provider base classes. Logic goes elsewhere:
  - input validation → a validator (`vc-backend-validation.md`)
  - computed fields → a service (`vc-backend-services.md`)

## Common pitfalls

| Area                            | ✅ Do                                                                | ❌ Don't                                                              |
| ------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `C04 · platform` **Model methods** | Properties + `Clone()` and the listed plumbing                      | A `Validate()`, `Calculate…()` or static helper on the model — customer's `OrganizationMembership.ResolveEffectiveStatus` is one of the few ad-hoc logic methods in VC, not a precedent |
