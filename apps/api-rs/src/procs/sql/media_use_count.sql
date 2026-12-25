((select count(*)::int from (
  select pm.product_id from product_media pm where pm.media_id = media.id
  union select v.product_id from variant v where v.media_id = media.id
  union select v.product_id from variant_media vm join variant v on v.id = vm.variant_id where vm.media_id = media.id
) p) + (select count(*)::int from collection c where c.image_media_id = media.id) + (select count(*)::int from unnest(
    array(select a.image_media_id from article a order by a.id),
    array(select coalesce(a.body::text, '') from article a order by a.id)
  ) as a(image_media_id, body)
  where a.image_media_id = media.id or position(media.url in a.body) > 0) + (select count(*)::int
  from unnest(array(select coalesce(pg.body::text, '') from page pg)) as pg(body)
  where position(media.url in pg.body) > 0) + (select count(distinct rm.review_id)::int from review_media rm where rm.media_id = media.id) + (case when media.url in (
  select (regexp_matches(src.v, 'https?://[^"''<>)\\[:space:]]+', 'g'))[1]
  from (
    select t.settings::text as v from theme t
    union all select tt.sections::text from theme_template tt
    union all select tf.body from theme_file tf where tf.encoding = 'utf8' and tf.path like '%.json'
  ) src
) then 1 else 0 end))
