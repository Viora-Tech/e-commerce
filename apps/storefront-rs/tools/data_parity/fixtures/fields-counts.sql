-- Row counts and store.apps, to check fields-down.sql put everything back.
set app.store_id = '01a291d0-7db4-7741-8351-91fff6736828';
select 'metafield_definition', count(*) from metafield_definition union all
select 'metafield', count(*) from metafield union all
select 'metaobject_definition', count(*) from metaobject_definition union all
select 'metaobject', count(*) from metaobject union all
select 'review', count(*) from review union all
select 'review_media', count(*) from review_media union all
select 'media', count(*) from media union all
select 'store.apps', md5(apps::text)::text::bigint from store where false union all
select 'store.apps ' || apps::text, 0 from store;
