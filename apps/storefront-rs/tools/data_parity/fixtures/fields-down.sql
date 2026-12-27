-- Removes every row fields-up.sql added (ids start with 01a2f000-) and puts store.apps back.
begin;
set local app.store_id = '01a291d0-7db4-7741-8351-91fff6736828';
delete from review_media where id::text like '01a2f000-%';
delete from review where id::text like '01a2f000-%';
delete from metafield where id::text like '01a2f000-%';
delete from metafield_definition where id::text like '01a2f000-%';
delete from metaobject where id::text like '01a2f000-%';
delete from metaobject_definition where id::text like '01a2f000-%';
delete from media where id::text like '01a2f000-%';
update store set apps = '{"settings": {"core": {"themePacks": ["zero-drift"]}}, "installed": ["gst-invoices", "quantity-breaks"]}'::jsonb
 where id = '01a291d0-7db4-7741-8351-91fff6736828';
commit;
