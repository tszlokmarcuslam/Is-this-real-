//! Port of src/main/search.ts.
use crate::{llm::http, settings};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct SearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
}

/// Few, short results: the judge model reads all of them, and its prompt size is what makes a check slow.
const MAX: usize = 3;
const SNIPPET_CHARS: usize = 300;
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

fn re(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pat).unwrap())
}

fn text(html: &str) -> String {
    static TAG: OnceLock<Regex> = OnceLock::new();
    static WS: OnceLock<Regex> = OnceLock::new();
    let s = re(&TAG, r"<[^>]*>").replace_all(html, "");
    let s = s
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .replace("&amp;", "&");
    re(&WS, r"\s+").replace_all(&s, " ").trim().to_string()
}

/// Parse DuckDuckGo's HTML results page.
pub fn parse_ddg(html: &str) -> Vec<SearchResult> {
    static LINK: OnceLock<Regex> = OnceLock::new();
    static HREF: OnceLock<Regex> = OnceLock::new();
    static UDDG: OnceLock<Regex> = OnceLock::new();
    static HTTP: OnceLock<Regex> = OnceLock::new();
    static SNIP: OnceLock<Regex> = OnceLock::new();
    let links: Vec<_> = re(&LINK, r#"<a\b[^>]*class="result__a"[^>]*>([\s\S]*?)</a>"#).captures_iter(html).collect();
    let mut out = vec![];
    for (i, m) in links.iter().enumerate() {
        let whole = m.get(0).unwrap();
        let mut href = text(re(&HREF, r#"href="([^"]*)""#).captures(whole.as_str()).map_or("", |c| c.get(1).unwrap().as_str()));
        if href.contains("duckduckgo.com/y.js") {
            continue; // ad
        }
        if let Some(u) = re(&UDDG, r"[?&]uddg=([^&]*)").captures(&href) {
            match urlencoding::decode(&u[1]) {
                Ok(d) => href = d.into_owned(),
                Err(_) => continue,
            }
        }
        if !re(&HTTP, r"^https?://").is_match(&href) {
            continue;
        }
        let end = links.get(i + 1).map_or(html.len(), |n| n.get(0).unwrap().start());
        let rest = &html[whole.end()..end];
        let snippet = re(&SNIP, r#"class="result__snippet"[^>]*>([\s\S]*?)</(?:a|div|td)>"#)
            .captures(rest)
            .map_or(String::new(), |c| text(&c[1]));
        out.push(SearchResult { title: text(&m[1]), url: href, snippet });
    }
    out.truncate(MAX);
    out
}

fn results(arr: &Value, title: &str, url: &str, snippet: &str, clean: bool) -> Vec<SearchResult> {
    let f = |v: &Value, k: &str| {
        let s = v[k].as_str().unwrap_or("");
        if clean { text(s) } else { s.to_string() }
    };
    arr.as_array()
        .into_iter()
        .flatten()
        .map(|r| SearchResult { title: f(r, title), url: r[url].as_str().unwrap_or("").to_string(), snippet: f(r, snippet) })
        .collect()
}

async fn query(provider: &str, q: &str) -> anyhow::Result<Vec<SearchResult>> {
    let timeout = Duration::from_secs(10);
    let key = |id: &str| settings::get_key(id).unwrap_or_default();
    match provider {
        "tavily" => {
            let data: Value = http()
                .post("https://api.tavily.com/search")
                .timeout(timeout)
                .bearer_auth(key("tavily"))
                .json(&json!({ "query": q, "max_results": MAX }))
                .send()
                .await?
                .json()
                .await?;
            Ok(results(&data["results"], "title", "url", "content", false))
        }
        "brave" => {
            let url = format!("https://api.search.brave.com/res/v1/web/search?count={MAX}&q={}", urlencoding::encode(q));
            let data: Value = http()
                .get(url)
                .timeout(timeout)
                .header("Accept", "application/json")
                .header("X-Subscription-Token", key("brave"))
                .send()
                .await?
                .json()
                .await?;
            Ok(results(&data["web"]["results"], "title", "url", "description", true))
        }
        _ => {
            let url = format!("https://html.duckduckgo.com/html/?q={}", urlencoding::encode(q));
            let html = http().get(url).timeout(timeout).header("User-Agent", UA).send().await?.text().await?;
            Ok(parse_ddg(&html))
        }
    }
}

/// Never fails in practice: any provider error yields no results (as in the TS).
pub async fn search(q: &str) -> anyhow::Result<Vec<SearchResult>> {
    let mut r = query(&settings::get().search.provider, q).await.unwrap_or_default();
    r.truncate(MAX);
    for x in &mut r {
        if let Some((i, _)) = x.snippet.char_indices().nth(SNIPPET_CHARS) {
            x.snippet.truncate(i);
            x.snippet.push('…');
        }
    }
    Ok(r)
}

#[cfg(test)]
mod tests {
    use super::*;

    const HTML: &str = r##"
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
</div>"##;

    #[test]
    fn parses_results_decodes_redirects_and_entities_skips_ads() {
        let r = |t: &str, u: &str, s: &str| SearchResult { title: t.into(), url: u.into(), snippet: s.into() };
        assert_eq!(
            parse_ddg(HTML),
            vec![
                r("Great Wall & space", "https://www.nasa.gov/wall?a=1", "It is not visible \"easily\"."),
                r("Wikipedia", "https://en.wikipedia.org/wiki/Great_Wall", "")
            ]
        );
    }

    #[test]
    fn empty_page_gives_no_results() {
        assert!(parse_ddg("<html></html>").is_empty());
    }
}
