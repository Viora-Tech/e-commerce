await (async () => {
  const reg = await load('@commerce/core/registries')
  const r = await load('../core/src/automations/registry')
  const cf = await load('../core/src/automations/condition-fields')
  const tp = await load('../core/src/automations/templates')
  const df = await load('../core/src/automations/definition')
  const pl = await load('../core/src/billing/plans')
  const plugins = reg.getRegistries().plugins
  const j = (x) => JSON.parse(JSON.stringify(x))
  const strip = ({ configSchema: _s, ...rest }) => j(rest)
  const cat = (installedPlugins, appInstalled) => r.pieceCatalogue({ installedPlugins, appInstalled })
  const base = { on: cat([], true), off: cat([], false) }
  const pluginFields = {}
  for (const p of plugins) for (const t of p.automations?.triggers ?? []) pluginFields[t.id] = (t.fields ?? []).map((f) => ({ path: f.path, labelKey: f.path, subject: 'none', type: f.type, ...(f.options ? { options: f.options } : {}) }))
  return {
    builtin: {
      on: { triggers: base.on.triggers.map(strip), actions: base.on.actions.map(strip) },
      off: { triggers: base.off.triggers.map(strip), actions: base.off.actions.map(strip) },
    },
    plugins: plugins.map((p) => {
      const c = cat([p], true)
      return {
        id: p.id,
        triggers: c.triggers.slice(base.on.triggers.length).map(strip),
        actions: c.actions.slice(base.on.actions.length).map(strip),
        templates: (p.automations?.templates ?? []).map((t) => ({ id: `${p.id}/${t.id}`, nameKey: null, descriptionKey: null, name: t.name.en, description: t.description.en, category: t.category, triggerType: String(t.definition.trigger?.type ?? ''), pluginId: p.id, available: true })),
      }
    }),
    fields: j([...cf.CONDITION_FIELDS]),
    pluginFields: j(pluginFields),
    templates: tp.BUILTIN_TEMPLATES.map((t) => ({ id: t.id, nameKey: t.nameKey, descriptionKey: t.descriptionKey, category: t.category, triggerType: t.definition.trigger.type, actionIds: df.actionIdsOf(t.definition) })),
    limits: Object.fromEntries(Object.entries(pl.PLANS).map(([k, v]) => [k, j(v.automations)])),
  }
})()
