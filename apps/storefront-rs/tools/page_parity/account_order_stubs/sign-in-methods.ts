// `lib/sign-in-methods` for the Profile page generator: passkeys and providers off (with any on,
// the Security card shows and Rust hands the page back).
export const storeSignIn = async () => ({
  methods: ['email'],
  checkout: 'guest',
  options: { codes: ['email'], social: [], oneTap: false, truecaller: false, magicLink: false, passkeys: false, rememberDevice: false },
  oneTapClientId: null,
})
