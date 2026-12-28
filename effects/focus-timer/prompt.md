Build a focus timer: a ring of sixty dots counts an hour down round dot-matrix digits, and a finger on the ring sets the time.

## Scene
- A light clock app on a phone screen, paper #ececeb, ink #111111, with one accent, orange #ff5f1a. In a window wider than high the screen stands in a phone: a thin black body with the camera's island, a status bar and a home bar. A real phone on its side (under 480 high, over 2.1 times as wide) shows no body and has the buttons beside the dial.
- A white disc with a slightly sunken middle and a soft shadow. Sixty dots stand near its edge, every fifth larger. The hour runs clockwise from the top: first the pale dots of the minutes gone, then a large orange dot with a faint glow at the present, then the dark dots of the minutes left, up to the top again.
- In the middle, mm:ss in dot-matrix digits, 5 by 7 dots each, with the state above ("READY", "REMAINING", "PAUSED", "DONE", and "SET" while the ring is held) and the time it ends below.
- Round buttons under the dial: cancel, a larger orange one for play and pause, one minute more. A row of alarm cards and a black pill-shaped tab bar (world clock, alarms, timer, stopwatch) below.
- Draw disc, dots and digits in one shader, moved by animated values.

## Behavior
- It opens running, with 34:59 left of 35 minutes. Count to a moment in time, not in steps, so it is still right after sleep.
- Each second the present moves on by a sixtieth of a dot, only the digits that changed roll over, and a wave swells along the ring from the present to the top.
- Drag on the ring to set 1 to 60 whole minutes, fewer the further clockwise: the orange dot stays under the finger, the dots beside it rise, and it stops at the top instead of starting over. A mere touch changes nothing.
- Cancel turns into undo in the same place for 8 seconds. A menu chooses the session: Deep work 35, Reading 20, Long haul 50, Short break 5.

## Motion
- Digits: 240 ms, easing out, blurring a little on the way. Wave: 640 ms, accelerating.
- When the time is changed, the present goes to its new place on a spring of 260/21 (stiffness/damping). Grip on the ring: 420/36, let go: 300/30.
- Coming back to the timer from another tab builds the dial up: disc in 260 ms, pale dots round the ring in 360 ms, then digits in 340 ms and dark dots in 460 ms, and last the orange dot on a spring of 420/17.
- Between two seconds nothing is drawn.

## Input and access
- The ring is an adjustable control: arrows change it by a minute, Page Up and Page Down by five, Home and End go to 1 and 60, Space plays and pauses. Its value is read as it changes. Starting, pausing, cancelling, a time set on the ring and the end are announced.
- Reduced motion: values jump, with no wave and no build-up.
