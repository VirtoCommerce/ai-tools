---
description: "Data/Validation — FluentValidation validators and their contexts."
applyTo: "src/*.Data/Validation/**/*.cs"
---

# Validators (Data/Validation)

## Common pitfalls

| Area                                  | ✅ Do                                                                | ❌ Don't                                                              |
| ------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `A06 · stricter` **Request-bound members**             | `RuleFor(modelName => modelName.Name).NotEmpty()`             | Trusting `required` to keep `null` out                               |
