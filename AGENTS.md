<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->
- Bilingual circulars store English and Urdu in one notice separated by URDU_DIVIDER (src/lib/bilingual-notices.ts); the calling AI writes both languages so no server-side translation cost.
- Staff attendance/leave rows take tenant_id and campus_id from the staff record via trigger (staff_hr_fill_scope); never trust client-sent scope.
- Homework diary rows take tenant_id/campus_id/created_by from the section and session via trigger (homework_fill_scope); teachers may edit only their own entries.
- Global search uses a browser-safe source registry, the signed-in database client and existing module entitlements; never use privileged access for search, and return only explicitly searchable fields.
- Fee generation, confirmed edits, and inquiry conversion use transactional database functions; enforce permissions and edit locks at the write boundary to prevent races and partial records.
- Only validated balance-carrying functions set the transaction-local carry-forward flag; never accept internal fee-edit flags from clients, so automatic accounting cannot unlock manual edits.
- Promotion execution is an internal, non-client-callable scheduled function; public RPC wrappers verify the caller's tenant and administrative role before invoking it.
- Keep fee arithmetic and eligibility helpers browser-safe and unit-tested; database regression fixtures must roll back so test records never enter the school roster.
- Signed-in users get branding from their profile tenant (tenant-context), falling back to host resolution only when signed out; keeps white-label correct on the shared domain.
- Tenant-scoped tables default tenant_id to get_user_tenant(auth.uid()); never hardcode a tenant id as a column default (it breaks RLS inserts for every other school).
- Brand-coloured surfaces pick text colour via getReadableTextColor (src/lib/color-contrast.ts) and share BRAND_DEFAULTS; keeps tenant colours legible in previews and the live app.
- Subscription payment proofs require a validated reference (src/lib/payment-reference.ts) plus a receipt in the private payment-proofs bucket under the tenant's folder; the server re-checks both, so junk proofs never reach the owner.

- Assistant, scanning, and transcription use only GEMINI_API_KEY through the native Google SDK with the fixed Google Gemini model; never add paid-provider fallback or model overrides, because the owner prohibits AI charges. Google project billing must remain disabled externally.
