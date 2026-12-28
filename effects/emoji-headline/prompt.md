Build a headline whose letters turn into small 3D emoji under the pointer, while the line makes room for them.

## Scene
- Light gray page (#efefef). One headline on two centered lines, "One app for / every screen", in a serif display face, near black (#171615), tracking -0.022em, line pitch 1.02em. Fit the size to the window, at most 190, so that the longer line still has room beside it for the emoji that are out.
- 24 glossy 3D emoji pictures (lemon, floppy disk, fire, globe, rocket, duck, die, headphones and the like), each with its own lean between -14 and 18 degrees and a soft wide shadow below it.

## Behavior
- A letter within 0.66em of the pointer turns into an emoji. It turns back once the pointer is over 1em away, so nothing flickers at the edge.
- The nearer the pointer, the larger the emoji: from 0.85 times the height of a capital at 1em away to 1.45 times right under the pointer.
- An emoji is wider than its letter. Lay the whole line out again, centered, and move its letters to their new places.
- A fast stroke also opens the letters it passed between two pointer events, at most four per line. Each stays at least 260 ms, so the stroke leaves a trail.
- Never show an emoji that is already out or was just seen.

## Motion
- Letter out, emoji in: opacity over 130 ms, linear. The letter shrinks to 0.5; the emoji grows from 0.4 on a spring (stiffness 520, damping 30).
- Letters moving along the line: spring (stiffness 430, damping 35).
- Back: 150 ms fades, 30 ms after the pointer has gone.
- One second after opening, a single slow pass runs over both lines by itself. The first touch of the pointer ends it.

## Input and access
- A finger works as the pointer. Arrow keys, Home and End go from letter to letter; Escape closes them all.
- Screen readers get one heading with the plain words.
- Reduced motion: plain fades, no springs, no lean, no opening pass, every emoji at 1.1.
