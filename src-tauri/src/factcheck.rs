//! Port of src/main/factcheck.ts.
use crate::llm::chat;
use crate::pet;
use crate::prompts::{persona_prompt, CORE_PROMPT, TRIAGE_PROMPT, VISION_PROMPT};
use crate::search::{search, SearchResult};
use crate::settings;
use crate::types::{Claims, Persona, Verdict};
use crate::verdict::{extract_json, parse_verdict, unsure};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};

fn msgs(system: &str, user: Value) -> Vec<Value> {
    vec![json!({ "role": "system", "content": system }), json!({ "role": "user", "content": user })]
}

/// Model errors are not swallowed in the TS either; here they become an unsure verdict so check_claim can't fail.
async fn judge(claim: &str, results: &[SearchResult], persona: &Persona) -> anyhow::Result<Verdict> {
    if results.is_empty() {
        return Ok(unsure(claim));
    }
    let listed: Vec<String> = results
        .iter()
        .enumerate()
        .map(|(i, r)| format!("{}. {}\nURL: {}\n{}", i + 1, r.title, r.url, r.snippet))
        .collect();
    let user = format!("CLAIM: {claim}\n\nSEARCH RESULTS:\n{}", listed.join("\n\n"));
    let urls: Vec<String> = results.iter().map(|r| r.url.clone()).collect();
    let system = format!("{CORE_PROMPT}{}", persona_prompt(persona));
    for _ in 0..2 {
        if let Some(v) = parse_verdict(&chat("factcheck", msgs(&system, json!(user)), true).await?, claim, &urls) {
            return Ok(v);
        }
    }
    Ok(unsure(claim))
}

/// Deviation note: the TS rejected on LLM errors (shown as an error bubble); PORT.md wants a plain Verdict,
/// so an LLM error becomes an unsure verdict whose summary is the error message.
/// Hides the status pill when dropped.
struct StatusGuard;
impl Drop for StatusGuard {
    fn drop(&mut self) {
        pet::status(None);
    }
}

fn or_error(claim: &str, r: anyhow::Result<Verdict>) -> Verdict {
    r.unwrap_or_else(|e| Verdict { summary: format!("{e:#}"), ..unsure(claim) })
}

pub async fn check_claim(claim: &str) -> Verdict {
    let short: String = claim.chars().take(60).collect();
    let ellipsis = if claim.chars().count() > 60 { "…" } else { "" };
    pet::status(Some(&format!("Searching the web for \"{short}{ellipsis}\"")));
    let results = search(claim).await.unwrap_or_default();
    pet::status(Some(&match results.len() {
        0 => "No sources found — weighing what I know…".to_string(),
        n => format!("Reading {n} source{} and weighing the evidence…", if n == 1 { "" } else { "s" }),
    }));
    let v = or_error(claim, judge(claim, &results, &settings::get().persona).await);
    pet::status(None);
    v
}

fn claims(text: &str) -> Vec<String> {
    extract_json(text)
        .and_then(|v| serde_json::from_value::<Claims>(v).ok())
        .map(|c| c.claims.iter().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()).collect())
        .unwrap_or_default()
}

/// Audio claim filter (task "triage").
pub async fn triage(text: &str) -> anyhow::Result<Vec<String>> {
    triage_task(text, "triage").await
}

/// Same with an explicit task: autopilot must call `triage_task(text, "autopilot")` (TS: triage(text, 'autopilot')).
pub async fn triage_task(text: &str, task: &str) -> anyhow::Result<Vec<String>> {
    Ok(claims(&chat(task, msgs(TRIAGE_PROMPT, json!(text)), true).await?))
}

pub async fn claims_from_image(png: &[u8]) -> anyhow::Result<Vec<String>> {
    pet::status(Some("Reading your snip…"));
    let _done = StatusGuard; // clears the pill even when the model call fails
    let data_url = format!("data:image/png;base64,{}", B64.encode(png));
    let user = json!([
        { "type": "text", "text": "Extract the checkable claims from this screenshot." },
        { "type": "image_url", "image_url": { "url": data_url } }
    ]);
    Ok(claims(&chat("vision", msgs(VISION_PROMPT, user), true).await?))
}

pub async fn preview_persona(p: Persona) -> Verdict {
    let claim = "The Great Wall of China is visible from space with the naked eye";
    let results = [SearchResult {
        title: "Great Wall - NASA".into(),
        url: "https://www.nasa.gov/image-article/great-wall/".into(),
        snippet: "Despite the myth, the Great Wall of China is generally not visible to the naked eye from low Earth orbit, and astronauts confirm it is very difficult to see.".into(),
    }];
    or_error(claim, judge(claim, &results, &p).await)
}

#[cfg(test)]
mod tests {
    use super::claims;

    #[test]
    fn claims_are_trimmed_and_empty_dropped() {
        assert_eq!(claims("ok: {\"claims\":[\" a \",\"\",\"b\"]}"), vec!["a", "b"]);
        assert!(claims("{\"claims\":\"x\"}").is_empty());
        assert!(claims("nothing").is_empty());
    }
}
