-- Rollback of 202612290001: restores 202610220001's body (no cancellation
-- guard). Re-opens item 199's contradiction: a trainer can confirm a
-- cancelled workshop again.
create or replace function app.rpc_confirm_session_attendance(
  p_session_id uuid,
  p_confirmed boolean
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid;
  v_session_date date;
  v_principal uuid;
  v_secundar uuid;
  v_is_principal boolean;
  v_is_secundar boolean;
  v_month_closed boolean;
begin
  select organization_id, session_date, trainer_principal_id, trainer_secundar_id
    into v_org, v_session_date, v_principal, v_secundar
  from public.sessions
  where id = p_session_id;

  if v_org is null then
    return 'not_found';
  end if;

  v_is_principal := (v_principal = app.current_user_id());
  v_is_secundar := (v_secundar = app.current_user_id());
  if not v_is_principal and not v_is_secundar then
    return 'not_assigned';
  end if;

  if not app.has_capability('mywork.*', v_org) then
    return 'not_assigned';
  end if;

  -- THE NEW GUARD. Setting only -- clearing a confirmation on a future
  -- workshop is always allowed, and is how a mistake gets repaired.
  if p_confirmed and v_session_date > current_date then
    return 'future_session';
  end if;

  select exists (
    select 1 from public.payroll_periods pp
    where pp.organization_id = v_org
      and pp.period = date_trunc('month', v_session_date::timestamptz)::date
      and pp.closed_at is not null
  ) into v_month_closed;

  if v_month_closed then
    return 'month_closed';
  end if;

  -- Exactly one of the two columns, chosen by which slot the CALLER holds --
  -- never both, never the caller's own non-slot, and there is no p_column
  -- parameter to ask with (item 91).
  if v_is_principal then
    update public.sessions
      set trainer_principal_confirmed_at = case when p_confirmed then now() else null end
      where id = p_session_id;
  else
    update public.sessions
      set trainer_secundar_confirmed_at = case when p_confirmed then now() else null end
      where id = p_session_id;
  end if;

  return 'ok';
end;
$$;
comment on function app.rpc_confirm_session_attendance(uuid, boolean) is
  'The trainer''s own confirmation that they taught a workshop. Writes exactly one of the two timestamp columns, chosen by which slot the CALLER holds (item 91 -- there is no column parameter to ask with). Returns: ok | not_found | not_assigned | future_session | month_closed. `future_session` is returned when p_confirmed is true and session_date > current_date: a confirmation is an assertion that a class was taught and nobody can make it in advance (202610200004''s own reasoning, enforced here rather than left as a comment). CLEARING a confirmation is never date-guarded -- "I did not teach this" is true about tomorrow by default, and that asymmetry is what lets a trainer repair their own mistake and what lets rows confirmed before this guard existed be cleaned up.';
