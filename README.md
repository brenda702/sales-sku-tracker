# Sales & SKU Tracker

Daily and monthly sales across Shopee, Lazada, TikTok Shop, Kala Health Shopify and Singapaw Shopify.
Next.js, Tailwind and Recharts on Vercel. Postgres, sign-in, storage and the sync function on Supabase.

## Where things are

| Path | What it is |
|---|---|
| `app/`, `components/` | Pages and shared interface |
| `lib/importers.ts` | Reads CSV and Excel exports from each platform |
| `supabase/migrations/` | Tables, access rules, calculations, hourly schedule |
| `supabase/functions/tracker-api/` | Server function: shop sign-in, order sync, adding people |
| `tests/` | Calculations, access rules, importers and connectors |

## Run it

```
npm install
cp .env.example .env.local   # Supabase URL and publishable key
npm run dev
npm test
```

`node tests/local-server.mjs` starts a local stand-in for Supabase with invented data (sign in as `admin@test.sg` / `password`).
Set `NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321` to use it.

## Rules the figures follow

- An order is platform + order ID, and counts once however many products it holds.
- Revenue is product price after seller discounts and refunds. Shipping, marketplace fees, marketplace-funded vouchers and Shopify GST are left out.
- Sales and their refunds belong to the Singapore date the order was placed.
- If a shop has order details for a day, daily totals for that shop and day are ignored.
- A daily SKU report cannot give total orders, so those days show n/a.

## Deploying changes

Pushing to `main` deploys the site. Changes under `supabase/` must be applied to the Supabase project separately.
Deploy `tracker-api` with JWT verification off, because it checks callers itself and receives sign-in callbacks from the platforms.
No shop keys belong in this repository. They are entered in the app and kept in Supabase Vault.
