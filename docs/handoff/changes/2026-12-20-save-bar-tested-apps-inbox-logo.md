# Save bar after a description edit, tested apps, Inbox logo

- The product page kept "Unsaved changes" on screen (and asked before leaving) after saving an
  edited description. `jsonb` returns a document's fields in another order, so the editor and the
  form both read the saved text as a new edit. `richTextKey` (`@commerce/richtext`) compares
  documents whatever the field order; the editor and `snapshot` use it.
- "Untested" removed from Snapmint, COD & RTO, Delivery options, Inbox and Pixels
  (`tested: true`): the owner has tested them.
- Inbox shows its own logo in the sidebar's Sales channels, like the rows under Apps.
