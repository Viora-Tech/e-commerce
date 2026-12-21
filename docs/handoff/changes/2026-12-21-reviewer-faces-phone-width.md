# Reviewer faces no longer widen the page on phones (21 Dec 2026)

Found on waimers.in right after the new theme was published: the home page scrolled about 3rem sideways on
phones. The hidden name tag of a face near the right edge (`REVIEWERS.tip`) stuck out of the page.
`REVIEWERS.row` and `.left` now clip sideways below `md`. Measured on the live page at phone width with the
same style applied by hand: page width back to the screen width. Not released.
