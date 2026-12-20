# Contracts: the switch, the team's alerts and erasure (20 Dec 2026)

The three open points of `2026-12-20-company-contracts.md`, as the owner chose them. Contracts stay
off for every store until someone turns them on. No migration.

- **Switch**: Customers › Companies has a Contracts card with one switch
  (`companyContracts.settings` / `updateSettings`, needs `settings.manage`). Turning it off asks
  first. Off deletes nothing: sent links answer 404 and contracts are hidden until it is on again.
- **Alerts**: signing writes `contract.signed`, asking for a change writes `contract.change_asked`
  (outbox, in the same transaction). Members who may read customers and have **Contracts** on in
  Account › Notifications get an email (`contracts/staff-alert.ts`, sent by the automations trigger
  job like the gateway alert, logged as `contract_update`) and a browser push. Owners start with
  email and push on, staff with push only. The row shows only while contracts are on. WhatsApp
  cannot carry it: there is no template (`NO_WHATSAPP_ALERTS`).
- **Erasure**: `contracts/erase.ts`, called by `anonymiseCustomer`. A signed contract keeps its
  text, the signer's name and the signature, and loses the email, internet address and device. An
  unsigned one goes back to a draft, its link stops and the messages written on it are erased.

Checked: 105 core tests (`contracts/aftermath.test.ts` is new), the API tests, and the switch, the
404 and the alert row in the local admin. Not checked: a real email or push arriving.

Still open with the CA: is a drawn signature enough, and the contract wording.
