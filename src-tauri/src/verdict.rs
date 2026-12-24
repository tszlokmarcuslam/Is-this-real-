//! Port of src/shared/verdict.ts and src/shared/route.ts.
use crate::search::SearchResult;
use crate::types::{ollama_provider, Provider, Routes, Settings, Source, Verdict, VerdictKind};
use serde_json::Value;
use std::collections::BTreeSet;

/// Models often wrap JSON in prose or code fences: take the outermost {...}.
pub fn extract_json(text: &str) -> Option<Value> {
    let start = text.find('{')?;
    let end = text.rfind('}')?;
    if end <= start {
        return None;
    }
    serde_json::from_str(&text[start..=end]).ok()
}

pub fn unsure(claim: &str) -> Verdict {
    Verdict {
        verdict: VerdictKind::Unsure,
        claim: claim.into(),
        summary: "I am not sure, there are no reputable sources I can compare this to online.".into(),
        sources: vec![],
        basis: None,
    }
}

#[derive(serde::Deserialize)]
struct Reply {
    verdict: VerdictKind,
    #[serde(default)]
    summary: String,
    #[serde(default)]
    sources: Vec<Value>,
}

/// Parse a model verdict. It cites search results by number (1-based): less to write than URLs, and none can be invented.
pub fn parse_verdict(text: &str, claim: &str, results: &[SearchResult]) -> Option<Verdict> {
    let v: Reply = serde_json::from_value(extract_json(text)?).ok()?;
    let cited: BTreeSet<usize> = v.sources.iter().filter_map(|n| n.as_u64().or_else(|| n.as_str()?.trim().parse().ok())).map(|n| n as usize).collect();
    let sources: Vec<_> = cited
        .into_iter()
        .filter_map(|n| results.get(n.checked_sub(1)?))
        .map(|r| Source { title: r.title.clone(), url: r.url.clone() })
        .collect();
    // A true/false call with no real source is a hallucination risk.
    let verdict = if v.verdict != VerdictKind::Unsure && sources.is_empty() { VerdictKind::Unsure } else { v.verdict };
    Some(Verdict { verdict, claim: claim.into(), summary: v.summary, sources, basis: None })
}

/// route.ts resolveRoute: the routed provider, else Ollama with the task's default model.
pub fn resolve_route(s: &Settings, task: &str) -> (Provider, String) {
    let defaults = Routes::default();
    let default_model = defaults.get(task).map(|r| r.model.clone()).unwrap_or_default();
    let route = s.routes.get(task).or(defaults.get(task));
    if let Some(r) = route {
        if let Some(p) = s.providers.iter().find(|p| p.id == r.provider) {
            return (p.clone(), r.model.clone());
        }
    }
    let ollama = s.providers.iter().find(|p| p.id == "ollama").cloned().unwrap_or_else(ollama_provider);
    (ollama, default_model)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::types::Route;
    use serde_json::json;

    #[test]
    fn extract_json_wrapped_in_prose_and_fences() {
        assert_eq!(extract_json("Sure!\n```json\n{\"a\":{\"b\":1}}\n```"), Some(json!({"a": {"b": 1}})));
    }

    #[test]
    fn extract_json_garbage() {
        assert_eq!(extract_json("no json"), None);
        assert_eq!(extract_json("{broken"), None);
        assert_eq!(extract_json("} {"), None);
    }

    fn found() -> Vec<SearchResult> {
        ["a", "b"].map(|x| SearchResult { title: x.into(), url: format!("https://nasa.gov/{x}"), snippet: String::new() }).into()
    }

    #[test]
    fn cited_numbers_become_our_sources() {
        let v = parse_verdict(r#"{"verdict":"false","summary":"s","sources":[2,"1",2,0,9]}"#, "the claim", &found()).unwrap();
        assert_eq!((v.verdict, v.claim.as_str(), v.summary.as_str()), (VerdictKind::False, "the claim", "s"));
        assert_eq!(v.sources.iter().map(|s| s.url.as_str()).collect::<Vec<_>>(), ["https://nasa.gov/a", "https://nasa.gov/b"]);
    }

    #[test]
    fn downgrades_without_real_sources() {
        for sources in ["[]", "[7]", r#"[{"title":"X","url":"https://fake.com"}]"#] {
            let v = parse_verdict(&format!(r#"{{"verdict":"true","sources":{sources}}}"#), "c", &found()).unwrap();
            assert_eq!(v.verdict, VerdictKind::Unsure);
            assert!(v.sources.is_empty());
        }
    }

    #[test]
    fn invalid_verdict_is_none() {
        assert!(parse_verdict(r#"{"verdict":"maybe"}"#, "c", &[]).is_none());
        assert!(parse_verdict("nope", "c", &[]).is_none());
    }

    #[test]
    fn unsure_builds_unsure() {
        let v = unsure("c");
        assert_eq!((v.verdict, v.claim.as_str(), v.sources.len()), (VerdictKind::Unsure, "c", 0));
    }

    #[test]
    fn resolve_route_uses_routed_provider() {
        let openai = Provider { id: "openai".into(), name: "OpenAI".into(), base_url: "https://api.openai.com/v1".into(), has_key: None };
        let mut s = Settings::default();
        s.providers.push(openai.clone());
        s.routes.vision = Route { provider: "openai".into(), model: "gpt-4o".into() };
        assert_eq!(resolve_route(&s, "vision"), (openai, "gpt-4o".into()));
    }

    #[test]
    fn resolve_route_falls_back_to_ollama() {
        let mut s = Settings::default();
        s.routes.factcheck = Route { provider: "gone".into(), model: "gpt-4o".into() };
        assert_eq!(resolve_route(&s, "factcheck"), (ollama_provider(), "llama3.2:3b".into()));
    }
}
