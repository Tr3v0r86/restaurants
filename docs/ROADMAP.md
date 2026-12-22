# Left out, and why

## Out on purpose

| Not built | Why |
|---|---|
| Photos | needs file storage and makes the private data much heavier |
| Sorting by distance | shared Maps links carry no coordinates |
| Importing Google ratings | paid API |
| Push notifications | would need a server |
| More than two people | the whole design is for one couple: fork and spoon |
| Automatic booking | no common booking service to call; a saved link and phone number cover it |

## Known limits

- A change on the other phone appears within 30 seconds, or when the page comes back into view. There is no live connection.
- Saving needs a connection. There is no queue of changes made offline; typed text is kept.
- "Scores stay hidden until both are in" is a rule of the page, not of the data: both phones hold the whole list.
- At 200% text on a small phone the Tonight screen scrolls to reach Spin.
- The browser test runs in Chromium only. iPhone behaviour (installing, sharing, the on-screen keyboard) needs a check on a real phone.
- Landscape and large text are not part of the browser test.

## Known, rare

- One phone moves a plan to a later day while the other, not yet refreshed, answers "We went": the visit takes the new day. Its date can be edited.
- With browser storage blocked, a phone that was forgotten and then joined again in the same tab is disconnected by a reload.
