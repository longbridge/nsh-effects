Build a panel that shows a run of tests as it happens: segments fill file by file, a line draws how fast, three tests fail, an agent mends them, and only those run again.

## Scene
- One dark panel (#1f1f1f), 660 wide, small gray text, figures that keep their width. Green #29e463, red #ff4339.
- Head: an icon, the state ("Collecting tests", "Running tests", "Fixing 3 failing tests", "Rerunning 3 tests", "All tests passed"), a clock, and the counts of passed and failed.
- A plot 76 high of tests finished per second: a white line with a bright dot at its end, over a dithered dot fill.
- Six files as rows, 32 apart, 145 tests in all. Each test is a segment, 18 high with a pitch of 8.

## Behavior
- A waiting segment is dark gray under a slow band of light, a running one light gray, a finished one green. Three in the first file turn red and stand as red uprights in the plot.
- When the first run ends, the green dims and the plot narrows to make room for a card on its right, which stays: the file being mended, then the lines added and removed.
- Then only the three run again, in a stretch of their own at the end of the plot. They turn green, keep a thin red mark below them, and all the segments brighten to green again.
- Pointing at a segment tells its name, its state and how long it took; pointing at the plot tells the rate at that moment. Neither disturbs the run.

## Motion
- Everything is drawn from one value, the moment of the run. A single linear timing plays it in 12.1 s, collecting included, so any moment can be shown by setting that value.
- Moments, in seconds after 1.2 s of collecting: first run ends 5.58, file found 6.9, rerun 8.55, all passed 10.16. The panel's own clock counts the tests' time: 12.4 s for the first run, standing still while they are mended, and 0.9 s for the rerun.
- Segments turn green in about 200 ms. The plot makes room in 400 ms with a strong ease out.
- Words change letter by letter: shared letters slide to their new places, the others blur out and in. Digits roll.

## Input and access
- Arrow keys, Home and End walk over the segments and the plot, Escape leaves. Each state is announced.
- A button runs it again. Reduced motion: no pulses and no band of light, changes happen at once.
