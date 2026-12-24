-- Removes every row commerce-up.sql added (ids start with 01a2f100-) and takes the three
-- products out of the test campaigns again.
begin;
set local app.store_id = '01a291d0-7db4-7741-8351-91fff6736828';
delete from product_recommendation where id::text like '01a2f100-%';
delete from shipment where id::text like '01a2f100-%';
delete from order_line where id::text like '01a2f100-%';
delete from "order" where id::text like '01a2f100-%';
delete from customer_session where id::text like '01a2f100-%';
delete from customer_address where id::text like '01a2f100-%';
delete from customer where id::text like '01a2f100-%';
delete from cart_line where cart_id::text like '01a2f100-%';
delete from cart where id::text like '01a2f100-%';
delete from quantity_break_deal where id::text like '01a2f100-%';
delete from discount where id::text like '01a2f100-%';
update product set preorder_campaign_id = null where preorder_campaign_id::text like '01a2f100-%';
delete from preorder_campaign where id::text like '01a2f100-%';
commit;
