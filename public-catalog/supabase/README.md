# Supabase for the public-catalog backend

The app reaches Supabase two ways: the `@supabase/supabase-js` client
(`src/lib/supabase.ts`) and a small REST helper for server-side writes
(`src/lib/supabaseRest.ts`). Both are optional at runtime — `/api/health` reports
`checks.dependencies.database` as `not-configured`, `unreachable` or `ok`.

## One-time setup

1. Create a project at [supabase.com](https://supabase.com) and note the project
   ref (the `abc…` part of `https://abc….supabase.co`).
2. Project Settings → API: copy **Project URL**, **anon public** and
   **service_role**. The service role key is server-only; never expose it to the
   browser and never commit it.
3. Apply the schema, in filename order:

   ```bash
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push
   ```

   Or paste each file from `supabase/migrations/` into the SQL editor in order:

   | File | What it adds |
   | --- | --- |
   | `001_initial_schema.sql` | `gallery_items`, `orders`, `order_items`, indexes |
   | `002_checkout_fulfillment_fields.sql` | fulfillment columns on orders |
   | `003_design_mockups.sql` | design mockups table |
   | `004_design_mockups_public_read.sql` | public read policy for mockups |
   | `005_user_social_destinations_and_poster_posts.sql` | social destinations + poster posts |
   | `006_harden_social_destinations_and_poster_posts_rls.sql` | RLS tightening |
   | `007_user_social_accounts.sql` | linked social accounts |
   | `008_gallery_visibility.sql` | gallery visibility flag |

4. Set the environment variables for the host you deploy on (see
   `../DEPLOYMENT.md` and `../.env.example`):

   ```
   NEXT_PUBLIC_SUPABASE_URL=
   NEXT_PUBLIC_SUPABASE_ANON_KEY=
   SUPABASE_SERVICE_ROLE_KEY=
   ```

5. Deploy, then check `GET /api/health`: `checks.dependencies.database.status`
   must be `ok`, and `checks.provider` should read `vercel` or `render`.

## Notes

- Row level security is enabled by the later migrations; the service role key
  bypasses it by design, which is why it must stay server-side.
- Auth redirect URLs live in Supabase → Authentication → URL configuration. Add
  `http://localhost:3001` for development and your production origin for deploys.
- `supabase/config.toml` is only for the CLI/local stack (`npx supabase start`).
