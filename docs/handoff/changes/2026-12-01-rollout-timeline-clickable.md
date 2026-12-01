# Rollout page: the timeline strip is clickable

Owner, 1 Dec 2026, on the new/edit rollout page: "we cannot interact with that".

`apps/admin/src/components/rollouts/rollout-timeline.tsx` now:
- sets the date by clicking a day (header number or its column): a Launch sets "Changes publish"
  to that day (keeps the picked time, else 09:00); an Event's first click sets the start (and
  clears the end), the next click on a later day sets the end (keeps its time, else 23:59);
- draws this rollout as a highlighted "This rollout" bar from the form's dates;
- links each other rollout's bar to its page;
- moves a week back or forward with the arrows either side;
- respects the existing locks (start fixed once started, end fixed once ended).

Copy: `form.timeline.hint / thisRollout / pick / earlier / later` in `data/rollouts.ts` + Hindi.
