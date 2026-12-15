import { AxeBuilder } from '@axe-core/playwright'
export function audits(page, errors, flags = new Set(process.argv.slice(2))) {
  async function snap(id, width = 1440, height = 900) {
    await page.setViewportSize({ width, height })
    await page.evaluate(async () => {
      await document.fonts.ready
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    })
    const extent = await page.evaluate(() => document.documentElement.scrollWidth)
    console.log(id, extent)
    if (extent > width) errors.push(id + ' overflows by ' + (extent - width) + ' pixels')
    if (!flags.has('--no-screenshots')) {
      try {
        await page.screenshot({ path: 'results/' + id + '.png', fullPage: true })
      } catch (error) {
        errors.push(id + ' screenshot failed: ' + error.message)
      }
    }
  }
  async function axe(id) {
    if (flags.has('--no-axe')) return
    try {
      const items = (
        await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()
      ).violations
      if (items.length) errors.push(id + ' has axe violations: ' + items.map((i) => i.id).join(', '))
      console.log(
        'axe',
        id,
        JSON.stringify(items.map((v) => [v.id, v.nodes.slice(0, 2).map((n) => n.target)])),
      )
    } catch (error) {
      errors.push(id + ' axe failed: ' + error.message)
    }
  }
  return { snap, axe }
}
