# Orders list: Archived and Test labels sit under the order number

The owner saw the "Archived" label of an archived order run over the customer's picture and name.
The Order column is 7% wide, and the label stood beside the number. The labels now go under the
number (`apps/admin/src/lib/order-columns.tsx`), and the column keeps at least 7rem.

Looked at on localhost: a test order, and an archived test order with both labels.
