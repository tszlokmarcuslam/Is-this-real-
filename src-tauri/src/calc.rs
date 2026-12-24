//! Sums are answered here, not by the model: instant, and small models get them wrong (17*23).
use crate::types::{Verdict, VerdictKind};

/// `text` as a sum ("1+1", "what is 12 x 12?", "17*23=391"), or None if it is anything else.
pub fn check(text: &str) -> Option<Verdict> {
    let claim = text.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut t = claim.to_lowercase().replace('?', "");
    let mut asked = false;
    for p in ["what is ", "what's ", "calculate ", "is "] {
        if let Some(rest) = t.strip_prefix(p) {
            t = rest.to_string();
            asked = true;
            break;
        }
    }
    let t = t.trim().replace(['×', 'x'], "*").replace('÷', "/").replace(['−', '–'], "-");
    let (lhs, rhs) = match t.split_once('=') {
        Some((l, r)) => (l.trim(), r.trim()),
        None => (t.as_str(), ""),
    };
    // "10/12", "555-1234" and "1920x1080" are dates, phone numbers and sizes unless written as a sum
    let sum = asked || t.contains('=') || lhs.contains('+') || [" - ", " / ", " * "].iter().any(|o| lhs.contains(o));
    if !sum || !lhs.trim_start_matches('-').contains(['+', '-', '*', '/', '^']) {
        return None;
    }
    let got = eval(lhs)?;
    let shown = show(got);
    let verdict = if rhs.is_empty() {
        VerdictKind::True
    } else {
        // "10/3 = 3.33" is right as rounded
        let decimals = rhs.split_once('.').map_or(0, |(_, d)| d.len());
        let tolerance = if decimals >= 2 { 0.5 * 10f64.powi(-(decimals as i32)) } else { 0.0 };
        if (got - eval(rhs)?).abs() <= tolerance + 1e-9 * got.abs().max(1.0) { VerdictKind::True } else { VerdictKind::False }
    };
    Some(Verdict { verdict, summary: format!("{lhs} = {shown}"), claim, sources: vec![], basis: Some("math".into()) })
}

fn show(n: f64) -> String {
    let s = format!("{n:.6}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn eval(s: &str) -> Option<f64> {
    let chars: Vec<char> = s.chars().collect();
    // a space or comma may only group digits ("1,000"), never join two numbers ("1 1")
    let mut c = Vec::new();
    for (i, &ch) in chars.iter().enumerate() {
        match ch {
            ' ' => {
                let prev = chars[..i].iter().rev().find(|c| **c != ' ');
                let next = chars[i..].iter().find(|c| **c != ' ');
                if prev.is_some_and(|c| c.is_ascii_digit()) && next.is_some_and(|c| c.is_ascii_digit()) {
                    return None;
                }
            }
            ',' if chars[i + 1..].iter().take_while(|c| c.is_ascii_digit()).count() == 3 => {}
            _ => c.push(ch),
        }
    }
    let mut p = Parser { c, i: 0, depth: 0 };
    let v = p.sum()?;
    (p.i == p.c.len() && v.is_finite()).then_some(v)
}

struct Parser {
    c: Vec<char>,
    i: usize,
    depth: u32,
}

impl Parser {
    fn eat(&mut self, ch: char) -> bool {
        let hit = self.c.get(self.i) == Some(&ch);
        self.i += hit as usize;
        hit
    }
    fn sum(&mut self) -> Option<f64> {
        let mut v = self.product()?;
        loop {
            if self.eat('+') {
                v += self.product()?;
            } else if self.eat('-') {
                v -= self.product()?;
            } else {
                return Some(v);
            }
        }
    }
    fn product(&mut self) -> Option<f64> {
        let mut v = self.signed()?;
        loop {
            if self.eat('*') {
                v *= self.signed()?;
            } else if self.eat('/') {
                v /= self.signed()?;
            } else {
                return Some(v);
            }
        }
    }
    /// -2^2 is -4, and powers group from the right.
    fn signed(&mut self) -> Option<f64> {
        self.depth += 1; // on-screen text is untrusted: a long run of '(' or '-' must not overflow the stack
        if self.depth > 50 {
            return None;
        }
        let v = if self.eat('-') {
            -self.signed()?
        } else {
            let base = self.atom()?;
            if self.eat('^') { base.powf(self.signed()?) } else { base }
        };
        self.depth -= 1;
        Some(v)
    }
    fn atom(&mut self) -> Option<f64> {
        if self.eat('(') {
            let v = self.sum()?;
            return self.eat(')').then_some(v);
        }
        let start = self.i;
        while self.c.get(self.i).is_some_and(|c| c.is_ascii_digit() || *c == '.') {
            self.i += 1;
        }
        self.c[start..self.i].iter().collect::<String>().parse().ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn answers_and_checks_sums() {
        for (text, want) in [
            ("1+1", "1+1 = 2"),
            ("What is 12 x 12?", "12 * 12 = 144"),
            ("2 + 3 * (4 - 1) = ?", "2 + 3 * (4 - 1) = 11"),
            ("17*23=391", "17*23 = 391"),
            ("10/3 = 3.33", "10/3 = 3.333333"),
            ("1,000 + 1 = 1,001", "1,000 + 1 = 1001"),
            ("-2^2 = -4", "-2^2 = -4"),
        ] {
            let v = check(text).unwrap_or_else(|| panic!("{text}"));
            assert_eq!((v.verdict, v.summary.as_str()), (VerdictKind::True, want), "{text}");
        }
        for text in ["1+1=3", "12 x 12 = 154", "5/2 = 3"] {
            assert_eq!(check(text).unwrap().verdict, VerdictKind::False, "{text}");
        }
    }

    #[test]
    fn leaves_everything_else_alone() {
        for text in ["10/12", "555-1234", "1920x1080", "2024-12-23", "1 1 + 2", "C++ is fast", "1/0 = 1", "E = mc^2", "is it 5", "+", "="] {
            assert!(check(text).is_none(), "{text}");
        }
        assert!(check(&format!("1+{}1", "(".repeat(100_000))).is_none());
    }
}
