# Project Context: Saraswati Inventory System

This file is a handoff for future Codex sessions. Read it together with `README.md`, `package.json`, `.env.example`, the route/model source, and the current Git/Render state. Treat the checked-out code and live service as the authoritative evidence for implementation status; historical chat requests alone do not prove a change shipped.

## 1. Project identity and current repository state

- Product: Saraswati Inventory System, an automotive spare-parts inventory, sales, fulfillment, and fitment workspace for warehouses KG (Kashmiri Gate), SPB (Samaypur Badli), BG (Bangalore), and PB (Palika Bazaar).
- Repository: `https://github.com/saraswatiautopartsnoreply-pixel/Inventroy` (note the repository spelling `Inventroy`).
- Workspace: `D:\website\inventory-system`.
- Branch at handoff: `main`, tracking `origin/main`.
- HEAD at handoff: `9458d15` — `Support duplicate SKU products and move inventory cart`.
- The worktree was clean when this file was started. The live Redis setting described below is external Render configuration and is not a Git change.
- Stack: Node.js ESM, Express 5, MongoDB/Mongoose, optional Redis (`redis` client), React 19, Vite, WebAuthn, web-push, and Backblaze B2 integration. Runtime target is Node 22.12.x (`.node-version`; package engine `>=22.12.0 <23`).
- Server entrypoint is `server/index.js`; route handlers are split under `server/routes/` (`auth.js`, `fitment.js`, `integrations.js`, `inventory.js`, `packing.js`, `product-management.js`, `sales.js`, `system.js`). Shared application state/helpers and server startup still live in `server/index.js`.
- Frontend is primarily `src/App.jsx` plus `src/styles.css`, `src/modern.css`, and `src/index.css`. `src/App.jsx` remains large; avoid broad rewrites when making focused fixes.
- No automated integration suite is documented. Package scripts include `npm run build`, `npm run lint`, `npm run dev:full`, and `npm start`. Do not claim tests ran unless they were run in that session.

## 2. Product requirements and role rules

### Inventory, warehouses, and search

- Inventory is split by warehouse; warehouse-scoped Store Managers must be limited to their assigned warehouse for viewing/managing stock, creating sales, and selecting packers. Admin can manage all warehouses.
- Product identity is MongoDB product ID, not SKU. Duplicate SKUs are deliberately allowed because different product records can share a SKU. Do not deduplicate/delete based only on SKU.
- Product fields include SKU, product name, brand, category, OE references, barcode, price/GST treatment, cost, reorder point, car type, multiple rack/warehouse quantities, and vehicle fitment. Optional `carType` values are Diesel, Petrol, or EV; the inventory page has a car-type filter.
- Inventory search should find names, brands, SKU, OE, barcode, and vehicle/product terms, with normalized punctuation/case and good latency. A previous report showed SKU/number searches working while brand-containing and multiword queries returned zero matches; search performance and brand matching should be regression-checked. Search pagination and cart floating control must not overlap the next-page controls.
- Overview global search has a source selector for Inventory vs Website catalog; search should retain the entered query on navigation. WooCommerce has a separate Website Products/catalog submenu.
- Product row right-click/context actions include AI fitment research, product label printing, edit, and delete. The same product actions should be usable in product/alternatives popups; the user reported browser context menu appearing instead of app context menu inside the OE alternatives popup. Verify that popup behavior.
- Product click/alternative modal must consistently show all local products linked by OE number, including the selected part and all matching alternative records. User previously reported inconsistent OE alternative results across products.
- Thermal custom sticker/label generator is in the sidebar, uses inventory products, and should remain responsive at common viewport sizes. Preserve print and PNG export behavior.

### Roles and warehouse permissions

- Roles: Admin, Store Manager, Sales Person, Packer.
- Admin manages users/roles, products, all warehouses, orders, reports, and integrations.
- Store Manager manages products and stock only in their assigned warehouse, can sell/create carts/orders without approval, assigns an approved packer for the same warehouse, and is allowed to mark orders complete.
- Sales Person is inquiry-only for catalog and stock checks and can create multi-item sale requests/cart orders for a customer. They cannot add/edit/delete products or directly deduct stock/sell/complete orders. A request is sent to the relevant Store Manager; stock remains unchanged until approval. Managers approve/reject each line individually so rejection of one line does not cancel other cart lines. Approved items should be assigned to a packer in the same warehouse, reserve/deduct stock at approval according to current workflow, and appear in that Sales Person's sales/order history. Confirm exact stock accounting around approval/packing before changing it.
- Packer sees only Orders and Packing for their assigned warehouse and assigned orders. Packer may advance an assigned order through packing and shipping (`packed`, `shipped`); only Store Manager/Admin may mark `completed`. Validate these restrictions at both frontend and API.
- Registration can offer Packer, Sales Person, Store Manager roles; new accounts require Admin approval.
- Packer order alerts use web push when VAPID variables are configured. Push requires trusted HTTPS.

### Shopping cart, pricing, and orders

- Cart is available to all roles that can create/request sales; a floating cart affordance should not cover inventory pagination. Cart page should look professional, animate smoothly, and lock background scrolling while open.
- Cart checkout captures one buyer/customer and individual product quantity/price/GST for the order. Sales Person checkout submits for approval; manager/admin checkout assigns a same-warehouse packer.
- Zero-priced catalog items may be saved, but a zero-price sale must require an explicit complimentary-sale flag. Nonzero sale must not be marked complimentary. Record price, GST inclusion, and complimentary state on each order line.
- Sale flow/history should expose last sale dates/prices and average paid selling price so users can update catalog prices based on real sales. Complimentary and zero-priced sales should not distort the paid average. Price update-at-sale should be manager/admin only.
- GST is currently 18%. `priceIncludesGst` determines whether GST is extracted from entered price or added at sale; preserve the recorded GST treatment on the order line.
- Orders support individual line approval, packer assignment, warehouse reservation/allocation, status history, invoices, payment records, sales history, and website-order import. Prevent unauthorized state transitions in the API.
- Packer can mark packed and shipped; manager/admin completes. Cancellations must reverse reservations correctly; be careful with split-approved carts and partial approvals.

### Sessions, activity, and passkeys

- Server-enforced session lifetime is 12 hours, independent of browser lifetime; one active login per account. A later login prompts to replace the session, and the old device is rejected/notified on its next request.
- Heartbeat interval is one minute; five minutes without heartbeat marks a connection loss. The same device may resume within the session lifetime.
- Activity and session history retention is 210 days in MongoDB. Activity UI should first show each team member and active/offline status, with detailed history visible only after an Admin opens a person. Admin activity includes searches, sales, packing actions, login/logout/replacement, and session timing.
- User reported active admin appearing offline. That was addressed with live heartbeats, but verify production status. Also reported old demo/deleted users flashing during activity-page refresh; ensure initial loading never renders stale demo fixtures and deleted users are removed from the list.
- Passkeys can be enrolled from the authenticated account settings and used on login. Browser/device handles cross-device QR prompts; the app itself does not fabricate QR pairing. Google Password Manager is a supported credential provider but there is no Google OAuth account linking.
- Passkeys are origin/RP-domain bound. Set `PASSKEY_RP_ID` and `PASSKEY_ORIGIN` only after the permanent HTTPS hostname is finalized; moving from temporary `trycloudflare.com` URLs to Render/custom domain requires new passkey enrollment.
- Password login stays available for recovery.

## 3. Fitment and VIN requirements / limitations

- AI fitment research is launched from product context menu. Server searches the web through LangSearch, then Gemini summarizes evidence restricted to returned sources. Results include source links, product photo when confirmed from a source, separate application/part/VIN evidence, and a caution that fitment requires authoritative verification. Results are in-memory cached up to 12 hours.
- Preferred vehicle-parts research sources, in priority order: `boodmo.com`, `spareto.com`, AUTODOC domains, `mann-filter.com`, `teknorot.com`. The code also ranks source URLs to display those sites first.
- VIN Decoder supports selecting up to three part categories, AI/web-based vehicle identification, OEM/aftermarket research, inventory-fitment matches, and manual year/make/model (YMM) entry. Manual YMM is important fallback because VIN identification can be inconclusive.
- User supplied VIN examples and screenshots showed serious inconsistencies: a 2014 Audi Q3 VIN was initially reported as a 1984 Audi / partial decode, and other BMW/Audi examples produced “AI VIN decode inconclusive” despite online decoders identifying more details. User explicitly said different VINs repeatedly failed, so this is a known unresolved quality issue. Do not special-case only those example VINs. Improve general VIN decoding using authoritative decoders/catalogs (e.g. NHTSA where applicable, OEM references), validate model-year rules/check digits correctly, compare evidence, show confidence and sources, and never present model guesses as VIN-confirmed.
- AI part research was previously returning no sourced applications or unrelated noisy results for all/various SKUs (e.g. MEYLE and air-filter examples). Better evidence/query shaping has been requested; re-check actual result relevance and the top five sites. The system must distinguish vehicle-family match, catalog part match, and exact VIN fitment. Do not invent OEM/aftermarket cross-references.
- YMM manual mode is currently present in `src/App.jsx` and `/vehicles/vin-parts-search` backend route. Confirm backend uses manual details directly and does not attempt to “decode” manually provided YMM.
- Fitment lookup is a research aid; catalog and VIN exact fitment must be explicitly distinguished. Source titles should be a readable list rather than a confusing wrapped inline string. Product image should only be shown when it can be linked to a confirmed source/product page; do not use a random search thumbnail as evidence.

## 4. Integrations and data safety

### MongoDB

- MongoDB is the system of record for products, quantities, orders, users, activity, session state, passkeys, racks, and configured media metadata. Redis is only a cache. Never store the sole source of company inventory in Render's ephemeral filesystem/cache.
- Production must use a persistent production MongoDB Atlas database and a session secret >=32 bytes plus bootstrap admin email/password. Never run demo seeding against production.
- User asked why Atlas storage rose ~20% without product imports, and asked to remove `sample_mflix`. No verified diagnosis is available here. Check Atlas storage breakdown (data, indexes, oplog, metrics/time window), database/collection names, and connection target. Confirm whether `sample_mflix` exists and whether this app uses it before cleanup; application config should not connect to sample_mflix. Do not remove an Atlas database/collection merely because a UI shows it without establishing ownership/use and backup state.
- A production replacement of all SPB inventory from `stock_status_SPB.csv` was requested, preserving duplicate SKU records and interpreting missing brand as `UNBRANDED` and missing quantity as zero. Earlier Atlas connector attempts returned `UNAUTHORIZED`, after which user reconnected and repeated the request. Current repo/chat context contains no verified completion proof. Before any further import/delete, inspect production and the CSV, count rows, validate warehouse mapping, confirm backup/restore point, and confirm whether the prior replacement already ran. The scope was SPB only; KG/BG/PB must not change.
- MongoDB transactions are used for reservation/packing workflow, so production cluster should be a replica set. Product IDs, not SKU, define identity.

### Redis cache (current production state)

- Code supports optional Redis via `REDIS_URL`; if unavailable/unset, search runs directly against MongoDB and server starts. `SEARCH_CACHE_TTL_SECONDS` defaults to 15; product-query cache defaults to 15 seconds with a minimum 5 sec, and mutation paths invalidate caches/version keys.
- On Dec 15, 2026, a Render Key Value cache was created manually in the existing Oregon production project and `REDIS_URL` was added to the web service environment. Render auto-deployed. Logs showed “Connected to Redis” and `/api/health` returned `{"ok":true,"source":"mongodb","cache":"ready","mediaStorage":"backblaze"}`. This was a Render dashboard change only; no code/Git commit was made. User explicitly asked if changes were pushed; answer was no, because there was no code delta.
- The manually provisioned Render cache is free/ephemeral and uses LRU eviction; it is disposable cache only. Treat cache contents as losable. MongoDB remains authoritative.
- **Configuration mismatch:** checked-in `render.yaml` creates a service/cache in Singapore and references a different named Key Value resource with a persistent paid plan, while the live service/cache inspected in Render is in Oregon and free. `render-free.yaml` creates only a free web service without Redis. Do not apply a Blueprint blindly or it may create/change resources or incur costs. If updating IaC, align names/region/plans intentionally with the desired deployed configuration and explain billing impact.
- Render free web services sleep/spin down after inactivity. A keepalive ping was added/retried in code, but user still observed sleep. External periodic pings do not guarantee a free service stays awake; a paid always-on plan is the dependable solution. Do not claim “does not sleep” while on free hosting.

### Backblaze B2

- Packing photos/video use B2 when `BACKBLAZE_KEY_ID`, `BACKBLAZE_APPLICATION_KEY`, `BACKBLAZE_BUCKET_ID` are configured on server. Bucket should be private, app key bucket-restricted, minimum required read/write/delete capabilities, prefix-limited if supported. Never expose B2 credentials in browser/client or commit.
- Packing photos are compressed to WebP before upload; MP4/WebM/QuickTime videos up to 30 MB are accepted. Authenticated endpoint serves private media. Unkept uploads expire after 7 days; managers can keep photos. `npm run migrate:packing-media -- --apply` migrates old MongoDB blobs after successful B2 upload; backup first.
- Past conversation included Backblaze credentials in screenshots/chat, including a master application key and a bucket key described as test-only. Never repeat those values. Assume exposed credentials may be compromised and revoke/rotate them in Backblaze before relying on production storage. Same handling for API keys supplied in the conversation; no key values in this context file.

### AI / WooCommerce / payments

- LangSearch + Gemini API keys are server-side env vars only (`LANGSEARCH_API_KEY`, `GEMINI_API_KEY`, optional `GEMINI_FITMENT_MODEL`). User shared test keys in chat/screenshots. Treat exposed credentials as compromised; rotate/revoke and update Render secret values without writing them here.
- AI/provider quotas are separate and change; do not promise 500/day or any fixed free lookup count.
- WooCommerce integration is currently read-only for catalog/product browser and imports processing website orders (also cancelled imports for follow-up) into the internal order flow. Env vars `WOOCOMMERCE_URL`, `WOOCOMMERCE_CONSUMER_KEY`, `WOOCOMMERCE_CONSUMER_SECRET`; credentials stay server-side. Product mapping uses SKU where relevant, imported orders dedupe by WooCommerce ID.
- Razorpay Payment Links integration exists; keys/webhook secrets belong in server environment. Keep test/live mode clear. Do not expose secrets.

## 5. Completed work evidenced by current repo/commit history

Current source, README, and Git commits document these as implemented or present. Always verify feature still works before claiming a production issue is fixed:

- Split the server route handlers out of the previously large `server/index.js`; shared middleware/domain helpers remain in the entry point.
- Search/product search indexes/utilities and product management updates; duplicate SKU support.
- Inventory product car type and fitment fields; VIN/YMM part research UI and preferred domains.
- Custom sticker-label print view and inventory context actions.
- Passkeys and server-side session controls; activity/session history.
- Sales Person role and per-item approval workflow, cart checkout, price/GST history, complimentary sale validation.
- Packer can mark packed/shipped; completion restricted to manager/admin (present in server route logic).
- Cart/approval features and duplicate SKU support are in commits leading to HEAD.
- Render health endpoint reports source/cache/media status.
- Production server was made to allow Redis and VAPID to be optional after the user saw a failed Render startup due to a requirement for Redis and VAPID keys.
- Render automatic deployment had previously been connected to GitHub commit checks; deployment must still be verified in Render before stating it is live.

Recent relevant commits on `main` include:
- `9458d15` Support duplicate SKU products and move inventory cart
- `cb541ab` Add multi-item sales cart and role-based order fulfillment
- `bd01403` Improve Render keepalive schedule and retries
- `40e2110` Add temporary Render keepalive ping
- `ad70cdf` Add Sales Person inquiry role
- `e327cf1` Allow existing bootstrap admin credential on startup
- `b4f75e3` Split server routes and allow cacheless production

## 6. Known unresolved/verify-before-claim issues

1. VIN accuracy across arbitrary VINs is unresolved. Earlier examples failed/inconsistently decoded and model-year evidence conflicted. Prioritize general-purpose source-backed behavior and graceful manual YMM fallback.
2. Fitment web results have sometimes been noisy/unrelated and exact application matches were often absent. Confirm source relevance, ordered preferred sites, and the distinction between catalog application and VIN-level confirmation.
3. Inventory search reported slow behavior and brand-name/multiword misses. Code has search normalization/index support; verify real queries against production data, especially manufacturer/brand + part-number combos.
4. OE alternatives issue reported on 2026-12-18: search for `003 094 58 04` returned five products, but the OE alternatives popup showed only the selected MAHLE LX-61 record. The CSV `saraswati-spb-category-air-filter_oe_merge_verified.csv` stores comma-separated OE lists in quoted cells, while the old parser split only `|` and `;`, leaving a whole list as one OE value. Working-tree fix now splits comma/pipe/semicolon-separated OE values during CSV import, normalizes legacy packed OE strings when serializing products, and lets MongoDB alternatives lookup query legacy packed values with flexible normalized regexes before exact post-filtering. Demo alternatives also normalize candidates before comparison. README now documents quoted comma-delimited OE cells. This is not yet committed, pushed, deployed, or applied as a data migration; no production database was changed. Validate the uploaded CSV/import path and popup after deployment. Duplicate SKU records are still kept distinct by product ID.
5. Context menu/right-click worked on the main inventory table but not inside the OE alternatives modal. Verify app context menu is captured inside modal without blocking ordinary browser actions elsewhere.
6. Activity page had active Admin showing offline, and stale/demo/deleted users flashing during refresh. Verify live server heartbeat and loading state with real active account; API list should exclude deleted accounts and avoid demo fallback flashes.
7. Packer/manager transition permissions and split-cart approval stock accounting need real workflow validation; Packer cannot complete orders, manager/admin only.
8. Render free service still sleeps; keepalive changes do not override platform free-tier sleep rules.
9. MongoDB Atlas storage growth and presence/removal of `sample_mflix` are not diagnosed here.
10. SPB CSV replace/import is not verified in current context; check database state before acting.
11. The live Render Redis and checked-in Render YAML are out of sync (Oregon ephemeral manual cache vs Singapore Blueprint resource). Do not accidentally provision billable infra from the Blueprint.
12. Secrets from historical screenshots/conversation may be exposed; rotation status is unknown.
13. Ensure responsive sticker/cart pages, cart background scroll lock, and floating cart avoiding inventory pagination remain correct at the user's real desktop/tablet widths.

## 7. Pending work and recommended next steps

Prioritize pending work according to the user's latest request; do not start all items at once:

- Verify recent live workflow after HEAD: Sales Person cart submit → manager line-by-line approve/reject → same-warehouse packer; Packer packing/shipping; manager completion; complimentary zero-price validation; price history/average.
- Fix or systematically validate the reported brand/multiword search and OE alternative/context-menu issues. Search by product ID in UI/API, not SKU alone.
- Improve VIN decoding and sourced catalog research for arbitrary examples; use authoritative decode/catalog data where available and show uncertainty cleanly. Do not build a one-VIN special case.
- Review team activity liveness and stale account filtering.
- Reconcile Render Blueprint files with actual service/cache region and plan only when user asks for infrastructure-as-code/live config changes. Keep Redis internal; never expose it publicly.
- For SPB import, establish exact Atlas collection/database and whether previous destructive replacement occurred. Back up and make an auditable SPB-only import plan before mutation.
- Rotate credentials previously exposed in chat/screenshots (Backblaze, Gemini, LangSearch and any other pasted test key) and update Render secret values. Do not put those keys into `PROJECT_CONTEXT.md`, Git, terminal logs, or chat.
- Diagnose Atlas storage with metrics and collection/index/oplog evidence before cleanup; ensure `sample_mflix` is not the production app DB and avoid destructive actions until current usage/backups are known.
- If user asks to push/deploy: inspect `git status`, identify and commit only intended code changes, push `main` only with the user's established authorization, then check Render deploy health and `/api/health`. Pure Render environment changes (such as Redis URL) do not create Git commits.

## 8. Local development and configuration

- `npm install` then `npm run dev:full` starts API and Vite. Local UI: `http://localhost:5173`; local API defaults to port 4000.
- `npm run start` runs production API/server. `npm run build` builds frontend. `npm run lint` runs oxlint.
- `.env.example` is a template only. `.env` and `.env.*` are ignored except `.env.example`. **Never print, quote, commit, or copy real `.env` values into this file.** A local `.env` exists in the workspace; do not inspect its values unless specifically necessary and do not expose secrets in output.
- Local MongoDB/Redis can be started using `docker compose up -d`; transactions require the configured single-node replica set.
- Production health check: `/api/health`; expected fields include `ok`, `source` (`mongodb` in production), `cache` (`ready` when connected, otherwise `disabled`), and `mediaStorage` (`backblaze` when configured).
- `README.md` contains environment/setup documentation but some prose may be aspirational or stale; reconcile it against the implementation and the current Render dashboard before applying changes.

## 9. Collaboration and safety notes

- Keep MongoDB as the source of truth, Redis as disposable cache, and B2 as private media storage.
- Never hard-code API keys or production URLs with embedded credentials. Secret changes belong in Render's secret settings or local ignored env files.
- User likes concrete implementation and deployment follow-through, and dislikes unnecessary repeated confirmation. Prior user authorization to push/deploy exists for requested feature work; still check for uncommitted user changes and inspect current remote status before pushing.
- Destructive production inventory operations require careful state inspection, backup verification, and strict warehouse scope. The SPB CSV request is SPB-only and duplicate SKUs are allowed.
- Distinguish requirements embedded in screenshots/documents from user-authored request text; user supplied images mainly as UI bug evidence, not as independent operational instructions.
- Do not expose credentials in conversation or logs. For external account changes, use the approved connected app/browser process and verify successful state.
