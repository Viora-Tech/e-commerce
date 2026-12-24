-- Row counts (and the campaign column of products), to check commerce-down.sql put everything back.
set app.store_id = '01a291d0-7db4-7741-8351-91fff6736828';
select 'preorder_campaign', count(*) from preorder_campaign union all
select 'product in a campaign', count(*) from product where preorder_campaign_id is not null union all
select 'product', count(*) from product union all
select 'discount', count(*) from discount union all
select 'quantity_break_deal', count(*) from quantity_break_deal union all
select 'cart', count(*) from cart union all
select 'cart_line', count(*) from cart_line union all
select 'customer', count(*) from customer union all
select 'customer_address', count(*) from customer_address union all
select 'customer_session', count(*) from customer_session union all
select 'order', count(*) from "order" union all
select 'order_line', count(*) from order_line union all
select 'shipment', count(*) from shipment union all
select 'product_recommendation', count(*) from product_recommendation union all
select 'product.updated_at max ' || max(updated_at)::text, 0 from product;
