---
description: "Web/Controllers — ASP.NET Core Web API controllers."
applyTo: "src/*.Web/Controllers/**/*.cs"
---

# REST API conventions

## Access narrower than a permission

`[Authorize(Permissions.<Name>)]` grants every record of the area. When access depends on the record — a caller may reach only its own records, or a selected subset — the server checks it on the resource (dev guide *Scope-based Authorization*):

- `R21 · platform` **The action calls `IAuthorizationService.AuthorizeAsync(User, resource, requirement)`** — on the search criteria before searching (the handler narrows its ids) and on the loaded models before returning or changing them; `Forbid()` when it fails (order, store, catalog). Read and write use the same requirement, so a write never reaches a record the list hides.

## Create vs update — permissions pick the shape

VC picks the endpoint shape by the area's permissions (split: store, customer, pricing, order, marketing, subscription, white-labeling, task-management):

- `R05 · platform` **Split** when the entity has its own `<area>:create` and `<area>:update`: `[HttpPost]` creates under `:create`, `[HttpPut]` updates under `:update`.
- `R05 · platform` **One save action** only when a single permission covers every write — a child saved under its parent's `:update`, or an edit-only area.
- `R06 · platform` Never gate a save with `:create` alone, and never define a `:create` no action checks.
- `R33 · platform` A server-initialized blank is `GET <area>/new` under `<area>:create`; it returns an unsaved object and never persists (marketing `promotions/new`).
- Both split actions may call the same service save: the platform's `CrudService.SaveChangesAsync` is an upsert (no id, or an id not in the database → insert).
  `R07 · stricter` So the update action checks that the item exists and returns `404` otherwise — the upsert would insert it under `:update` alone. Stricter than the platform on purpose: pricing `UpdatePriceList`, contract `UpdateContract`, catalog `UpdateCatalog` and store `UpdateStore` insert an unknown id, so `:update` there creates what `:create` guards.
- `R08 · stricter` Split create returns `409` when the body's `Id` already exists — the upsert would update it under `:create` alone. A single save action updates it instead, gated by `:update` (`403` without).
- `R09 · platform` State transitions and other actions on an existing item (`POST {id}/suspend`, `POST {id}/reactivate`) take `<area>:update` by default. One that needs a separate grant gets its own action permission (return `return:authorize`, order `order:refund`) — the developer's call.

## Responses

The core modules (store, order, customer, pricing, marketing, quote) answer a write as follows.

| Action | Success | Precedent |
|--------|---------|-----------|
| `R10 · platform` Create | `Ok(reloaded)` — `200` with the model re-read by id, never `201` | store `CreateStore`, marketing `CreatePromotion` (reloads) |
| `R11 · platform` Update | `NoContent()`; `Ok(model)` only when the save computes values the caller needs back — the saved input, not a reload | store `UpdateStore`, order `UpdateOrder`; `Ok`: cart `UpdateShoppingCart` (totals recalculated in `BeforeSaveChanges`), subscription `UpdateSubscription` (`ActualizeAsync`) |

- **Create reloads**: `CrudService.SaveChangesAsync` writes back to the saved model only through `PrimaryKeyResolvingMap.ResolvePrimaryKeys` — the `Id` and the four audit stamps, and only when the body had no `Id`. Computed members (`HasChildren`) are never written back.
- **Update and transitions return no model**: the commit's `Updating` trigger stamps `ModifiedDate` / `ModifiedBy` on the entity only, so the saved model still holds the old ones (`changedEntry.NewEntry` is a fresh `ToModel` copy, for the event only).

## Request bodies

- `A06 · stricter` `required` is compile-time only: Newtonsoft binds an omitted member as `null`, so the validator or a null guard still checks a body's required members.
- `R18 · platform` **Server-managed fields are restored silently** from the stored model in the update action, before validating and saving — audit stamps, hashes, secrets, immutable keys, collections owned elsewhere, every `[JsonIgnore]` field, and fields another flow owns: status flags and ownership (`IsActive`, `ParentId`), changed only by their own action (`POST {id}/suspend`) or by registration. Platform `SecurityController` restores `PasswordHash`; return `KeepDecisions`.
- `R18 · platform` Nothing is rejected for differing — a missing bool binds `false`, so restoring is what keeps an omitted `IsActive` from suspending.
