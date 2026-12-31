-- Days picked for one week only. Null means the week follows Settings. Unlike days, these
-- stay when a week goes back to review.
alter table public.week_states
  add column custom_days date[] check (cardinality(custom_days) > 0);
