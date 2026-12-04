-- migration-sequence: 60
-- Migration 2026-11-04: les créneaux d'un pôle masqués par un sous-pôle rangés dans « Général ».
--
-- WHY. A pole without sub-poles holds its créneaux itself. Once a first sub-pole was added to it,
-- no screen drew the pole's own créneaux any more: they and the people in them vanished from the
-- grid while staying placed, so they were not « disponibles » either (the developer, 2026-11-03).
-- Since 2026-11-04 `addPole` moves them into a sub-pole « Général » created at the same time
-- (`shelveOwnShifts`, tools/src/plan.ts). This does the same, once, for every pole already in
-- that state, so the base and the personal pages read like the tool.
--
-- WHAT CHANGES. Data only. For each pole that has sub-poles AND créneaux of its own: a sub-pole
-- « Général », key `<pole>--general` (`-2`, `-3`... if taken), placed straight after its parent,
-- starting values copied from the parent like `addPole`; the parent's créneaux move into it with
-- their keys, their people (assignment) and their Staff (organiser_shift), all of which point at
-- the shift's id and so follow it. Nobody changes créneau. Choices, refusals, imposed poles and
-- responsables stay on the parent, which covers its sub-poles. The plan's version is not raised:
-- a tab open from before reads the same state through `normalisePlan`, which applies the same
-- move on load (and to a version of the history restored).
--
-- APPLY AFTER 59. No function changes, min_plan_format unchanged. Ships with its deploy.
--
-- Idempotent: a second run finds no pole holding créneaux beside its sub-poles.

do $$
declare
  r      record;
  v_key  text;
  v_n    int;
  v_id   uuid;
begin
  for r in
    select p.*
    from pole p
    where exists (select 1 from pole c where c.parent_id = p.id)
      and exists (select 1 from shift s where s.pole_id = p.id)
    order by p.event_id, p.sort_order
  loop
    v_key := r.key || '--general';
    v_n := 2;
    while exists (select 1 from pole where event_id = r.event_id and key = v_key) loop
      v_key := r.key || '--general-' || v_n;
      v_n := v_n + 1;
    end loop;

    -- Room straight after the parent, so « Général » reads first among its sub-poles.
    update pole set sort_order = sort_order + 1
    where event_id = r.event_id and sort_order > r.sort_order;

    insert into pole (event_id, key, parent_id, name, sort_order, allow_all_debutants,
                      min_experienced, default_headcount, default_staff_headcount,
                      default_shift_hours)
    values (r.event_id, v_key, r.id, 'Général', r.sort_order + 1, r.allow_all_debutants,
            r.min_experienced, r.default_headcount, r.default_staff_headcount,
            case when r.default_shift_hours > 0 then r.default_shift_hours end)
    returning id into v_id;

    update shift set pole_id = v_id where pole_id = r.id;

    raise notice 'Pôle % (événement %): créneaux rangés dans %', r.key, r.event_id, v_key;
  end loop;
end
$$;
