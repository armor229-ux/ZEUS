-- Allow VidSrc as a Watch Party provider.
-- The party client (watchparty-providers.js) already offers VidSrc, but the
-- live party service rejects it until this migration is applied: both the
-- rooms table check and the create / set-provider functions list the allowed
-- providers explicitly. Apply this file in the Supabase SQL editor (or via
-- the Supabase CLI) — shipping it in the repo alone does not change the live
-- database. Until it is applied, creating or switching to a VidSrc room
-- fails with 'Invalid party details' / 'Invalid player selection', and the
-- client tells the host to use CineSrc or VidSpark instead.
-- VidSpark was already allowed; nothing about it changes here.

alter table public.zeus_party_rooms drop constraint zeus_party_rooms_provider_check;
alter table public.zeus_party_rooms add constraint zeus_party_rooms_provider_check
  check (provider in ('vidspark', 'cinesrc', 'bingeapi', 'vidora', 'vidsrc'));

create or replace function public.zeus_party_create(
  p_name text, p_provider text, p_media_type text, p_tmdb_id text,
  p_season integer, p_episode integer, p_title text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_code text;
  v_name text := left(trim(regexp_replace(coalesce(p_name, ''), '[[:cntrl:]]', '', 'g')), 32);
  v_title text := left(trim(regexp_replace(coalesce(p_title, ''), '[[:cntrl:]]', '', 'g')), 200);
begin
  if v_user is null then raise exception 'Sign in to create a party' using errcode = '42501'; end if;
  if v_name = '' or v_title = '' or p_provider is null or p_provider not in ('vidspark', 'cinesrc', 'bingeapi', 'vidora', 'vidsrc')
    or p_media_type is null or p_media_type not in ('movie', 'tv')
    or p_tmdb_id is null or p_tmdb_id !~ '^[0-9]{1,12}$'
    or p_season is null or p_season not between 1 and 999
    or p_episode is null or p_episode not between 1 and 9999 then
    raise exception 'Invalid party details' using errcode = '22023';
  end if;
  -- Lazy retention cleanup; an operator can also schedule the documented cleanup.
  delete from public.zeus_party_rooms where expires_at < clock_timestamp() - interval '12 hours';
  if (select count(*) from public.zeus_party_rooms
      where host_id = v_user and ended_at is null and expires_at > clock_timestamp()) >= 3 then
    raise exception 'End an existing party before creating another';
  end if;
  loop
    v_code := upper(encode(extensions.gen_random_bytes(10), 'hex'));
    begin
      insert into public.zeus_party_rooms(code, host_id, provider, media_type, tmdb_id, season, episode, title)
      values (v_code, v_user, p_provider, p_media_type, p_tmdb_id, p_season, p_episode, v_title);
      exit;
    exception when unique_violation then null;
    end;
  end loop;
  insert into public.zeus_party_members(room_code, user_id, display_name) values (v_code, v_user, v_name);
  return public.zeus_party_snapshot(v_code);
end;
$$;

create or replace function public.zeus_party_set_provider(p_code text, p_provider text, p_time double precision)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_code text := upper(replace(trim(coalesce(p_code, '')), '-', ''));
begin
  if p_provider is null or p_provider not in ('vidspark', 'cinesrc', 'bingeapi', 'vidora', 'vidsrc') or p_time is null or p_time < 0 or p_time > 86400 then
    raise exception 'Invalid player selection' using errcode = '22023';
  end if;
  update public.zeus_party_rooms r set provider = p_provider, position_seconds = p_time,
    playing = false, source_id = null, vidora_observed = false, state_updated_at = clock_timestamp(), revision = r.revision + 1
  where r.code = v_code and r.host_id = v_user and r.ended_at is null and r.expires_at > clock_timestamp()
    and exists (select 1 from public.zeus_party_members m where m.room_code = r.code and m.user_id = v_user);
  if not found then raise exception 'Only the host can change players' using errcode = '42501'; end if;
  perform public.zeus_party_notify(v_code);
end;
$$;

notify pgrst, 'reload schema';
