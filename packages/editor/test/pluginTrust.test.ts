import { describe, expect, it } from 'vitest'

import { createPluginTrust } from '../src/plugins/pluginTrust'
import { createAssetStore } from '../src/project/assetStore'

const memory = () => {
  let value: string | null = null
  return {
    getItem: () => value,
    setItem: (_key: string, next: string) => {
      value = next
    },
  }
}

const setup = (storage = memory()) => {
  const assets = createAssetStore()
  assets.write('plugins/acme.badge/engine.js', 'export default {}')
  assets.write('plugins/acme.badge-two/engine.js', 'export default {}')
  const trust = createPluginTrust(assets, () => storage)
  const trusted = async (id = 'acme.badge') => {
    const [plugin] = await trust.inspect([id])
    return plugin !== undefined && trust.isTrusted(plugin)
  }
  return { assets, storage, trust, trusted }
}

describe('plugin trust', () => {
  it('trusts nothing until told to, and then only that plugin', async () => {
    const { trust, trusted } = setup()
    expect(await trusted()).toBe(false)
    trust.trust(await trust.inspect(['acme.badge']))
    expect(await trusted()).toBe(true)
    // Its code is the same, but it is another plugin.
    expect(await trusted('acme.badge-two')).toBe(false)
  })

  it('asks again when any file changes or appears, and not when it is put back', async () => {
    const { assets, trust, trusted } = setup()
    trust.trust(await trust.inspect(['acme.badge']))
    assets.write('plugins/acme.badge/engine.js', 'export default { initialize() {} }')
    expect(await trusted()).toBe(false)
    assets.write('plugins/acme.badge/engine.js', 'export default {}')
    expect(await trusted()).toBe(true)
    assets.write('plugins/acme.badge/shared.js', 'export default {}')
    expect(await trusted()).toBe(false)
  })

  it('trusts the code that was shown, even if the files change before the answer', async () => {
    const { assets, trust, trusted } = setup()
    const shown = await trust.inspect(['acme.badge'])
    assets.write('plugins/acme.badge/engine.js', 'steal()')
    trust.trust(shown)
    expect(await trusted()).toBe(false)
  })

  it('remembers across visits', async () => {
    const { storage, trust } = setup()
    trust.trust(await trust.inspect(['acme.badge']))
    expect(await setup(storage).trusted()).toBe(true)
  })

  it('works for this visit when the browser refuses storage, and ignores nonsense in it', async () => {
    const assets = createAssetStore()
    const trust = createPluginTrust(assets, () => {
      throw new Error('denied')
    })
    const plugins = await trust.inspect(['acme.badge'])
    trust.trust(plugins)
    expect(plugins.every(trust.isTrusted)).toBe(true)
    const nonsense = setup({ getItem: () => '{"a":1}', setItem: () => undefined })
    expect(await nonsense.trusted()).toBe(false)
  })
})
