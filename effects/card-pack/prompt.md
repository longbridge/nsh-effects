Build a pack of football cards that is torn open along its top with a finger, and whose cards are then thrown off the stack one by one, down to a signed last one that stays in the hand.

## Scene
- A dark desk mat, seen from slightly above, with one warm lamp up and to the left. Everything shares that camera and that light: the pack, the torn strip, the cards and their shadows.
- The pack: metal foil printed with sharp shards of deep and bright blue, with crimped silver seals, soft folds and an embossed chrome word. Where it catches the lamp the light breaks into rose, gold, aqua and violet. Its proportions are 1 by 1.76, a sixth wider than a card, and it lies turned by -2.6 degrees.
- Five cards of 1 by 1.4: real photographs with invented players and clubs, statistics on the back. The last is a signed foil card, numbered 07/25.
- Draw each object in its own shader over a picture of its print. The cards really lie inside the pack: its back under them, its front over them, the strip on top.

## Behavior
- Drag across the top: the tear stays right under the finger, and torn film stays torn. Past 86%, or past 30% with a flick over 900 points a second, it opens; the rest tears on at the hand's speed.
- The strip falls beside the pack. The stack is pushed up in two shoves, and the empty pack is pulled away below.
- Throw the top card off in any direction, or press it. It leaves past 45% of its width, or with a flick over 480 points a second, and lands loosely on the mat.
- Pull a lower corner and the card rolls up like board.
- The last card is picked up by itself while the desk dims. Drag it to turn it over, or put it in a clear case. "Open another" lays down a new pack.

## Motion
- Only what is let go animates, always from the hand's speed. Card back to the stack: spring 210/30 (stiffness/damping). Thrown card: 74/19. Turning in the hand: 70/16.5.
- Strip: 620 ms fall. Shoves: 300 and 420 ms. Pack away: 760 ms.
- With one card left above the last, the camera comes in over 3.2 s, easing in and out.
- Once at the start, a fingertip shows how to tear, in 2.3 s.

## Input and access
- Buttons do every step for the keyboard and screen readers.
- Reduced motion: each step is a short crossfade, 120 to 240 ms.
