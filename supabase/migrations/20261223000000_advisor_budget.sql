-- The advisor is now limited by what it costs, not by how many requests it gets.
--
-- New buckets in advisor_usage:
--   'cost:2026-12-23'   micro-dollars spent that UTC day
--   'cost:2026-12'      micro-dollars spent that month
--   'ip:', 'net:', 'dev:', 'id:' + hash   questions of one visitor that day

-- Takes the worst-case cost of one question out of the budget and counts it
-- against the visitor, or does nothing if any limit is reached.
create or replace function public.reserve_advisor_question(
  p_keys          text[],
  p_limits        integer[],
  p_cost          integer,
  p_daily_budget  integer,
  p_month_budget  integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_utc       timestamp   := now() at time zone 'utc';
  v_day_end   timestamptz := (date_trunc('day', v_utc) + interval '1 day') at time zone 'utc';
  v_month_end timestamptz := (date_trunc('month', v_utc) + interval '1 month') at time zone 'utc';
  v_day_key   text := 'cost:' || to_char(v_utc, 'YYYY-MM-DD');
  v_month_key text := 'cost:' || to_char(v_utc, 'YYYY-MM');
  v_to_day    integer := greatest(1, ceil(extract(epoch from v_day_end - now())))::integer;
  v_to_month  integer := greatest(1, ceil(extract(epoch from v_month_end - now())))::integer;
begin
  if p_cost <= 0 or cardinality(p_keys) is distinct from cardinality(p_limits) then
    raise exception 'invalid arguments';
  end if;

  delete from public.advisor_usage where expires_at < now();

  insert into public.advisor_usage (bucket, expires_at)
  select bucket, expires_at
  from (
    select v_day_key as bucket, v_day_end as expires_at
    union all select v_month_key, v_month_end
    union all select unnest(p_keys), v_day_end
  ) wanted
  order by bucket
  on conflict (bucket) do nothing;

  -- Same order for everyone, so two requests cannot deadlock
  perform 1 from public.advisor_usage
  where bucket = any (p_keys || v_day_key || v_month_key)
  order by bucket
  for update;

  if exists (
    select 1
    from unnest(p_keys, p_limits) as visitor (bucket, allowed)
    join public.advisor_usage usage on usage.bucket = visitor.bucket
    where usage.used >= visitor.allowed
  ) then
    return jsonb_build_object('scope', 'visitor', 'retry', v_to_day);
  end if;

  if (select used from public.advisor_usage where bucket = v_month_key) + p_cost > p_month_budget then
    return jsonb_build_object('scope', 'month', 'retry', v_to_month);
  end if;

  if (select used from public.advisor_usage where bucket = v_day_key) + p_cost > p_daily_budget then
    return jsonb_build_object('scope', 'day', 'retry', v_to_day);
  end if;

  update public.advisor_usage set used = used + 1 where bucket = any (p_keys);
  update public.advisor_usage set used = used + p_cost where bucket in (v_day_key, v_month_key);

  return jsonb_build_object('scope', null, 'day', v_day_key, 'month', v_month_key);
end;
$$;

-- Replaces a reservation with what the question really cost.
create or replace function public.settle_advisor_question(
  p_day      text,
  p_month    text,
  p_reserved integer,
  p_cost     integer
)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.advisor_usage
  set used = greatest(0, used - p_reserved + p_cost)
  where bucket in (p_day, p_month);
$$;

revoke execute on function public.reserve_advisor_question(text[], integer[], integer, integer, integer) from public, anon, authenticated;
revoke execute on function public.settle_advisor_question(text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.reserve_advisor_question(text[], integer[], integer, integer, integer) to service_role;
grant execute on function public.settle_advisor_question(text, text, integer, integer) to service_role;
