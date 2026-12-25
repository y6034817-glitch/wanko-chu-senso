// @ts-nocheck
import { createHandler } from '../_shared/handler.js';

const key = (json: string, legacy: string) => {
  const raw = Deno.env.get(json);
  return (raw && JSON.parse(raw).default) || Deno.env.get(legacy);
};

Deno.serve(createHandler({
  url: Deno.env.get('SUPABASE_URL'),
  secret: key('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY'),
  publishable: key('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY'),
}));
