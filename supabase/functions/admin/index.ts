// @ts-nocheck
import { createAdminHandler } from '../_shared/admin.js';

const raw = Deno.env.get('SUPABASE_SECRET_KEYS');
Deno.serve(createAdminHandler({
  url: Deno.env.get('SUPABASE_URL'),
  secret: (raw && JSON.parse(raw).default) || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
}));
