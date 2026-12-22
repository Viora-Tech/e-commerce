# Smaller video copies for small frames

The "already lean" rule skipped a video when its bitrate was under a fixed bar set for 1080p
(2.5 Mbps landscape, 1.2 Mbps portrait). Waimers' four home page phone clips (1200x480 and
192x480, 26.5 MB together) passed it and phones downloaded the originals.

- `leanBpsFor` (packages/core/src/media/compact-video.ts) scales the bar by the frame's pixels
  (never above the old bar). Unknown height keeps the old bar.
- Migration 0319 (data only): videos of 4 MB or more marked "no copy" get `compact_size` NULL, so
  the worker's hourly video sweep looks at them once more under the new rule. Missing files keep
  their mark.
- Expected for Waimers: about 4 MB of phone clips instead of 26.5 MB, within a few hours of the
  release (one encode at a time on the worker).
