import { describe, expect, it } from 'vitest'
import { parseDDG } from './search'

const html = `
<div class="result results_links_deep result--ad">
  <a rel="nofollow" class="result__a" href="https://duckduckgo.com/y.js?ad_domain=x&amp;u3=foo">Buy stuff</a>
  <a class="result__snippet" href="#">An ad</a>
</div>
<div class="result results_links_deep web-result">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.nasa.gov%2Fwall%3Fa%3D1&amp;rut=abc">Great <b>Wall</b> &amp; space</a></h2>
  <a class="result__snippet" href="//duckduckgo.com/l/?uddg=x">It is <b>not</b> visible &quot;easily&quot;.</a>
</div>
<div class="result">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="https://en.wikipedia.org/wiki/Great_Wall">Wikipedia</a></h2>
</div>`

describe('parseDDG', () => {
  it('parses results, decodes redirects and entities, skips ads', () => {
    expect(parseDDG(html)).toEqual([
      { title: 'Great Wall & space', url: 'https://www.nasa.gov/wall?a=1', snippet: 'It is not visible "easily".' },
      { title: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Great_Wall', snippet: '' }
    ])
  })
  it('returns [] for no results', () => {
    expect(parseDDG('<html></html>')).toEqual([])
  })
})
