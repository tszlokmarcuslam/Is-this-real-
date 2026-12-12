import type { SearchProvider } from '../shared/types'

export interface SearchResult {
  title: string
  url: string
  snippet: string
}

const MAX = 6
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36'

const text = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()

/** Parse DuckDuckGo's HTML results page. Pure, so it is unit-testable. */
export function parseDDG(html: string): SearchResult[] {
  const links = [...html.matchAll(/<a\b[^>]*class="result__a"[^>]*>([\s\S]*?)<\/a>/g)]
  const out: SearchResult[] = []
  links.forEach((m, i) => {
    let href = text(/href="([^"]*)"/.exec(m[0])?.[1] ?? '')
    if (href.includes('duckduckgo.com/y.js')) return // ad
    const uddg = /[?&]uddg=([^&]*)/.exec(href)?.[1]
    if (uddg) href = decodeURIComponent(uddg)
    if (!/^https?:\/\//.test(href)) return
    const rest = html.slice(m.index! + m[0].length, links[i + 1]?.index ?? html.length)
    const snippet = /class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div|td)>/.exec(rest)?.[1] ?? ''
    out.push({ title: text(m[1]), url: href, snippet: text(snippet) })
  })
  return out.slice(0, MAX)
}

async function query(provider: SearchProvider, q: string, key: (id: string) => string | undefined): Promise<SearchResult[]> {
  const signal = AbortSignal.timeout(10000)
  if (provider === 'tavily') {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key('tavily') ?? ''}` },
      body: JSON.stringify({ query: q, max_results: MAX })
    })
    const data = (await res.json()) as { results?: { title: string; url: string; content: string }[] }
    return (data.results ?? []).map((r) => ({ title: r.title, url: r.url, snippet: r.content }))
  }
  if (provider === 'brave') {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?count=${MAX}&q=${encodeURIComponent(q)}`, {
      signal,
      headers: { Accept: 'application/json', 'X-Subscription-Token': key('brave') ?? '' }
    })
    const data = (await res.json()) as { web?: { results?: { title: string; url: string; description: string }[] } }
    return (data.web?.results ?? []).map((r) => ({ title: text(r.title), url: r.url, snippet: text(r.description) }))
  }
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, { signal, headers: { 'User-Agent': UA } })
  return parseDDG(await res.text())
}

export async function search(q: string): Promise<SearchResult[]> {
  try {
    // Lazy import keeps this module (and parseDDG's tests) free of electron.
    const { getSettings, getKey } = await import('./settings')
    return (await query(getSettings().search.provider, q, getKey)).slice(0, MAX)
  } catch {
    return []
  }
}
