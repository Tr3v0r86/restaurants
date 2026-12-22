// The top bar of the Plans and Been tabs: the title, and the two people who open Settings.
import * as P from '../parts.js';

export function peopleTopBar(ctx, title) {
  const state = () => ({ a: ctx.name('a'), b: ctx.name('b'), me: ctx.me() });
  const people = P.peopleButton({ ...state(), onClick: () => ctx.openSettings({}) });
  return { el: P.topBar({ title, people }), update: () => people.update(state()) };
}
