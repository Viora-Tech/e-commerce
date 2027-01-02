// The root of a server-side package (`@commerce/core`, `@commerce/db`, ...) for the checkout
// page generator. The client tree reaches these only through shared lib files that also hold
// server code it never calls while drawing; anything called or read here throws, so a case that
// needed one fails loudly instead of drawing something else.
const stand = (name) =>
  new Proxy(function () {}, {
    apply() {
      throw new Error(`${name} called while drawing`)
    },
    construct() {
      throw new Error(`${name} constructed while drawing`)
    },
    get(_, k) {
      return k === 'then' ? undefined : stand(`${name}.${String(k)}`)
    },
  })
module.exports = new Proxy(
  {},
  {
    get(_, k) {
      if (k === '__esModule') return false
      if (k === 'then') return undefined
      return stand(String(k))
    },
  },
)
