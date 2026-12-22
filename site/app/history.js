// The phone's Back button for tabs and the winner screen. Sheets keep their own entry (sheet.js);
// this only changes history when none is open, and catches up once it has closed.
import { onSheetsChange, sheetsOpen } from './sheet.js';

/**
 * createHistory({onTab(tab), onWinnerBack()}) -> {setTab(tab), setWinner(open)}
 * Back from another tab goes to Tonight; Back on the winner screen closes it.
 */
export function createHistory({ onTab, onWinnerBack, history = globalThis.history, target = globalThis, later = (fn) => setTimeout(fn, 0) }) {
  let tab = 'tonight';
  let winner = false;
  let waiting = false; // for our own history.back()
  let dirty = false; // what is shown has moved on from the history

  history.replaceState({ tab }, '');

  function reconcile() {
    if (waiting || sheetsOpen()) return;
    const have = history.state;
    if (have?.sheet) return;
    const want = winner ? { tab, winner: true } : { tab };
    if (have?.winner && !want.winner) back();
    else if (want.winner && !have?.winner) history.pushState(want, '');
    else if (have?.tab !== tab) {
      if (!have) history.replaceState(want, '');
      else if (tab === 'tonight') back();
      else if (have.tab === 'tonight') history.pushState(want, '');
      else history.replaceState(want, '');
    }
    if (!waiting) dirty = false;
  }

  function back() {
    waiting = true;
    history.back();
  }

  // ours: this popstate answers our own back(). One that arrived before it, from a sheet's back(),
  // may only be handled after ours was asked for, and must not be taken for it.
  function popped(ours) {
    if (ours) {
      waiting = false;
      return reconcile();
    }
    if (waiting) return;
    const state = history.state;
    if (state?.sheet) return;
    // A new address typed in, or a change made while a sheet was on top: history follows the page.
    if (!state || dirty) return reconcile();
    if (winner && !state.winner) {
      winner = false;
      onWinnerBack();
    }
    if (state.tab !== tab) {
      tab = state.tab;
      onTab(tab);
    }
  }

  // sheet.js hears popstate too; let it finish first.
  target.addEventListener('popstate', () => {
    const ours = waiting;
    later(() => popped(ours));
  });
  onSheetsChange((count) => {
    if (!count) later(() => dirty && reconcile());
  });

  return {
    setTab(next) {
      if (next === tab) return;
      tab = next;
      dirty = true;
      reconcile();
    },
    setWinner(open) {
      if (open === winner) return;
      winner = open;
      dirty = true;
      // Deferred: a winner closed and opened again in one go keeps its entry.
      later(reconcile);
    },
  };
}
