//! Port of src/shared/verdict.ts and src/shared/route.ts.
use crate::types::{ollama_provider, Provider, Routes, Settings, Verdict, VerdictKind};
use serde_json::Value;
use std::collections::HashSet;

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
    }
}

/// Parse a model verdict, keeping only sources that came from our search results.
pub fn parse_verdict(text: &str, claim: &str, allowed_urls: &[String]) -> Option<Verdict> {
    let v: Verdict = serde_json::from_value(extract_json(text)?).ok()?;
    let allowed: HashSet<&str> = allowed_urls.iter().map(String::as_str).collect();
    let sources: Vec<_> = v.sources.into_iter().filter(|s| allowed.contains(s.url.as_str())).collect();
    // A true/false call with no real source is a hallucination risk.
    let verdict = if v.verdict != VerdictKind::Unsure && sources.is_empty() { VerdictKind::Unsure } else { v.verdict };
    let claim = if v.claim.trim().is_empty() { claim.to_string() } else { v.claim.trim().to_string() };
    Some(Verdict { verdict, claim, summary: v.summary, sources })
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
    use crate::types::{Route, Source};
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

    const OK: &str = "https://nasa.gov/a";

    #[test]
    fn keeps_allowed_sources_and_fills_empty_claim() {
        let text = json!({"verdict": "false", "claim": "", "summary": "s",
            "sources": [{"title": "N", "url": OK}, {"title": "X", "url": "https://fake.com"}]})
        .to_string();
        let v = parse_verdict(&text, "the claim", &[OK.into()]).unwrap();
        assert_eq!(
            v,
            Verdict {
                verdict: VerdictKind::False,
                claim: "the claim".into(),
                summary: "s".into(),
                sources: vec![Source { title: "N".into(), url: OK.into() }]
            }
        );
    }

    #[test]
    fn downgrades_without_allowed_sources() {
        let v = parse_verdict(r#"{"verdict":"true","sources":[{"title":"X","url":"https://fake.com"}]}"#, "c", &[OK.into()]).unwrap();
        assert_eq!(v.verdict, VerdictKind::Unsure);
        assert!(v.sources.is_empty());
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
