-- After fields-up.sql: the Reviews app with stars on cards and review photos off.
begin;
set local app.store_id = '01a291d0-7db4-7741-8351-91fff6736828';
update store set apps = jsonb_set(apps, '{settings,reviews}', '{"storefront": {"starsOnCards": false, "showPhotos": false}}') where id = '01a291d0-7db4-7741-8351-91fff6736828';
commit;
