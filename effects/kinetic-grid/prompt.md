Build a full-screen mesh of fine lines that behaves like cloth: it is drawn in around the pointer, lags behind a fast hand, swings back, and a press sends a wave through it.

## Scene
- Dark page #101212 and light page #f6f8f7, following the system. Square cells of 64 on a wide window and 39 on a phone, with hairlines (16% white on dark, 15% dark green on light) and a small dot at each crossing.
- Near the pointer the lines brighten, then turn green: #74ea40 on dark, #2b8707 on light.
- In the middle a small line of text, the title "Loose Weave" with its second word in a thin green frame, two lines of text, and three buttons: "Send a wave", "Finer", "Looser". The mesh is quieter behind the words.
- Draw it all in one shader. For each pixel, work out which point of the flat mesh has come to lie there, and divide the distance to the nearest line by the local stretch, so lines stay equally thin when bent. Flat lines lie on whole pixels.

## Behavior
- The cloth is pulled in toward a point that follows the pointer on a spring, over a radius of about 1.15 cells. When that point is far behind, the cloth lets go.
- The pointer leaves a thin green trail that fades within 0.25 s.
- A press sends a ring to the farthest corner in 0.9 s, slowing down. It pushes the mesh out and lets it swing back once, lighting it on the way. Up to 8 at a time.
- "Finer" halves the cells over 420 ms. "Looser" makes the cloth give more and swing longer.

## Motion
- Cloth: spring 340/21 (stiffness/damping), pull 1.2. Looser: 130/8.5, pull 1.7.
- One second after opening, one slow curve of 2.4 s plays by itself, with one wave 1.9 s into it, unless someone is quicker.
- The app's code runs only when the pointer does something, and at rest nothing is drawn.

## Input and access
- A finger pulls the cloth and a tap sends a wave; a vertical swipe still scrolls the page. When a button takes keyboard focus the cloth comes to it, and "Send a wave" sends its wave from there.
- Reduced motion: no bending and no trail. The light fades in and out, and a wave is a glow where it was pressed.
