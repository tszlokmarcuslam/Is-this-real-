//! Port of src/main/factcheck.ts.
use crate::calc;
use crate::llm::chat;
use crate::pet;
use crate::prompts::{persona_prompt, CORE_PROMPT, DIRECT_PROMPT, TRIAGE_PROMPT};
use crate::search::{search, SearchResult};
use crate::settings;
use crate::types::{Claims, Persona, Verdict, VerdictKind};
use crate::verdict::{extract_json, parse_verdict, unsure};
use serde_json::{json, Value};

pub(crate) fn msgs(system: &str, user: Value) -> Vec<Value> {
    vec![json!({ "role": "system", "content": system }), json!({ "role": "user", "content": user })]
}

/// The host name is all the judge needs to weigh a source.
fn site(url: &str) -> &str {
    url.split('/').nth(2).unwrap_or(url)
}

/// Model errors are not swallowed in the TS either; here they become an unsure verdict so check_claim can't fail.
async fn judge(claim: &str, results: &[SearchResult], persona: &Persona) -> anyhow::Result<Verdict> {
    if results.is_empty() {
        return Ok(unsure(claim));
    }
    let listed: Vec<String> = results
        .iter()
        .enumerate()
        .map(|(i, r)| format!("{}. {} ({})\n{}", i + 1, r.title, site(&r.url), r.snippet))
        .collect();
    let user = format!("CLAIM: {claim}\n\nSEARCH RESULTS:\n{}", listed.join("\n\n"));
    let system = judge_system(persona);
    for _ in 0..2 {
        if let Some(v) = parse_verdict(&chat("factcheck", msgs(&system, json!(user)), true).await?, claim, results) {
            return Ok(v);
        }
    }
    Ok(unsure(claim))
}

/// Deviation note: the TS rejected on LLM errors (shown as an error bubble); PORT.md wants a plain Verdict,
/// so an LLM error becomes an unsure verdict whose summary is the error message.
/// Hides the status pill when dropped.
pub(crate) struct StatusGuard;
impl Drop for StatusGuard {
    fn drop(&mut self) {
        pet::status(None);
    }
}

fn or_error(claim: &str, r: anyhow::Result<Verdict>) -> Verdict {
    r.unwrap_or_else(|e| Verdict { summary: format!("{e:#}"), ..unsure(claim) })
}

pub async fn check_claim(claim: &str) -> Verdict {
    if let Some(v) = calc::check(claim) {
        return v;
    }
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

fn judge_system(persona: &Persona) -> String {
    format!("{CORE_PROMPT}{}", persona_prompt(persona))
}

fn direct_system() -> String {
    format!("{DIRECT_PROMPT}{}", persona_prompt(&settings::get().persona))
}

/// Get both models ready while the user is still drawing the snip, the one that is needed first going first.
pub async fn warm_up() {
    crate::llm::warm("vision", msgs(&direct_system(), json!("hi"))).await;
    crate::llm::warm("factcheck", msgs(&judge_system(&settings::get().persona), json!("hi"))).await;
}

/// What the model should look at: the snip's text, or the picture itself when there is hardly any.
// shortcut: a captioned photo is judged on its caption alone, send both if that misses too much (image costs ~15 s on a CPU)
pub async fn read_snip(img: &image::RgbaImage) -> Value {
    pet::status(Some("Reading your snip…"));
    let _done = StatusGuard;
    let blocks = crate::ocr::blocks(img).await.unwrap_or_default();
    let text = blocks.iter().map(|b| b.text.as_str()).collect::<Vec<_>>().join("\n");
    if text.split_whitespace().count() >= 3 || calc::check(&text).is_some() {
        return json!(text.chars().take(2000).collect::<String>());
    }
    if blocks.is_empty() {
        if let Some(sum) = crate::ocr::lone_line(img).await.filter(|t| calc::check(t).is_some()) {
            return json!(sum);
        }
    }
    json!([
        { "type": "text", "text": "Check this image from my screen." },
        { "type": "image_url", "image_url": { "url": crate::capture::model_url(img) } }
    ])
}

#[derive(serde::Deserialize)]
struct Direct {
    claim: String,
    #[serde(default)]
    summary: String,
    verdict: VerdictKind,
    /// Missing means the model didn't say it was sure: search.
    #[serde(default = "yes")]
    search: bool,
}
fn yes() -> bool {
    true
}

impl Direct {
    /// The model's own answer, unless it wants a search or has no real answer.
    fn answer(&self) -> Option<Verdict> {
        let sure = !self.search && self.verdict != VerdictKind::Unsure && !self.summary.trim().is_empty();
        sure.then(|| Verdict {
            verdict: self.verdict,
            claim: self.claim.trim().into(),
            summary: self.summary.trim().into(),
            sources: vec![],
            basis: Some("model".into()),
        })
    }
}

/// `content` from read_snip. None if there is nothing to check in it.
pub async fn check_snip(content: Value) -> anyhow::Result<Option<Verdict>> {
    if let Some(v) = content.as_str().and_then(calc::check) {
        return Ok(Some(v));
    }
    let d = {
        pet::status(Some("Thinking…"));
        let _done = StatusGuard;
        let reply = chat("vision", msgs(&direct_system(), content), true).await?;
        extract_json(&reply).and_then(|v| serde_json::from_value::<Direct>(v).ok())
    };
    let Some(d) = d.filter(|d| !d.claim.trim().is_empty()) else { return Ok(None) };
    if let Some(v) = calc::check(d.claim.trim()) {
        return Ok(Some(v)); // a sum only the model could read: trust its reading, not its arithmetic
    }
    match d.answer() {
        Some(v) => Ok(Some(v)),
        None => Ok(Some(check_claim(d.claim.trim()).await)),
    }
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
    use super::*;

    #[test]
    fn claims_are_trimmed_and_empty_dropped() {
        assert_eq!(claims("ok: {\"claims\":[\" a \",\"\",\"b\"]}"), vec!["a", "b"]);
        assert!(claims("{\"claims\":\"x\"}").is_empty());
        assert!(claims("nothing").is_empty());
    }

    #[test]
    fn direct_answer_only_when_the_model_is_sure() {
        let d = |s: &str| serde_json::from_str::<Direct>(s).unwrap().answer();
        let v = d(r#"{"claim":"c","summary":"s","verdict":"false","search":false}"#).unwrap();
        assert_eq!((v.verdict, v.basis.as_deref()), (VerdictKind::False, Some("model")));
        assert!(d(r#"{"claim":"c","summary":"s","verdict":"true","search":true}"#).is_none());
        assert!(d(r#"{"claim":"c","summary":"s","verdict":"true"}"#).is_none());
        assert!(d(r#"{"claim":"c","summary":"s","verdict":"unsure","search":false}"#).is_none());
        assert!(d(r#"{"claim":"c","verdict":"true","search":false}"#).is_none());
    }

    /// Real OCR, model and search on image files: SAMPLES="a.png;b.png" cargo test real_snips -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn real_snips() {
        warm_up().await;
        for path in std::env::var("SAMPLES").unwrap().split(';') {
            let img = image::open(path).unwrap().to_rgba8();
            let t = std::time::Instant::now();
            let v = check_snip(read_snip(&img).await).await.unwrap();
            println!("CHECK {path} {:.1}s {v:?}", t.elapsed().as_secs_f32());
        }
    }
}
