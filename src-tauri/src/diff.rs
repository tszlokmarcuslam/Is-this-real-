//! Port of src/shared/diff.ts.
use crate::types::{Rect, TextBlock};
use std::collections::HashSet;

fn norm(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Blocks not seen in the previous frame; `seen` is then replaced with this frame's texts. (TS default min_len: 40)
pub fn new_blocks(seen: &mut HashSet<String>, blocks: &[TextBlock], min_len: usize) -> Vec<TextBlock> {
    let fresh = blocks
        .iter()
        .filter(|b| {
            let t = norm(&b.text);
            t.chars().count() >= min_len && !seen.contains(&t)
        })
        .cloned()
        .collect();
    *seen = blocks.iter().map(|b| norm(&b.text)).collect();
    fresh
}

pub fn intersects(a: &Rect, b: &Rect) -> bool {
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
}

#[cfg(test)]
mod tests {
    use super::*;

    const BOX: Rect = Rect { x: 0.0, y: 0.0, width: 10.0, height: 10.0 };
    const LONG: &str = "The moon landing in 1969 was filmed in a studio by NASA.";
    fn b(text: &str) -> TextBlock {
        TextBlock { text: text.into(), rect: BOX }
    }

    #[test]
    fn returns_long_unseen_blocks_and_remembers_only_the_latest_frame() {
        let mut seen = HashSet::new();
        assert_eq!(new_blocks(&mut seen, &[b(LONG), b("short")], 40), vec![b(LONG)]);
        // same text with different case/whitespace counts as seen
        let shouty = format!("  {}", LONG.to_uppercase().replace(' ', "\n"));
        assert_eq!(new_blocks(&mut seen, &[b(&shouty)], 40), vec![]);
        assert_eq!(new_blocks(&mut seen, &[], 40), vec![]);
        // gone for a frame, so it is new again
        assert_eq!(new_blocks(&mut seen, &[b(LONG)], 40), vec![b(LONG)]);
    }

    #[test]
    fn honours_min_len() {
        assert_eq!(new_blocks(&mut HashSet::new(), &[b("short")], 3).len(), 1);
    }

    #[test]
    fn intersects_detects_overlap_and_treats_touching_edges_as_disjoint() {
        let r = |x, y, w, h| Rect { x, y, width: w, height: h };
        assert!(intersects(&BOX, &r(5.0, 5.0, 10.0, 10.0)));
        assert!(!intersects(&BOX, &r(10.0, 0.0, 5.0, 5.0)));
        assert!(!intersects(&BOX, &r(0.0, 20.0, 5.0, 5.0)));
    }
}
