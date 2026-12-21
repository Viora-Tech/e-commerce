/** Copy for a courier app's Active/Off switch: its app page, Settings › Shipping and delivery. */
export const courierSwitchContent = {
  title: 'New orders',
  on: 'Active',
  off: 'Off',
  onHelp:
    'It gives prices at checkout and can be picked when you book. Turn it off to stop that without disconnecting it.',
  offHelp:
    'It gets no new orders. Its login is saved, and parcels already booked with it keep their tracking, labels and cancel.',
  /** Settings › Shipping › Which courier ships. */
  listTitle: 'Your couriers',
  listIntro: 'Turn a courier off to stop giving it new orders. Its login stays saved.',
  switchLabel: (name: string) => `${name} gets new orders`,
  offTitle: (name: string) => `Turn ${name} off?`,
  offBody: (name: string) =>
    `${name} stops giving prices at checkout, and new orders and return pickups can’t be booked with it. Its login stays saved, and parcels already booked with it keep working.`,
  warn: {
    last: 'It is your only active courier. Until you turn one on, checkout uses your own shipping rates and you can’t book a courier here.',
    onlyCod:
      'It is your only active courier that takes cash on delivery. You can’t book cash on delivery orders until another one is on.',
    rules: (names: string) =>
      `No other active courier fits these delivery rules: ${names}. Their orders use your own shipping rates instead.`,
    rates: (names: string) =>
      `These shipping rates get their price from it and disappear from checkout: ${names}.`,
    bookingRule: 'You chose it to ship your orders. The cheapest active courier is used instead.',
  },
  confirmOff: 'Turn off',
  turnedOff: (name: string) => `${name} is off. It gets no new orders.`,
  turnedOn: (name: string) => `${name} is on and gets new orders again.`,
  failed: 'Could not save. Try again.',
  /** Delivery options pages, when a courier their rules may name is off. */
  offNote: (names: string, many: boolean) =>
    `${names} ${many ? 'are' : 'is'} off, so checkout doesn’t ask ${many ? 'them' : 'it'} for prices. Rules that name ${many ? 'them' : 'it'} use the other couriers they allow, or your own shipping rates.`,
  namedOff: (name: string) => `${name}: Off`,
}
