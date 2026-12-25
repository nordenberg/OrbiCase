-- Search (decision 2026-12-25, section 2: Postgres full text + pg_trgm, no separate engine).
--
-- Language: the 'simple' configuration (no stemming), the same for every language, with prefix
-- matching – "offert" finds "offerten", "Offerter". Titles also match anywhere in the word
-- through trigrams ("plan" finds "Projektplan"). Per-language stemming can be added later as
-- another column without changing the functions' callers.
--
-- What: case titles and descriptions, and posts in threads (current text; not old versions,
-- not deleted posts). Who sees what: exactly the read rules of cases and case_events.
--
-- The search functions are SECURITY DEFINER and apply those rules themselves – the same two
-- conditions as the RLS policies (has_case_access = a row in case_access; a private post only
-- for its author and those it was sent to). Under RLS, Postgres must check access on every post
-- of every case one can open before it may use the search index (measured: 3.7 s for someone
-- with 20 000 cases); applied here, the index goes first. 18_access_matrix.sql checks that every
-- person finds exactly what they can read, so the two can never drift apart.

create extension if not exists pg_trgm with schema extensions;

-- Plain text of a Tiptap document (every "text" node), for the description.
create function public.doc_plain_text(p_doc jsonb)
returns text language sql immutable parallel safe set search_path = public as $$
    select string_agg(t #>> '{}', ' ')
      from jsonb_array_elements(coalesce(jsonb_path_query_array(p_doc, 'strict $.**.text'), '[]')) t;
$$;

-- The searchable text is stored (generated columns, computed once on write): computing it per
-- row while searching was measured at 100–300 ms with 200 000 posts. The app never selects these
-- columns (useCase lists its columns; thread_page picks its own).
create function public.case_search_tsv(p_title text, p_description jsonb)
returns tsvector language sql immutable parallel safe set search_path = public as $$
    select setweight(to_tsvector('simple', coalesce(p_title, '')), 'A')
        || setweight(to_tsvector('simple', coalesce(doc_plain_text(p_description), '')), 'B');
$$;
create function public.event_search_tsv(p_text text)
returns tsvector language sql immutable parallel safe set search_path = public as $$
    select to_tsvector('simple', coalesce(p_text, ''));
$$;

alter table public.cases
    add column search_tsv tsvector generated always as (public.case_search_tsv(title, description_json)) stored;
alter table public.case_events
    add column search_tsv tsvector generated always as (public.event_search_tsv(content_text)) stored;

create index idx_cases_search on public.cases using gin (search_tsv);
create index idx_cases_title_trgm on public.cases using gin (lower(title) extensions.gin_trgm_ops);
create index idx_case_events_search on public.case_events using gin (search_tsv)
    where deleted_at is null and event_type in ('message', 'email_in');

-- What was typed → a prefix query on every word, all required: "off  plan!" → 'off':* & 'plan':*.
-- The words come from the same parser as the documents, so letters like å/ä/ö behave the same.
-- Null when nothing searchable remains (or only one letter).
create function public.search_query(p_q text)
returns tsquery language sql immutable parallel safe set search_path = public as $$
    select case when length(string_agg(lexeme, '')) >= 2
                then to_tsquery('simple', string_agg(quote_literal(lexeme) || ':*', ' & '))
           end
      from unnest(to_tsvector('simple', left(coalesce(p_q, ''), 200)));
$$;

-- PL/pgSQL so that the query is built once per search, not per row (as SQL functions with
-- SET search_path they are neither inlined nor folded – measured).

-- Cases: title or description. Title hits first, then relevance, then the latest activity.
create function public.search_cases(p_q text, p_limit int default 20)
returns table (id uuid, title text, status text, kind text, parent_case_id uuid, root_case_id uuid,
               due_date date, title_hit boolean, rank real)
language plpgsql stable security definer set search_path = public as $fn$
declare
    me uuid := (select auth.uid());
    tsq tsquery := search_query(p_q);
    -- for "anywhere in the title" (LIKE), without LIKE's own wildcards; from 3 letters
    raw text := replace(replace(lower(btrim(coalesce(p_q, ''))), '%', ''), '_', '');
    pat text := case when length(raw) >= 3 then '%' || raw || '%' end;
begin
    if tsq is null or me is null then
        return;
    end if;
    return query
    select c.id, c.title, c.status::text, c.kind::text, c.parent_case_id, c.root_case_id, c.due_date,
           to_tsvector('simple', c.title) @@ tsq or coalesce(lower(c.title) like pat, false),
           ts_rank(c.search_tsv, tsq)
      from cases c
     where (c.search_tsv @@ tsq or lower(c.title) like pat)
       and exists (select 1 from case_access a where a.user_id = me and a.case_id = c.id)  -- = RLS on cases
     order by 8 desc, 9 desc, c.updated_at desc, c.id
     limit least(greatest(coalesce(p_limit, 20), 1), 100);
end $fn$;

-- Posts (and replies) in threads, newest first.
create function public.search_posts(p_q text, p_limit int default 30)
returns table (event_id uuid, case_id uuid, case_title text, parent_event_id uuid, actor_id uuid,
               actor_name text, created_at timestamptz, content_text text, is_private boolean)
language plpgsql stable security definer set search_path = public as $fn$
declare
    me uuid := (select auth.uid());
    tsq tsquery := search_query(p_q);
begin
    if tsq is null or me is null then
        return;
    end if;
    return query
    select e.id, e.case_id, c.title, e.parent_event_id, e.actor_id,
           (select p.display_name from user_preferences p where p.user_id = e.actor_id),  -- as case_people does
           e.created_at,
           left(e.content_text, 2000), e.visible_to_user_ids is not null
      from case_events e
      join cases c on c.id = e.case_id
     where e.search_tsv @@ tsq
       and e.deleted_at is null and e.event_type in ('message', 'email_in')
       -- = RLS on case_events (cases c needs no check of its own: same case)
       and exists (select 1 from case_access a where a.user_id = me and a.case_id = e.case_id)
       and (e.visible_to_user_ids is null or e.actor_id = me or me = any (e.visible_to_user_ids))
     order by e.created_at desc, e.id desc
     limit least(greatest(coalesce(p_limit, 30), 1), 100);
end $fn$;

revoke all on function public.doc_plain_text(jsonb), public.search_query(text),
    public.case_search_tsv(text, jsonb), public.event_search_tsv(text),
    public.search_cases(text, int), public.search_posts(text, int) from public, anon;
grant execute on function public.search_cases(text, int), public.search_posts(text, int) to authenticated;
-- Used inside the search functions, which run as the caller; pure functions without data access.
grant execute on function public.doc_plain_text(jsonb), public.search_query(text),
    public.case_search_tsv(text, jsonb), public.event_search_tsv(text) to authenticated;
