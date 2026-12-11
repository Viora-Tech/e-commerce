-- WhatsApp coexistence (11 Dec 2026): a number that stays on the WhatsApp Business app asks Meta
-- for the app's contacts and chat history (`POST /{phone}/smb_app_data`) once, within 24 hours
-- of onboarding. The admin asks straight after Embedded Signup; this finds the stores whose ask
-- failed so the worker's sweep retries while the 24-hour window is open. The state lives in
-- platform_account.detail (coexistence, appSyncSince, contactsSync, historySync,
-- appSyncAttempts), so the only change is this function. Additive: no table or column changes.
CREATE OR REPLACE FUNCTION stores_with_whatsapp_app_sync_due() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT store_id FROM platform_account
  WHERE platform = 'whatsapp'
    AND detail->>'coexistence' = 'yes'
    AND CASE WHEN detail->>'appSyncSince' ~ '^\d{4}-\d{2}-\d{2}T'
      THEN (detail->>'appSyncSince')::timestamptz > now() - interval '24 hours'
      ELSE false END
    AND (detail->>'contactsSync' IN ('pending', 'failed') OR detail->>'historySync' IN ('pending', 'failed'));
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION stores_with_whatsapp_app_sync_due() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION stores_with_whatsapp_app_sync_due() TO app;
