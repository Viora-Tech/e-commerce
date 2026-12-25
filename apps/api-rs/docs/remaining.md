# Admin procedures still answered only by TS

Made 26 Dec 2026 from `appRouter` (1357 procedures) against the paths api-rs routes (`procs::PORTED`, `kit_routes*.rs` ROUTES and the `call` match arms): **588 not routed in Rust**. A routed procedure can still hand back for some inputs; those cases are in plan.md.

Kind: read / write / sensitive as the MCP action catalogue classifies them.

| Area | Count |
|---|---|
| gstInvoices | 37 |
| orders | 34 |
| inbox | 28 |
| account | 25 |
| store | 24 |
| cartUpsell | 22 |
| social | 22 |
| shopifyImport | 19 |
| payments | 18 |
| shipments | 18 |
| themes | 18 |
| aftercare | 15 |
| salesChannels | 14 |
| ai | 13 |
| billing | 12 |
| deliveryOptions | 11 |
| notifications | 11 |
| searchConsole | 11 |
| affiliates | 10 |
| marketing | 10 |
| mobileAuth | 10 |
| apps | 8 |
| staff | 8 |
| companyContracts | 7 |
| metaAds | 7 |
| pixels | 7 |
| platformApps | 7 |
| purchaseDocuments | 7 |
| catalogs | 6 |
| codRto | 6 |
| domains | 6 |
| loyalty | 6 |
| platform | 6 |
| reviews | 6 |
| companies | 5 |
| media | 5 |
| returns | 5 |
| search | 5 |
| apiAccess | 4 |
| customerAccounts | 4 |
| emi | 4 |
| meilisearch | 4 |
| onboarding | 4 |
| preorders | 4 |
| reauth | 4 |
| seo | 4 |
| shipping | 4 |
| shortLinks | 4 |
| storeData | 4 |
| automations | 3 |
| bugReports | 3 |
| customerPrivacy | 3 |
| customers | 3 |
| dashboard | 3 |
| documents | 3 |
| monthlyExpenses | 3 |
| purchaseCharges | 3 |
| approvals | 2 |
| claimMessages | 2 |
| devEmails | 2 |
| invitations | 2 |
| oauthConsent | 2 |
| products | 2 |
| purchaseOrders | 2 |
| quantityBreaks | 2 |
| umami | 2 |
| analytics | 1 |
| backInStock | 1 |
| checkoutSettings | 1 |
| giftCards | 1 |
| gstInvoicesProducts | 1 |
| honoPreview | 1 |
| me | 1 |
| metaobjects | 1 |
| navigation | 1 |
| profitCosts | 1 |
| redirects | 1 |
| serials | 1 |
| signInPage | 1 |

## account (25)

- `account.confirmEmailChange` — write
- `account.deleteAccount` — write
- `account.deletion` — write
- `account.leaveStore` — write
- `account.notifications` — write
- `account.profile` — write
- `account.pushDevices` — write
- `account.removeAvatar` — write
- `account.removePushDevice` — write
- `account.removePushDeviceById` — write
- `account.requestEmailChange` — write
- `account.revokeOtherSessions` — write
- `account.revokeSession` — write
- `account.savePushDevice` — write
- `account.security` — write
- `account.sendDeletionCode` — write
- `account.sendPushTest` — write
- `account.sessions` — write
- `account.setAvatar` — write
- `account.setSidebarPins` — write
- `account.sidebarPins` — write
- `account.stores` — write
- `account.storesWithApp` — write
- `account.updateNotifications` — write
- `account.updateProfile` — write

## affiliates (10)

- `affiliates.commissions.dueCount` — write
- `affiliates.ledgerCsv` — write
- `affiliates.payouts.candidates` — write
- `affiliates.payouts.exportCsv` — read
- `affiliates.payouts.tdsReport` — write
- `affiliates.portalDomain.connect` — write
- `affiliates.portalDomain.get` — read
- `affiliates.portalDomain.remove` — sensitive
- `affiliates.portalDomain.verify` — write
- `affiliates.trend` — write

## aftercare (15)

- `aftercare.answerBrandClaim` — write
- `aftercare.answerOffer` — write
- `aftercare.askBrandAgain` — write
- `aftercare.createClaim` — write
- `aftercare.createClaims` — write
- `aftercare.get` — read
- `aftercare.holdLonger` — write
- `aftercare.listBrandClaims` — read
- `aftercare.offer` — write
- `aftercare.repair` — write
- `aftercare.saveTest` — write
- `aftercare.sendBrandClaim` — write
- `aftercare.sendItemBack` — write
- `aftercare.sendNewItem` — write
- `aftercare.settleFee` — write

## ai (13)

- `ai.applyBulk` — write
- `ai.approveAction` — write
- `ai.assistant` — write
- `ai.bulkWrite` — write
- `ai.cancelAction` — write
- `ai.cancelBulk` — sensitive
- `ai.reviseAction` — write
- `ai.saveSettings` — write
- `ai.settings` — read
- `ai.status` — read
- `ai.suggestKeywords` — write
- `ai.undoAction` — write
- `ai.writeProduct` — write

## analytics (1)

- `analytics.checkoutDropOff` — write

## apiAccess (4)

- `apiAccess.createToken` — write
- `apiAccess.overview` — read
- `apiAccess.revoke` — write
- `apiAccess.saveSettings` — sensitive

## approvals (2)

- `approvals.mine` — write
- `approvals.waiting` — write

## apps (8)

- `apps.connectForm` — write
- `apps.disconnect` — sensitive
- `apps.install` — write
- `apps.list` — read
- `apps.orderStates` — read
- `apps.testConnection` — read
- `apps.uninstall` — sensitive
- `apps.uninstallMany` — sensitive

## automations (3)

- `automations.listManual` — read
- `automations.publish` — sensitive
- `automations.testRun` — read

## backInStock (1)

- `backInStock.signups.importRestockTags` — write

## billing (12)

- `billing.apps` — read
- `billing.autopay` — read
- `billing.buyApp` — sensitive
- `billing.buyCredits` — sensitive
- `billing.cancelAutopay` — sensitive
- `billing.choose` — sensitive
- `billing.keepPlan` — sensitive
- `billing.quote` — read
- `billing.startAutopay` — sensitive
- `billing.stopApp` — sensitive
- `billing.usageBillCsv` — sensitive
- `billing.view` — read

## bugReports (3)

- `bugReports.create` — write
- `bugReports.markSeen` — write
- `bugReports.unreadCount` — write

## cartUpsell (22)

- `cartUpsell.analyticsCsv` — write
- `cartUpsell.analyticsTopProducts` — write
- `cartUpsell.approveAllSuggestions` — write
- `cartUpsell.approveSuggestion` — write
- `cartUpsell.carts` — write
- `cartUpsell.discount` — write
- `cartUpsell.discounts` — write
- `cartUpsell.drawerColours` — write
- `cartUpsell.estimateSuggestions` — read
- `cartUpsell.getSuggestions` — read
- `cartUpsell.pickSuggestions` — write
- `cartUpsell.previewLink` — read
- `cartUpsell.previewProducts` — read
- `cartUpsell.publish` — sensitive
- `cartUpsell.saveDiscount` — sensitive
- `cartUpsell.saveSuggestion` — write
- `cartUpsell.startTest` — write
- `cartUpsell.state` — write
- `cartUpsell.stickyCart` — write
- `cartUpsell.stopSuggestions` — write
- `cartUpsell.themeLook` — write
- `cartUpsell.unpublish` — write

## catalogs (6)

- `catalogs.create` — write
- `catalogs.delete` — sensitive
- `catalogs.matchPriceCsv` — read
- `catalogs.productPrices` — write
- `catalogs.setProducts` — write
- `catalogs.update` — write

## checkoutSettings (1)

- `checkoutSettings.phoneCode` — write

## claimMessages (2)

- `claimMessages.markRead` — write
- `claimMessages.send` — write

## codRto (6)

- `codRto.markConfirmed` — write
- `codRto.orders` — write
- `codRto.rescore` — write
- `codRto.returnReasons` — write
- `codRto.scoreOpen` — write
- `codRto.settings.save` — write

## companies (5)

- `companies.addContact` — write
- `companies.create` — write
- `companies.delete` — sensitive
- `companies.removeContact` — sensitive
- `companies.update` — write

## companyContracts (7)

- `companyContracts.cancelLink` — sensitive
- `companyContracts.delete` — sensitive
- `companyContracts.pdf` — read
- `companyContracts.save` — write
- `companyContracts.send` — sensitive
- `companyContracts.setSigner` — write
- `companyContracts.updateSettings` — sensitive

## customerAccounts (4)

- `customerAccounts.get` — read
- `customerAccounts.removeApp` — sensitive
- `customerAccounts.save` — write
- `customerAccounts.saveApp` — write

## customerPrivacy (3)

- `customerPrivacy.emailSuppression` — write
- `customerPrivacy.export` — read
- `customerPrivacy.request` — write

## customers (3)

- `customers.sendEmail` — write
- `customers.signInAs` — write
- `customers.whatsappChat` — write

## dashboard (3)

- `dashboard.dismissCard` — write
- `dashboard.setTiles` — write
- `dashboard.setTodos` — write

## deliveryOptions (11)

- `deliveryOptions.addPreset` — write
- `deliveryOptions.collectionTwins` — write
- `deliveryOptions.deleteOption` — sensitive
- `deliveryOptions.deleteRouteSetting` — sensitive
- `deliveryOptions.deleteRule` — sensitive
- `deliveryOptions.option` — write
- `deliveryOptions.overview` — read
- `deliveryOptions.routeCatalogue` — write
- `deliveryOptions.ruleSuggestions` — write
- `deliveryOptions.status` — read
- `deliveryOptions.tryPin` — write

## devEmails (2)

- `devEmails.list` — read
- `devEmails.render` — write

## documents (3)

- `documents.reset` — write
- `documents.save` — write
- `documents.templates` — write

## domains (6)

- `domains.connect` — sensitive
- `domains.remove` — sensitive
- `domains.retryCertificate` — sensitive
- `domains.setPrimary` — sensitive
- `domains.setRedirect` — sensitive
- `domains.verify` — sensitive

## emi (4)

- `emi.offerCodes` — write
- `emi.settings.get` — read
- `emi.settings.save` — write
- `emi.tryVariant` — write

## giftCards (1)

- `giftCards.resend` — write

## gstInvoices (37)

- `gstInvoices.batch` — write
- `gstInvoices.bulkDownload` — read
- `gstInvoices.bulkEmail` — write
- `gstInvoices.bulkPrint` — write
- `gstInvoices.bulkRefreshGst` — write
- `gstInvoices.cancel` — sensitive
- `gstInvoices.challans.cancel` — sensitive
- `gstInvoices.challans.download` — read
- `gstInvoices.challans.make` — write
- `gstInvoices.creditNote` — write
- `gstInvoices.download` — read
- `gstInvoices.emailInvoice` — write
- `gstInvoices.emailTestCopy` — write
- `gstInvoices.forOrders` — write
- `gstInvoices.generate` — write
- `gstInvoices.getEdit` — read
- `gstInvoices.getVersionPdf` — read
- `gstInvoices.gstr1` — read
- `gstInvoices.issue` — write
- `gstInvoices.makeRecordedPdf` — write
- `gstInvoices.periods.setClosed` — write
- `gstInvoices.periods.setFiled` — write
- `gstInvoices.queue.add` — write
- `gstInvoices.queue.issue` — write
- `gstInvoices.queue.preview` — read
- `gstInvoices.queue.recordExternal` — write
- `gstInvoices.queue.recordExternalMany` — write
- `gstInvoices.queue.remove` — sensitive
- `gstInvoices.queue.undoExternal` — write
- `gstInvoices.recordedPdfCheck` — write
- `gstInvoices.refreshGst` — write
- `gstInvoices.regenerate` — write
- `gstInvoices.restore` — write
- `gstInvoices.returns.salesRegister` — read
- `gstInvoices.saveEdit` — write
- `gstInvoices.series.setNext` — write
- `gstInvoices.settings.save` — write

## gstInvoicesProducts (1)

- `gstInvoicesProducts.update` — write

## honoPreview (1)

- `honoPreview.token` — write

## inbox (28)

- `inbox.aiAvailable` — write
- `inbox.assign` — write
- `inbox.blocks.remove` — sensitive
- `inbox.get` — read
- `inbox.knowledge.bringOver` — write
- `inbox.knowledge.create` — write
- `inbox.knowledge.delete` — sensitive
- `inbox.knowledge.reorder` — write
- `inbox.knowledge.setPublished` — write
- `inbox.knowledge.update` — write
- `inbox.list` — read
- `inbox.markSeen` — write
- `inbox.panel` — read
- `inbox.quickReplies.create` — write
- `inbox.quickReplies.delete` — sensitive
- `inbox.quickReplies.reorder` — write
- `inbox.quickReplies.update` — write
- `inbox.send` — sensitive
- `inbox.setStatus` — write
- `inbox.settings.save` — write
- `inbox.streamAccess` — write
- `inbox.suggestReplies` — write
- `inbox.summarise` — write
- `inbox.takeOver` — write
- `inbox.training.choose` — write
- `inbox.training.scenario` — write
- `inbox.typing` — write
- `inbox.whatsappTemplates` — read

## invitations (2)

- `invitations.accept` — write
- `invitations.preview` — read

## loyalty (6)

- `loyalty.adjust` — sensitive
- `loyalty.emails` — write
- `loyalty.members.import` — sensitive
- `loyalty.members.resetAll` — sensitive
- `loyalty.redemptions.cancel` — sensitive
- `loyalty.redemptions.redeemFor` — sensitive

## marketing (10)

- `marketing.autopilot.plan` — write
- `marketing.campaignPerformance` — write
- `marketing.campaigns.audience` — read
- `marketing.campaigns.testSend` — write
- `marketing.campaigns.whatsappTemplates` — read
- `marketing.emailBrand` — read
- `marketing.emailTemplates.starters` — write
- `marketing.overview` — read
- `marketing.searchSummary` — read
- `marketing.setup` — read

## me (1)

- `me` — read

## media (5)

- `media.folders` — write
- `media.posterFor` — write
- `media.replaceFromUrl` — write
- `media.usedIn` — write
- `media.videoLink` — write

## meilisearch (4)

- `meilisearch.get` — read
- `meilisearch.reindex` — write
- `meilisearch.save` — write
- `meilisearch.test` — read

## metaAds (7)

- `metaAds.campaign` — write
- `metaAds.connect` — write
- `metaAds.disconnect` — sensitive
- `metaAds.pickAccount` — write
- `metaAds.report` — read
- `metaAds.state` — write
- `metaAds.syncNow` — write

## metaobjects (1)

- `metaobjects.variantMetafields` — write

## mobileAuth (10)

- `mobileAuth.pushSettings` — write
- `mobileAuth.refresh` — write
- `mobileAuth.registerPushToken` — write
- `mobileAuth.removePushToken` — write
- `mobileAuth.requestCode` — write
- `mobileAuth.savePushSettings` — write
- `mobileAuth.signOut` — write
- `mobileAuth.stores` — write
- `mobileAuth.switchStore` — write
- `mobileAuth.verifyCode` — write

## monthlyExpenses (3)

- `monthlyExpenses.create` — write
- `monthlyExpenses.delete` — sensitive
- `monthlyExpenses.update` — write

## navigation (1)

- `navigation.themePlacements` — write

## notifications (11)

- `notifications.branding` — write
- `notifications.checkSenderEmail` — read
- `notifications.emailSuppressions` — write
- `notifications.overview` — read
- `notifications.preview` — read
- `notifications.previewBranding` — read
- `notifications.previewDesign` — read
- `notifications.removeSenderEmail` — sensitive
- `notifications.sendTest` — write
- `notifications.senderEmail` — read
- `notifications.setSenderEmail` — write

## oauthConsent (2)

- `oauthConsent.decide` — write
- `oauthConsent.request` — write

## onboarding (4)

- `onboarding.create` — write
- `onboarding.joinWaitlist` — write
- `onboarding.slugAvailability` — write
- `onboarding.start` — write

## orders (34)

- `orders.cancel` — sensitive
- `orders.checkDraftDiscount` — read
- `orders.checkoutDropOff` — write
- `orders.convertDraft` — write
- `orders.deleteOrder` — sensitive
- `orders.deleteTestOrders` — sensitive
- `orders.draftMarket` — write
- `orders.edit` — write
- `orders.editPreview` — write
- `orders.fulfil` — write
- `orders.notePaymentReminderChat` — write
- `orders.previewMessage` — read
- `orders.previewRecovery` — read
- `orders.quoteDraftShipping` — read
- `orders.refundOptions` — sensitive
- `orders.replacement` — write
- `orders.replacementCandidates` — write
- `orders.requestBalance` — write
- `orders.requestOnlinePayment` — write
- `orders.resendConfirmation` — write
- `orders.resendConfirmationMany` — write
- `orders.reserveDraft` — write
- `orders.retryCourierPush` — write
- `orders.sameBoxChoices` — write
- `orders.sendInvoice` — write
- `orders.sendInvoices` — write
- `orders.sendOrderLink` — write
- `orders.sendPaymentLink` — write
- `orders.sendPaymentReminder` — write
- `orders.sendRecovery` — write
- `orders.sessions` — write
- `orders.takeOver` — write
- `orders.takeOverCheckoutDraft` — write
- `orders.whatsappChat` — write

## payments (18)

- `payments.connect` — sensitive
- `payments.fixWebhook` — sensitive
- `payments.gatewayAlerts` — sensitive
- `payments.razorpayOAuthComplete` — write
- `payments.razorpayOAuthStart` — write
- `payments.saveAdjustment` — sensitive
- `payments.saveCapture` — sensitive
- `payments.saveIntlBank` — sensitive
- `payments.saveManual` — sensitive
- `payments.saveMethodRules` — sensitive
- `payments.saveMethods` — sensitive
- `payments.saveRouting` — sensitive
- `payments.setActive` — sensitive
- `payments.setup` — read
- `payments.skipSetup` — sensitive
- `payments.switchMode` — sensitive
- `payments.testConnection` — read
- `payments.testOrderLink` — sensitive

## pixels (7)

- `pixels.clearToken` — write
- `pixels.create` — write
- `pixels.remove` — sensitive
- `pixels.sendTest` — write
- `pixels.setStatus` — write
- `pixels.setToken` — write
- `pixels.update` — write

## platform (6)

- `platform.audit.list` — read
- `platform.overview` — read
- `platform.stores.get` — read
- `platform.stores.list` — read
- `platform.users.list` — read
- `platform.whoami` — write

## platformApps (7)

- `platformApps.completeWhatsapp` — write
- `platformApps.disconnectWhatsapp` — sensitive
- `platformApps.submitWhatsappTemplates` — write
- `platformApps.whatsapp` — write
- `platformApps.whatsappMessages` — write
- `platformApps.whatsappSetup` — write
- `platformApps.whatsappTemplates` — read

## preorders (4)

- `preorders.campaigns.create` — write
- `preorders.campaigns.delete` — sensitive
- `preorders.campaigns.update` — write
- `preorders.campaigns.variants` — write

## products (2)

- `products.bulkEditSheet` — write
- `products.previewImport` — read

## profitCosts (1)

- `profitCosts.save` — write

## purchaseCharges (3)

- `purchaseCharges.add` — write
- `purchaseCharges.remove` — sensitive
- `purchaseCharges.update` — write

## purchaseDocuments (7)

- `purchaseDocuments.apply` — write
- `purchaseDocuments.delete` — sensitive
- `purchaseDocuments.download` — read
- `purchaseDocuments.read` — write
- `purchaseDocuments.reset` — write
- `purchaseDocuments.review` — read
- `purchaseDocuments.upload` — write

## purchaseOrders (2)

- `purchaseOrders.email` — write
- `purchaseOrders.pdf` — read

## quantityBreaks (2)

- `quantityBreaks.extraProducts` — write
- `quantityBreaks.testResults` — write

## reauth (4)

- `reauth.passkeyOptions` — write
- `reauth.sendOtp` — write
- `reauth.status` — read
- `reauth.verify` — write

## redirects (1)

- `redirects.brokenLinks` — write

## returns (5)

- `returns.approve` — write
- `returns.exchange` — write
- `returns.refund` — sensitive
- `returns.reship` — write
- `returns.storeCredit` — sensitive

## reviews (6)

- `reviews.ask` — write
- `reviews.askPastOrders` — write
- `reviews.judgeme.preview` — read
- `reviews.pastOrdersPreview` — write
- `reviews.qrLinks` — write
- `reviews.widgets` — write

## salesChannels (14)

- `salesChannels.agentic` — write
- `salesChannels.cancel` — sensitive
- `salesChannels.connect` — write
- `salesChannels.disconnect` — sensitive
- `salesChannels.knowledge` — write
- `salesChannels.knowledgePublish` — write
- `salesChannels.knowledgeSave` — write
- `salesChannels.knowledgeScan` — write
- `salesChannels.pause` — write
- `salesChannels.saveControls` — write
- `salesChannels.saveOpenAiFeed` — write
- `salesChannels.social` — read
- `salesChannels.syncNow` — write
- `salesChannels.testQuery` — write

## search (5)

- `search.boosts.setPins` — write
- `search.boosts.setRules` — write
- `search.filters.set` — write
- `search.recommendations.set` — write
- `search.synonyms.set` — write

## searchConsole (11)

- `searchConsole.chooseProperty` — write
- `searchConsole.connectComplete` — write
- `searchConsole.connectStart` — write
- `searchConsole.disconnect` — sensitive
- `searchConsole.product` — read
- `searchConsole.properties` — read
- `searchConsole.refresh` — write
- `searchConsole.report` — read
- `searchConsole.sitemaps` — read
- `searchConsole.submitSitemap` — write
- `searchConsole.view` — read

## seo (4)

- `seo.agentReadiness` — write
- `seo.assistant` — write
- `seo.assistantApply` — write
- `seo.assistantDraft` — write

## serials (1)

- `serials.printStickers` — write

## shipments (18)

- `shipments.bulkBook` — write
- `shipments.courierOverview` — write
- `shipments.courierPickupPlaces` — write
- `shipments.importCourierBill` — write
- `shipments.indiaPostLabel` — read
- `shipments.label` — read
- `shipments.labelSheet` — read
- `shipments.listNdrQueue` — read
- `shipments.listPickupOptions` — read
- `shipments.manifestSheet` — write
- `shipments.prepare` — write
- `shipments.productRecharges` — write
- `shipments.quote` — read
- `shipments.recordWalletBalance` — write
- `shipments.refreshWallet` — write
- `shipments.reship` — write
- `shipments.wallets` — read
- `shipments.weightDisputes` — write

## shipping (4)

- `shipping.freeAbove` — write
- `shipping.profiles.collectionProducts` — write
- `shipping.profiles.productEntries` — write
- `shipping.zones.couriers` — read

## shopifyImport (19)

- `shopifyImport.appInstall` — write
- `shopifyImport.claimAppInstall` — write
- `shopifyImport.completeAppInstall` — write
- `shopifyImport.connect` — write
- `shopifyImport.connection` — read
- `shopifyImport.createApiRun` — write
- `shopifyImport.createCsvRun` — write
- `shopifyImport.disconnect` — sensitive
- `shopifyImport.importRemaining` — write
- `shopifyImport.importSettings` — write
- `shopifyImport.importTraffic` — write
- `shopifyImport.preflight` — read
- `shopifyImport.retryRun` — write
- `shopifyImport.settingsPreview` — read
- `shopifyImport.start` — write
- `shopifyImport.startAppInstall` — write
- `shopifyImport.status` — read
- `shopifyImport.stop` — write
- `shopifyImport.testConnection` — read

## shortLinks (4)

- `shortLinks.create` — write
- `shortLinks.delete` — sensitive
- `shortLinks.trend` — write
- `shortLinks.update` — write

## signInPage (1)

- `signInPage.options` — write

## social (22)

- `social.accounts` — write
- `social.addXAssisted` — write
- `social.approvePost` — write
- `social.automations` — write
- `social.cancelPost` — sensitive
- `social.captionPreview` — write
- `social.connect` — write
- `social.connectInfo` — write
- `social.createPost` — write
- `social.deleteAutomation` — sensitive
- `social.disconnect` — sensitive
- `social.markPosted` — write
- `social.post` — write
- `social.postNow` — write
- `social.posts` — write
- `social.removeXKeys` — sensitive
- `social.retryTarget` — write
- `social.saveAutomation` — write
- `social.saveSettings` — write
- `social.saveXKeys` — write
- `social.settings` — read
- `social.updatePost` — write

## staff (8)

- `staff.cancelInvitation` — sensitive
- `staff.deleteRole` — sensitive
- `staff.invitations` — read
- `staff.removeMember` — sensitive
- `staff.resendInvitation` — sensitive
- `staff.saveRole` — sensitive
- `staff.saveRoleApprovals` — sensitive
- `staff.setMemberRole` — sensitive

## store (24)

- `store.courierStates` — write
- `store.estimateDelivery` — read
- `store.getStorage` — read
- `store.getTheme` — read
- `store.migrateStorage` — sensitive
- `store.serverConfig` — write
- `store.setCourierActive` — write
- `store.storageMigrationStatus` — read
- `store.testDecentroConnection` — read
- `store.testDelhiveryConnection` — read
- `store.testDhlExpressConnection` — write
- `store.testEkartConnection` — write
- `store.testFedexConnection` — write
- `store.testRapidshypConnection` — write
- `store.testShadowfaxConnection` — write
- `store.testShipglobalConnection` — write
- `store.testShiprocketConnection` — write
- `store.testShipwayConnection` — write
- `store.testStorageConnection` — read
- `store.testXpressbeesConnection` — write
- `store.updatePayments` — sensitive
- `store.updateStorage` — sensitive
- `store.verifyShipping` — write
- `store.verifyStorage` — write

## storeData (4)

- `storeData.deleteStore` — sensitive
- `storeData.downloadExport` — read
- `storeData.overview` — read
- `storeData.requestExport` — sensitive

## themes (18)

- `themes.checkNeeds` — read
- `themes.code.create` — write
- `themes.code.publish` — write
- `themes.code.publishAll` — write
- `themes.code.save` — write
- `themes.customSections.save` — write
- `themes.download` — read
- `themes.import.editor` — write
- `themes.import.head` — read
- `themes.import.render` — read
- `themes.import.saveSettings` — write
- `themes.import.shopify` — write
- `themes.lastSaved` — write
- `themes.list` — read
- `themes.proposeSection` — write
- `themes.shareToken` — read
- `themes.templates.get` — read
- `themes.templates.sources` — read

## umami (2)

- `umami.report` — read
- `umami.settings.createWebsite` — write
