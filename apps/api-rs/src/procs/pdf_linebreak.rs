//! Line breaking as @react-pdf/textkit 7.0.1 does it (`linebreaker`): a paragraph's words become
//! Knuth & Plass boxes, its spaces glue (stretch 1/2, shrink 1/3 of their width), a word run
//! straight into another run (no space between) a hyphen penalty (width 5, 600); `linebreak`
//! (Bram Stein's Knuth & Plass, demerits line 10 / flagged 100 / fitness 3000) at tolerance 4,
//! raised by 5 while it finds nothing and below 50, then `applyBestFit`. The words are split per
//! run of one face and one script (`wrapWords` after `preprocessRuns`), on runs of U+0020 only,
//! with no hyphenation (the invoices register `(word) => [word]`).
//!
//! Works on f64 like the JS. `breaks` returns the node index each line ends at (the start's 0
//! first, as `findBestBreakpoints` does).

#[derive(Clone, Copy, Debug)]
pub(super) enum K {
    /// A word: width, and the glyph range it covers.
    Box { w: f64, end: usize },
    /// Spaces: width, stretch, shrink, and the glyph index after them.
    Glue { w: f64, stretch: f64, shrink: f64, end: usize },
    /// A break between two words of different runs (a hyphen would be drawn there).
    Penalty { w: f64, penalty: f64, flagged: f64 },
}

const INF: f64 = 10000.0;

impl K {
    fn stretch(&self) -> Option<f64> {
        match self {
            K::Glue { stretch, .. } => Some(*stretch),
            _ => None,
        }
    }
    fn shrink(&self) -> Option<f64> {
        match self {
            K::Glue { shrink, .. } => Some(*shrink),
            _ => None,
        }
    }
    fn is_box(&self) -> bool {
        matches!(self, K::Box { .. })
    }
    fn forced(&self) -> bool {
        matches!(self, K::Penalty { penalty, .. } if *penalty == -INF)
    }
}

/// One syllable of `wrapWords`: a word or a run of spaces, its width and where it ends.
pub(super) struct Syl {
    pub space: bool,
    /// The syllable is exactly one space (`syllables[i + 1] !== ' '` decides the penalty).
    pub one_space: bool,
    pub w: f64,
    pub end: usize,
}

/// `getNodes`: boxes, glue and penalties, then the mandatory final glue and forced break.
pub(super) fn nodes(syls: &[Syl]) -> Vec<K> {
    let mut out = Vec::with_capacity(syls.len() * 2 + 2);
    for (i, s) in syls.iter().enumerate() {
        if s.space {
            out.push(K::Glue { w: s.w, stretch: s.w * 3.0 / 6.0, shrink: s.w * 3.0 / 9.0, end: s.end });
        } else {
            out.push(K::Box { w: s.w, end: s.end });
            if let Some(next) = syls.get(i + 1) {
                if !next.one_space {
                    out.push(K::Penalty { w: 5.0, penalty: 600.0, flagged: 1.0 });
                }
            }
        }
    }
    let end = syls.last().map_or(0, |s| s.end);
    out.push(K::Glue { w: 0.0, stretch: INF, shrink: 0.0, end });
    out.push(K::Penalty { w: 0.0, penalty: -INF, flagged: 1.0 });
    out
}

#[derive(Clone, Copy, Default)]
struct Sum {
    width: f64,
    stretch: f64,
    shrink: f64,
}

struct Bp {
    position: usize,
    demerits: f64,
    line: usize,
    fitness: usize,
    totals: Sum,
    previous: Option<usize>,
}

fn compute_cost(nodes: &[K], widths: &[f64], sum: &Sum, end: usize, active: &Bp, line: usize) -> f64 {
    let mut width = sum.width - active.totals.width;
    let len = if line < widths.len() { widths[line - 1] } else { widths[widths.len() - 1] };
    if let K::Penalty { w, .. } = nodes[end] {
        width += w;
    }
    if width < len {
        let stretch = sum.stretch - active.totals.stretch;
        return if stretch > 0.0 { (len - width) / stretch } else { INF };
    }
    if width > len {
        let shrink = sum.shrink - active.totals.shrink;
        return if shrink > 0.0 { (len - width) / shrink } else { INF };
    }
    0.0
}

fn compute_sum(nodes: &[K], sum: &Sum, from: usize) -> Sum {
    let mut r = *sum;
    for (i, n) in nodes.iter().enumerate().skip(from) {
        match n {
            K::Glue { w, stretch, shrink, .. } => {
                r.width += w;
                r.stretch += stretch;
                r.shrink += shrink;
            }
            K::Box { .. } => break,
            K::Penalty { .. } if n.forced() && i > from => break,
            K::Penalty { .. } => {}
        }
    }
    r
}

/// `linebreak(nodes, availableWidths, tolerance)`.
fn linebreak(nodes: &[K], widths: &[f64], tolerance: f64) -> Vec<usize> {
    let mut bps: Vec<Bp> = vec![Bp { position: 0, demerits: 0.0, line: 0, fitness: 0, totals: Sum::default(), previous: None }];
    let mut active: Vec<usize> = vec![0];
    let mut sum = Sum::default();
    let main = |index: usize, node: &K, sum: &Sum, bps: &mut Vec<Bp>, active: &mut Vec<usize>| {
        let mut ai = 0;
        while ai < active.len() {
            let mut cands: [(Option<usize>, f64); 4] = [(None, f64::INFINITY); 4];
            while ai < active.len() {
                let a = active[ai];
                let current_line = bps[a].line + 1;
                let ratio = compute_cost(nodes, widths, sum, index, &bps[a], current_line);
                let mut removed = false;
                if ratio < -1.0 || node.forced() {
                    active.remove(ai);
                    removed = true;
                }
                if (-1.0..=tolerance).contains(&ratio) {
                    let r = ratio.abs();
                    let badness = 100.0 * r * r * r;
                    let line_dem = 10.0 + badness;
                    let mut dem = line_dem * line_dem;
                    if let K::Penalty { penalty, flagged, .. } = node {
                        if *penalty >= 0.0 {
                            dem += penalty * penalty;
                        } else if *penalty != -INF {
                            dem -= penalty * penalty;
                        }
                        if let K::Penalty { flagged: f2, .. } = nodes[bps[a].position] {
                            dem += 100.0 * flagged * f2;
                        }
                    }
                    let class = if ratio < -0.5 {
                        0
                    } else if ratio <= 0.5 {
                        1
                    } else if ratio <= 1.0 {
                        2
                    } else {
                        3
                    };
                    if (class as i64 - bps[a].fitness as i64).abs() > 1 {
                        dem += 3000.0;
                    }
                    dem += bps[a].demerits;
                    if dem < cands[class].1 {
                        cands[class] = (Some(a), dem);
                    }
                }
                if !removed {
                    ai += 1;
                }
                if ai < active.len() && bps[active[ai]].line >= current_line && current_line < widths.len() {
                    break;
                }
            }
            let tmp = compute_sum(nodes, sum, index);
            for (class, (a, dem)) in cands.iter().enumerate() {
                let Some(a) = a else { continue };
                let id = bps.len();
                bps.push(Bp { position: index, demerits: *dem, line: bps[*a].line + 1, fitness: class, totals: tmp, previous: Some(*a) });
                if ai < active.len() {
                    active.insert(ai, id);
                    ai += 1;
                } else {
                    active.push(id);
                    ai = active.len();
                }
            }
        }
    };
    for (index, node) in nodes.iter().enumerate() {
        match node {
            K::Box { w, .. } => sum.width += w,
            K::Glue { w, stretch, shrink, .. } => {
                if index > 0 && nodes[index - 1].is_box() {
                    main(index, node, &sum, &mut bps, &mut active);
                }
                sum.width += w;
                sum.stretch += stretch;
                sum.shrink += shrink;
            }
            K::Penalty { penalty, .. } if *penalty != INF => main(index, node, &sum, &mut bps, &mut active),
            K::Penalty { .. } => {}
        }
    }
    // `findBestBreakpoints`.
    let mut best: Option<usize> = None;
    for &a in &active {
        if best.is_none_or(|b| bps[a].demerits < bps[b].demerits) {
            best = Some(a);
        }
    }
    let mut out = vec![];
    let mut cur = best;
    while let Some(c) = cur {
        out.push(bps[c].position);
        cur = bps[c].previous;
    }
    out.reverse();
    out
}

/// The node just before the next box after `start` (`skipPastGlueAndPenalty`).
fn skip_past(nodes: &[K], start: usize) -> &K {
    let mut j = start + 1;
    while j < nodes.len() && !nodes[j].is_box() {
        j += 1;
    }
    &nodes[j - 1]
}

fn next_breakpoint(sub: &[K], widths: &[f64], line: usize) -> Option<usize> {
    let mut position: Option<usize> = None;
    let mut min_bad = f64::INFINITY;
    let mut sum = Sum::default();
    let len = widths[line.min(widths.len() - 1)];
    let mut hyphen = 0.0;
    for (i, node) in sub.iter().enumerate() {
        match node {
            K::Box { w, .. } => sum.width += w,
            K::Glue { w, stretch, shrink, .. } => {
                sum.width += w;
                sum.stretch += stretch;
                sum.shrink += shrink;
            }
            K::Penalty { .. } => {}
        }
        hyphen = match skip_past(sub, i) {
            K::Penalty { w, .. } => *w,
            _ => 0.0,
        };
        if sum.width - sum.shrink + hyphen > len {
            if position.is_none() {
                let mut j = if i == 0 { i + 1 } else { i };
                while j < sub.len() && !sub[j].is_box() {
                    j += 1;
                }
                position = Some(j - 1);
            }
            break;
        }
        if !node.is_box() {
            let ratio = if sum.width < len {
                match node.stretch() {
                    Some(st) if st != 0.0 && sum.stretch - st > 0.0 => (len - sum.width) / sum.stretch,
                    _ => INF,
                }
            } else if sum.width > len {
                match node.shrink() {
                    Some(sh) if sh != 0.0 && sum.shrink - sh > 0.0 => (len - sum.width) / sum.shrink,
                    _ => INF,
                }
            } else {
                0.0
            };
            let penalty = match node {
                K::Penalty { penalty, .. } => *penalty,
                _ => 0.0,
            };
            let bad = 100.0 * ratio.abs().powi(3) + penalty;
            if min_bad >= bad {
                position = Some(i);
                min_bad = bad;
            }
        }
    }
    if sum.width - sum.shrink + hyphen > len { position } else { None }
}

/// `applyBestFit`.
fn best_fit(nodes: &[K], widths: &[f64]) -> Vec<usize> {
    let mut count = 0;
    let mut line = 0;
    let mut from = 0;
    let mut out = vec![0];
    while from < nodes.len() {
        match next_breakpoint(&nodes[from..], widths, line) {
            Some(b) => {
                count += b;
                out.push(count);
                from += b + 1;
                count += 1;
                line += 1;
            }
            None => break,
        }
    }
    out
}

/// `linebreaker`: the node indices each line breaks at (the final forced break left out).
pub(super) fn breaks(nodes: &[K], width: f64) -> Vec<usize> {
    // `availableWidths`: one rect, its width put in front again (no indent).
    let widths = [width, width];
    let mut tolerance = 4.0;
    let mut b = linebreak(nodes, &widths, tolerance);
    while b.is_empty() && tolerance < 50.0 {
        tolerance += 5.0;
        b = linebreak(nodes, &widths, tolerance);
    }
    if b.is_empty() || (b.len() == 1 && b[0] == 0) {
        b = best_fit(nodes, &widths);
    }
    b.into_iter().skip(1).filter(|&p| p != nodes.len() - 1).collect()
}

/// Where a line ending at break node `i` stops (a glyph index), and whether a hyphen is drawn.
pub(super) fn line_end(nodes: &[K], i: usize) -> (usize, bool) {
    match nodes[i] {
        K::Penalty { .. } => match i.checked_sub(1).map(|p| nodes[p]) {
            Some(K::Box { end, .. } | K::Glue { end, .. }) => (end, true),
            _ => (0, true),
        },
        K::Box { end, .. } | K::Glue { end, .. } => (end, false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn words(ws: &[f64], space: f64) -> Vec<Syl> {
        let mut out = vec![];
        let mut end = 0;
        for (i, w) in ws.iter().enumerate() {
            end += 1;
            out.push(Syl { space: false, one_space: false, w: *w, end });
            if i + 1 < ws.len() {
                end += 1;
                out.push(Syl { space: true, one_space: true, w: space, end });
            }
        }
        out
    }

    #[test]
    fn one_line_has_no_break() {
        let n = nodes(&words(&[10.0, 10.0, 10.0], 3.0));
        assert!(breaks(&n, 100.0).is_empty());
    }

    #[test]
    fn breaks_at_glue_and_balances_lines() {
        let n = nodes(&words(&[30.0; 10], 3.0));
        let b = breaks(&n, 100.0);
        assert!(!b.is_empty());
        assert!(b.iter().all(|&i| matches!(n[i], K::Glue { .. })));
    }

    #[test]
    fn a_word_wider_than_the_line_overflows_it() {
        let n = nodes(&words(&[10.0, 300.0, 10.0], 3.0));
        let b = breaks(&n, 100.0);
        assert!(!b.is_empty());
    }
}
