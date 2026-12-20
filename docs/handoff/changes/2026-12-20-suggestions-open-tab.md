# Cart suggestions: pressing the open tab keeps the list

- Pressing the tab that was already open on the cart drawer's Suggestions page emptied the list:
  `handleTab` cleared the rows, but the tab and page did not change, so nothing loaded again.
  It now does nothing (`suggestions-list-card.tsx`).
