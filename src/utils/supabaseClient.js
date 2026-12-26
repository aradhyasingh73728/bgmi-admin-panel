import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = (process.env.REACT_APP_SUPABASE_URL || "").trim();
const SUPABASE_ANON_KEY = (process.env.REACT_APP_SUPABASE_ANON_KEY || "").trim();

export const isSupabaseConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

export const supabase = isSupabaseConfigured
  ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: false,
      },
    })
  : null;

/**
 * Subscribe to Postgres table changes only when Supabase client env vars are configured.
 * Falls back cleanly to a no-op when backend services own the Supabase connection.
 */
export const subscribeTableChanges = (table, onChange) => {
  if (!supabase || !table || typeof onChange !== "function") {
    return () => {};
  }

  const channel = supabase
    .channel(`crimson-admin-${table}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table },
      (payload) => {
        onChange(payload);
      }
    )
    .subscribe();

  return () => {
    supabase.removeChannel(channel).catch(() => {});
  };
};
