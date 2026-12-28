Build an "Add money" screen for a wallet: type an amount, swipe the button, the screen melts into color, and a black leather card springs out with the money on it.

## Scene
- A dark phone screen, 390 points wide, text #f4f3f0, accent #b4b4ff. In a window wider than high the screen stands in a phone: a thin black body with the camera's island, a status bar and a home bar. A real phone on its side (under 480 high, over 2.1 times as wide) shows no body and has the keys beside the amount. From the top: title, a large amount (bold, 68), the balance after it, a one-row wheel of funding sources, a number pad, and a swipe button of 336 by 56 with a 48 knob.
- The card, 260 by 412 with corners of 15 on a phone, 300 by 476 with corners of 17 where the body is drawn: pebbled black leather with a metal chip and mark pressed into it, lit by one wide soft window and one small light. Draw it in a shader.
- Made-up money only.

## Behavior
- Typing: digits already there slide to their new places while new ones come in out of a blur. The amount stays centered on one line. At most $2,000 and two decimals.
- The source wheel turns by drag, scroll wheel or arrow keys, and is elastic past its ends.
- The knob follows the finger exactly. It completes past 88%, or past 45% with a fast flick; otherwise it springs back. With no amount or too little money it gives only 13%, then says why while the amount shakes.
- On the finished card, a finger or pointer tilts it by up to 0.2 rad and draws the light along. "Done" starts again.

## Motion
- Digits: spring 420/34 (stiffness/damping), in over 260 ms, out over 210 ms. Knob back: spring 260/24, with the finger's speed.
- All times count from a tenth of a second after the knob's arrival. The form blurs away in 500 ms. From 370 ms three soft discs (indigo, cream, coral) well up from the button over 520 ms and drift, with "PROCESSING DEPOSIT" in the middle and a small square blinking beside it.
- At 2.35 s they shoot to the top in 200 ms, accelerating, and leave a faint glow behind. Then the deposit is confirmed.
- At 3.4 s the card comes from scale 0.42, turned -10 degrees and blurred by 14: scale spring 270/19, turn 170/13.5, tilt 120/13, blur gone in 290 ms.
- The sum counts up over 770 ms, easing out, and at 4.4 s one band of light sweeps the card in 620 ms.

## Input and access
- Number keys, Backspace and Enter do everything. The source is an adjustable control, and each step is announced.
- Reduced motion: the screen darkens without a blur, the colors fade away instead of shooting up, the card fades in at rest, the sum is there at once.
