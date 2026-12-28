Build a voice recorder made of one piece of clear liquid glass, in which light rises as loud as the voice.

## Scene
- A full-screen photograph of orange dunes under a deep blue evening sky. A glass pill of 358 by 108 lies over the horizon, with a line of white text above it.
- In the pill: a microphone, the time in large tabular figures, and a round button with a radius of 37 at the right, which is a drop of glass of its own.
- The glass is a shader that reads what is behind it. Its rim, 38 wide, bends the background inwards by up to 80, red a little less and blue a little more. Add a hair of light on the edge, a short soft shadow, and a calmer middle so that white text stays readable.

## Behavior
- Press the button to record: the red dot becomes a white square, the time runs, and the words appear above as they are said.
- Light wells up from the bottom of the glass with the voice: orange, rose, violet, then cyan from left to right.
- Press again and the note stays in the glass as 36 bars, white as far as it is played, with the time played and its length below them. The round button now plays and pauses, with the light a little lower than while recording; dragging over the bars scrubs, and a bin in place of the microphone deletes. For 6 seconds after that "Note deleted" and "Undo" stand in place of the words. Under half a second counts as nothing recorded.
- The glass is soft: it leans up to 4 points toward the pointer, bulges where it is pressed, and wobbles when the button is let go.
- Use a recorded sample for the level, one value every 60 ms, starting over at its end and without sound, and keep the microphone easy to plug in there.

## Motion
- Lean and bulge: spring 190/15 (stiffness/damping). The touch point follows with 520/38. Wobble: 260/11 with a starting velocity of 22.
- Light on in 420 ms and off in 320 ms, easing out. The bars stand up one after another on a spring of 210/26.
- Button: down 600/30, up 300/16.

## Input and access
- Real buttons and a real slider lie over the glass, with labels that say what they do now. Recording, its length and deletion are announced.
- Reduced motion: the light stays at an even level, and the glass does not lean or wobble. At rest nothing is drawn.
