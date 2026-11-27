# Notes

## Approach

Consecutive frames look alike, so the original order is close to the shortest path
through all frames, with "distance" = how different two frames look.

1. **Features**: each PNG is box-averaged down to a 64x64 and an 8x8 RGB grid (coarse part
   weighted up); videos with more than 500 frames use 32x32 to stay fast. This is cheap,
   robust to noise, and works for any frame size.
2. **Distance matrix**: RMS difference between feature vectors, for all pairs. Squaring makes
   small localized changes (a moving object, a text counter) count more than a mean
   absolute difference does; that helped on near-static videos.
3. **Path**: nearest-neighbour from many start frames, then the best few are refined with
   2-opt and Or-opt (segments of 1-3 frames, optionally reversed). The path is *open*
   (free endpoints). There is a 25 s time budget for the local search.
4. **Direction**: a path has no direction, so I guess: if one end is clearly darker
   (fade in from black / fade out), the dark end goes first. Otherwise I keep what the
   solver gave.
5. Sanity check: output is always a permutation of the input frames.

## Results

- `examples/digits`: correct (1 to 5).
- Synthetic 300-frame video (moving ball, moving bar, slowly brightening background, salt
  noise, shuffled): 286/299 neighbouring pairs correct, ~1 s.
- ffmpeg `testsrc` (15 s, 150 frames, periodic pattern, tiny timer text): 125/149 correct,
  up from 108/149 with the first version (32x32 grid, mean absolute difference).
  Most remaining errors are two repeats of the pattern interleaved.
- Real phone video (11 s, 113 frames at 10 fps, 320x569), measured with the *first*
  version: 112/112 neighbouring pairs correct, but the whole order came out reversed
  (direction guess failed).
- ffmpeg `testsrc2` (1000 frames, fast periodic motion): only ~9% correct. Adjacent frames
  are not much closer than frames 100 apart, so pairwise distance can't tell them
  apart. It is an unrealistic stress test, but shows the limit.

## Where it still goes wrong

- **Direction** is the weakest part. Only the fade heuristic exists, so ~50% of videos
  without a fade may come out reversed.
- **Static or near-static stretches**: frames are almost identical, so their order inside
  the stretch is basically random.
- **Looping or back-and-forth motion** (pendulum, ping-pong): the same picture appears
  at several times, so the path can jump between them.
- **Scene cuts**: the path can enter a scene from the wrong end, or interleave similar scenes.
- **Fast motion**: neighbours can be less similar than frames that are further apart.
- **Downscaling** loses tiny details (small text, thin lines) that might help.
- Distance matrix is O(n^2) in memory and time; very long videos (several thousand
  frames) would need a nearest-neighbour index and a cheaper local search.

## Ideas for next steps

- Optical-flow / motion-consistency cost (third-order: frame i-1, i, i+1 should move
  smoothly), not just pairwise distance.
- Better direction cues (gravity-like motion, learned model, scene-change statistics).
- Split into scenes at big jumps, order each scene, then order scenes.
