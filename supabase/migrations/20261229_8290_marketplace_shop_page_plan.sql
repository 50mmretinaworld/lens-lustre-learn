-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
-- 20261229_8290 · PHOTO MARKETPLACE — the shop page: Publish later, words that must not be empty, what each version
-- changed, and the e-mail words (Owner, 29 Dec 2026, drawings s-shop-page / s-words / s-history, items 15 45 49 64 72).
-- Lanes: staging, production.   Needs 8160, 8170, 8200, 8240, 8250. Unit L's 8330 (receipt in the buyer e-mails) may be
-- applied before or after: every change below is made in the function's LIVE text and keeps what 8330 put there.
--
--   1  PUBLISH LATER. mp_page.plan_at = the minute the draft goes live by itself (admin_mp_page_plan; NULL cancels).
--      The job engine looks every 5 minutes (one row read, nothing else when nothing is due) and publishes the draft as
--      it stands then (mp_page_plan_run). Times are chosen in steps of 5 minutes in India time, so "at that minute" holds.
--      Publish by hand, or throwing the draft away, ends the plan.
--   2  READY TO PUBLISH. mp_page_ready(doc) names what would go out wrong: an empty title, Buy button, licence name or
--      Google title, a notice whose last day is before its first day, a notice button that opens another website.
--      Publish, the plan and the planned run refuse such a page (MP-PAGE-013), by name. A draft may still be saved with
--      them, so typing never meets a refusal.
--   3  VERSIONS. admin_mp_page answers, per version, what changed against the version before it (mp_page_diff) and
--      whether it is the same as the page people see now; and the plan.
--   4  E-MAIL WORDS. mp_page.mails: subject and words of the buyer's e-mail, and the title and words of the four
--      messages a photographer gets about a photo (ready, on sale, turned down, could not be used). Saved at once with
--      Save (admin_mp_mails_save), tested on the admin's own address or bell (admin_mp_mail_test). Empty = our own words.
--      Placeholders: {name} {photo} {licence} for the buyer, {photo} {reason} for the photographer. Every value is
--      escaped before it goes into an e-mail; the admin's own words too.
--
-- Rollback: supabase/rollback/20261229_8290_marketplace_shop_page_plan_ROLLBACK.sql
-- PROBE:    supabase/migrations/PROBE_20261229_8290_marketplace_shop_page_plan.sql
-- ═══════════════════════════════════════════════════════════════════════════════════════════════════════════════════
BEGIN;

DO $lane_guard$
BEGIN
  IF coalesce(current_setting('p32.lane', true), '') NOT IN ('staging', 'production') THEN
    RAISE EXCEPTION 'APPLY REFUSED — p32.lane reads %. Dispatch apply-migration.yml (it sets p32.lane from target).',
      coalesce(current_setting('p32.lane', true), '(unset)');
  END IF;
END
$lane_guard$;

SET LOCAL lock_timeout = '5s';

DO $pre$
BEGIN
  IF to_regprocedure('public.admin_mp_page_publish(integer, text)') IS NULL OR to_regprocedure('public.mp_checkout_mail(uuid, text)') IS NULL
     OR to_regprocedure('public.tg_mp_photos_news()') IS NULL OR to_regclass('public.mp_cart_mail') IS NULL
     OR to_regprocedure('public.mp_html(text)') IS NULL THEN
    RAISE EXCEPTION 'MP-8290-PRE-001: 8160, 8200, 8240 or 8250 is not applied';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'mp_page' AND column_name = 'plan_at') THEN
    RAISE EXCEPTION 'MP-8290-PRE-002: already applied — roll back first';
  END IF;
END
$pre$;

-- ── 1 · columns ─────────────────────────────────────────────────────────────────────────────────────────────────
ALTER TABLE public.mp_page
  ADD COLUMN plan_at timestamptz,
  ADD COLUMN plan_by uuid,
  ADD COLUMN mails   jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(mails) = 'object');
COMMENT ON COLUMN public.mp_page.plan_at IS 'The minute the draft is published by itself (8290); NULL = no plan.';
COMMENT ON COLUMN public.mp_page.mails IS
  'Words of the buyer e-mail and the photographer messages (8290): {buyer|ready|live|rejected|failed: {subject, body}}. Live at once.';

-- ── 2 · what would go out wrong ─────────────────────────────────────────────────────────────────────────────────
-- A part that is not in the document is the site's standard text, so only a part that is there and blank counts.
CREATE FUNCTION public.mp_page_ready(_d jsonb)
RETURNS text[] LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT array_remove(ARRAY[
    CASE WHEN _d #> '{hero,title}' IS NOT NULL AND btrim(coalesce(_d #>> '{hero,title}', '')) = '' THEN 'Title of the shop is empty' END,
    CASE WHEN _d #> '{words,buy}' IS NOT NULL AND btrim(coalesce(_d #>> '{words,buy}', '')) = '' THEN 'Buy button is empty' END,
    CASE WHEN _d #> '{lic,std,name}' IS NOT NULL AND btrim(coalesce(_d #>> '{lic,std,name}', '')) = '' THEN 'Name of the first licence is empty' END,
    CASE WHEN _d #> '{lic,ext,name}' IS NOT NULL AND btrim(coalesce(_d #>> '{lic,ext,name}', '')) = '' THEN 'Name of the second licence is empty' END,
    CASE WHEN _d #> '{seo,title}' IS NOT NULL AND btrim(coalesce(_d #>> '{seo,title}', '')) = '' THEN 'Google title is empty' END,
    CASE WHEN coalesce(_d #>> '{notice,from}', '') <> '' AND coalesce(_d #>> '{notice,to}', '') <> ''
              AND (_d #>> '{notice,to}') < (_d #>> '{notice,from}') THEN 'Notice bar: the last day is before the first day' END,
    CASE WHEN coalesce(_d #>> '{notice,to_page}', '') <> '' AND (_d #>> '{notice,to_page}') !~ '^/([^/\s\\][^\s\\]*)?$'
         THEN 'Notice bar: the button opens only a page of this site' END
  ], NULL)
$fn$;
REVOKE ALL ON FUNCTION public.mp_page_ready(jsonb) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.mp_page_ready_check(_d jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $fn$
DECLARE _bad text[] := public.mp_page_ready(_d);
BEGIN
  IF cardinality(_bad) > 0 THEN
    RAISE EXCEPTION 'MP-PAGE-013: Publish waits. %', array_to_string(_bad, '. ') || '.' USING ERRCODE = 'check_violation';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_page_ready_check(jsonb) FROM PUBLIC, anon, authenticated;

-- ── 3 · what a version changed ──────────────────────────────────────────────────────────────────────────────────
-- 'hero.title' = a value inside a part, 'notice.on=false' = a switch with its new state, 'sections#2' = 2 rows of a
-- list, 'hideEmpty' = a part that is one value. NULL when there is no earlier version.
CREATE FUNCTION public.mp_page_diff(_a jsonb, _b jsonb)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $fn$
DECLARE _out text[] := '{}'; _k text; _j text; _x jsonb; _y jsonb; _n integer;
BEGIN
  IF _a IS NULL OR _b IS NULL THEN RETURN NULL; END IF;
  FOR _k IN SELECT DISTINCT e FROM jsonb_object_keys(_a || _b) e ORDER BY 1 LOOP
    _x := _a -> _k; _y := _b -> _k;
    CONTINUE WHEN _x IS NOT DISTINCT FROM _y;
    IF jsonb_typeof(_x) = 'object' AND jsonb_typeof(_y) = 'object' THEN
      FOR _j IN SELECT DISTINCT e FROM jsonb_object_keys(_x || _y) e ORDER BY 1 LOOP
        IF _x -> _j IS DISTINCT FROM _y -> _j THEN
          _out := _out || (_k || '.' || _j || CASE WHEN jsonb_typeof(_y -> _j) = 'boolean' THEN '=' || (_y ->> _j) ELSE '' END);
        END IF;
      END LOOP;
    ELSIF jsonb_typeof(_x) = 'array' AND jsonb_typeof(_y) = 'array' THEN
      SELECT count(*) INTO _n FROM generate_series(0, greatest(jsonb_array_length(_x), jsonb_array_length(_y)) - 1) i WHERE _x -> i IS DISTINCT FROM _y -> i;
      _out := _out || (_k || '#' || _n);
    ELSE
      _out := _out || (_k || CASE WHEN jsonb_typeof(_y) = 'boolean' THEN '=' || (_y #>> '{}') ELSE '' END);
    END IF;
  END LOOP;
  RETURN _out;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_page_diff(jsonb, jsonb) FROM PUBLIC, anon, authenticated;

-- ── 4 · Publish later ───────────────────────────────────────────────────────────────────────────────────────────
-- _at NULL = cancel the plan. The draft as it stands at that minute is published.
CREATE FUNCTION public.admin_mp_page_plan(_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _g public.mp_page; _m timestamptz := date_trunc('minute', _at);
BEGIN
  SELECT * INTO _g FROM public.mp_page g WHERE g.id FOR UPDATE;
  IF _at IS NULL THEN
    UPDATE public.mp_page g SET plan_at = NULL, plan_by = NULL WHERE g.id;
    IF _g.plan_at IS NOT NULL THEN
      INSERT INTO public.mp_audit (actor, action, target_user, detail) VALUES (_uid, 'page_plan_cancel', NULL, jsonb_build_object('at', _g.plan_at));
    END IF;
    RETURN jsonb_build_object('plan_at', NULL);
  END IF;
  IF _g.draft IS NULL THEN
    RAISE EXCEPTION 'MP-PAGE-011: there is nothing to publish' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF _m < now() + interval '1 minute' OR _m > now() + interval '62 days' THEN
    RAISE EXCEPTION 'MP-PAGE-014: choose a time from the next minute up to 60 days ahead' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM public.mp_page_check(_g.draft);
  PERFORM public.mp_page_ready_check(_g.draft);
  UPDATE public.mp_page g SET plan_at = _m, plan_by = _uid WHERE g.id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail) VALUES (_uid, 'page_plan', NULL, jsonb_build_object('at', _m));
  RETURN jsonb_build_object('plan_at', _m);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_page_plan(timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page_plan(timestamptz) TO authenticated;

-- The 5-minute task. Answers 1 when it published the page, 0 otherwise (nothing due, nothing to publish, or refused).
CREATE FUNCTION public.mp_page_plan_run(_p jsonb DEFAULT '{}'::jsonb)
RETURNS integer
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _g public.mp_page; _v bigint; _bad text[];
BEGIN
  SELECT * INTO _g FROM public.mp_page g WHERE g.id AND g.plan_at <= now() FOR UPDATE SKIP LOCKED;
  IF _g.id IS NULL THEN RETURN 0; END IF;
  IF _g.draft IS NULL THEN
    UPDATE public.mp_page g SET plan_at = NULL, plan_by = NULL WHERE g.id;
    RETURN 0;
  END IF;
  _bad := public.mp_page_ready(_g.draft);
  BEGIN
    PERFORM public.mp_page_check(_g.draft);
  EXCEPTION WHEN invalid_parameter_value THEN
    _bad := _bad || SQLERRM;
  END;
  IF cardinality(_bad) > 0 THEN                                       -- the draft stays; Admin → History says why
    UPDATE public.mp_page g SET plan_at = NULL, plan_by = NULL WHERE g.id;
    INSERT INTO public.mp_audit (actor, action, target_user, detail)
    VALUES (_g.plan_by, 'page_plan_refused', NULL, jsonb_build_object('at', _g.plan_at, 'problems', to_jsonb(_bad)));
    RETURN 0;
  END IF;
  INSERT INTO public.mp_page_versions (actor, note, doc) VALUES (_g.plan_by, 'Published at the planned time', _g.draft) RETURNING id INTO _v;
  UPDATE public.mp_page g SET live = _g.draft, live_version = _v, draft = NULL, draft_at = NULL, draft_by = NULL,
         rev = _g.rev + 1, published_at = now(), plan_at = NULL, plan_by = NULL WHERE g.id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail)
  VALUES (_g.plan_by, 'page_publish', NULL, jsonb_build_object('version', _v, 'note', 'Published at the planned time', 'planned', _g.plan_at, 'changed',
          (SELECT coalesce(jsonb_agg(k ORDER BY k), '[]'::jsonb) FROM (SELECT jsonb_object_keys(_g.draft || _g.live) AS k) x
            WHERE _g.draft -> k IS DISTINCT FROM _g.live -> k)));
  RETURN 1;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_page_plan_run(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mp_page_plan_run(jsonb) TO service_role;

INSERT INTO public.job_kinds (kind, handler, max_attempts, backoff_seconds, timeout_seconds, max_running, note)
VALUES ('cron.marketplace-page-plan', 'sql:public.mp_page_plan_run', 1, ARRAY[60], 30, 1,
        '20261229_8290: publish the shop page at the time an admin planned; reads one row; 1 try, the next run is 5 minutes later');
INSERT INTO public.cron_tasks (task, ord, schedule, command, next_due_at)
VALUES ('marketplace-page-plan', 10, '*/5 * * * *', 'SELECT public.cron_run(''marketplace-page-plan'');',
        public.cron_next_due('*/5 * * * *', now()));

-- ── 5 · e-mail and message words ────────────────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.mp_mails_check(_m jsonb)
RETURNS void LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $fn$
DECLARE _k text; _v jsonb;
BEGIN
  IF jsonb_typeof(_m) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'MP-MAIL-001: the words have the wrong form' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  FOR _k, _v IN SELECT e.key, e.value FROM jsonb_each(_m) e LOOP
    IF _k NOT IN ('buyer', 'ready', 'live', 'rejected', 'failed') OR jsonb_typeof(_v) <> 'object'
       OR EXISTS (SELECT 1 FROM jsonb_each(_v) f WHERE f.key NOT IN ('subject', 'body') OR jsonb_typeof(f.value) <> 'string') THEN
      RAISE EXCEPTION 'MP-MAIL-001: the words have the wrong form' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF char_length(coalesce(_v ->> 'subject', '')) > 120 OR coalesce(_v ->> 'subject', '') ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'MP-MAIL-002: a subject or title is one line of up to 120 letters' USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF char_length(coalesce(_v ->> 'body', '')) > 1000 OR replace(coalesce(_v ->> 'body', ''), E'\n', '') ~ '[[:cntrl:]]' THEN
      RAISE EXCEPTION 'MP-MAIL-003: the words are up to 1000 letters' USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END LOOP;
END
$fn$;
REVOKE ALL ON FUNCTION public.mp_mails_check(jsonb) FROM PUBLIC, anon, authenticated;

-- The admin's words with the placeholders filled in one pass (a name that holds "{photo}" stays a name). _html: every
-- part is escaped and a new line becomes <br/>.
CREATE FUNCTION public.mp_mail_fill(_t text, _name text, _photo text, _licence text, _html boolean)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = '' AS $fn$
  SELECT replace(replace(replace(
           CASE WHEN _html THEN replace(public.mp_html(t.marked), chr(10), '<br/>') ELSE t.marked END,
           chr(1), CASE WHEN _html THEN public.mp_html(t.n) ELSE t.n END),
           chr(2), CASE WHEN _html THEN public.mp_html(t.p) ELSE t.p END),
           chr(3), CASE WHEN _html THEN public.mp_html(t.l) ELSE t.l END)
    FROM (SELECT replace(replace(replace(regexp_replace(coalesce(_t, ''), '[\x01-\x03]', '', 'g'), '{name}', chr(1)), '{photo}', chr(2)), '{licence}', chr(3)) AS marked,
                 regexp_replace(coalesce(_name, ''), '[[:cntrl:]]', '', 'g') AS n,
                 regexp_replace(coalesce(_photo, ''), '[[:cntrl:]]', '', 'g') AS p,
                 regexp_replace(coalesce(_licence, ''), '[[:cntrl:]]', '', 'g') AS l) t
$fn$;
REVOKE ALL ON FUNCTION public.mp_mail_fill(text, text, text, text, boolean) FROM PUBLIC, anon, authenticated;

-- The top of the buyer e-mail when the admin wrote its words: the photo, "Your photo is ready", the words.
CREATE FUNCTION public.mp_buyer_body_html(_body text, _name text, _photo text, _licence text, _preview text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT coalesce(CASE WHEN _preview ~ '^market/preview/[0-9a-f-]{36}\.webp$'
                       THEN '<img src="' || (SELECT c.cdn FROM public.mp_cart_mail c WHERE c.id) || _preview
                            || '" width="432" alt="" style="display:block;width:100%;max-width:432px;height:auto;border-radius:10px;margin:0 0 16px;"/>' END, '')
      || '<h1 style="font-size:20px;margin:0 0 12px;">Your photo is ready</h1><p style="font-size:15px;line-height:1.6;margin:0 0 24px;">'
      || public.mp_mail_fill(_body, _name, _photo, _licence, true) || '</p>'
$fn$;
REVOKE ALL ON FUNCTION public.mp_buyer_body_html(text, text, text, text, text) FROM PUBLIC, anon, authenticated;

-- A photographer message in the admin's words, or NULL for our own. _type: shop_photo_ready | _live | _rejected | _failed.
CREATE FUNCTION public.mp_news_words(_type text, _part text, _photo text, _reason text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT nullif(replace(replace(replace(replace(regexp_replace(btrim(coalesce(g.mails #>> ARRAY[replace(_type, 'shop_photo_', ''), _part], '')), '[\x01-\x02]', '', 'g'),
                  '{photo}', chr(1)), '{reason}', chr(2)),
                  chr(1), regexp_replace(coalesce(_photo, ''), '[[:cntrl:]]', '', 'g')),
                  chr(2), regexp_replace(coalesce(btrim(_reason), ''), '[[:cntrl:]]', '', 'g')), '')
    FROM public.mp_page g WHERE g.id
$fn$;
REVOKE ALL ON FUNCTION public.mp_news_words(text, text, text, text) FROM PUBLIC, anon, authenticated;

-- For the preview in Admin: the admin's own name, the newest photo on sale and the newest licence number.
CREATE FUNCTION public.mp_mail_sample(_uid uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $fn$
  SELECT jsonb_build_object(
    'name', coalesce((SELECT nullif(split_part(btrim(p.full_name), ' ', 1), '') FROM public.profiles p WHERE p.id = _uid), 'there'),
    'photo', coalesce((SELECT x.title FROM public.mp_photos x WHERE x.status = 'live' ORDER BY x.reviewed_at DESC NULLS LAST, x.id LIMIT 1), 'Boats at dawn'),
    'preview', (SELECT x.preview_key FROM public.mp_photos x WHERE x.status = 'live' ORDER BY x.reviewed_at DESC NULLS LAST, x.id LIMIT 1),
    'licence', coalesce((SELECT o.licence_no FROM public.mp_orders o WHERE o.licence_no IS NOT NULL ORDER BY o.created_at DESC LIMIT 1), '50MM-2026-000123'))
$fn$;
REVOKE ALL ON FUNCTION public.mp_mail_sample(uuid) FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.admin_mp_mails()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin();
BEGIN
  RETURN (SELECT jsonb_build_object('mails', g.mails, 'subject', coalesce(nullif(btrim(g.live #>> '{words,mailTitle}'), ''), 'Your photo licence from 50mm Retina World'),
                                    'thanks', coalesce(nullif(btrim(g.live #>> '{words,thanks}'), ''), 'Thank you. Your photo is ready to download.'),
                                    'sample', public.mp_mail_sample(_uid))
            FROM public.mp_page g WHERE g.id);
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_mails() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_mails() TO authenticated;

CREATE FUNCTION public.admin_mp_mails_save(_mails jsonb)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE _uid uuid := public.mp_require_admin(); _old jsonb; _new jsonb;
BEGIN
  PERFORM public.mp_mails_check(_mails);
  SELECT coalesce(jsonb_object_agg(e.key, jsonb_build_object('subject', btrim(coalesce(e.value ->> 'subject', '')), 'body', btrim(coalesce(e.value ->> 'body', '')))), '{}')
    INTO _new FROM jsonb_each(_mails) e;
  SELECT g.mails INTO _old FROM public.mp_page g WHERE g.id FOR UPDATE;
  UPDATE public.mp_page g SET mails = g.mails || _new WHERE g.id;
  INSERT INTO public.mp_audit (actor, action, target_user, detail) VALUES (_uid, 'mail_words', NULL, jsonb_build_object('old', _old, 'new', _new));
  RETURN public.admin_mp_mails();
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_mails_save(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_mails_save(jsonb) TO authenticated;

-- The words as they stand in the boxes, to the admin: the buyer e-mail to their own address, a photographer message
-- into their own bell. The newest photo on sale fills {photo}.
CREATE FUNCTION public.admin_mp_mail_test(_kind text, _mail jsonb)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
  _uid uuid := public.mp_require_admin(); _s jsonb := public.mp_mail_sample(_uid); _a jsonb := public.admin_mp_mails();
  _subject text; _body text; _html text; _text text; _site text;
BEGIN
  IF _kind IS NULL OR _kind NOT IN ('buyer', 'ready', 'live', 'rejected', 'failed') THEN
    RAISE EXCEPTION 'MP-MAIL-004: choose an e-mail' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  PERFORM public.mp_mails_check(jsonb_build_object(_kind, _mail));
  _subject := nullif(btrim(coalesce(_mail ->> 'subject', '')), '');
  _body := nullif(btrim(coalesce(_mail ->> 'body', '')), '');
  IF _kind <> 'buyer' THEN                                           -- our own words as tg_mp_photos_news has them
    IF public.notification_centre_emit('shop_photo_' || _kind, _uid, NULL, NULL,
         coalesce(nullif(replace(public.mp_mail_fill(_subject, NULL, _s ->> 'photo', NULL, false), '{reason}', 'The photo is not sharp'), ''),
                  CASE _kind WHEN 'ready' THEN 'Your photo is ready' WHEN 'live' THEN 'Your photo is on sale'
                             WHEN 'rejected' THEN 'Your photo was not accepted' ELSE 'Your photo could not be used' END),
         coalesce(nullif(replace(public.mp_mail_fill(_body, NULL, _s ->> 'photo', NULL, false), '{reason}', 'The photo is not sharp'), ''),
                  '“' || (_s ->> 'photo') || '”' || CASE _kind WHEN 'ready' THEN ' has its preview. Our team checks it now, and we tell you the result.'
                                                             WHEN 'live' THEN ' is now in the Photo Marketplace.' WHEN 'rejected' THEN ': The photo is not sharp'
                                                             ELSE ' could not be used. Open Sell your photos to see why, then upload it again.' END)) IS NULL THEN
      RAISE EXCEPTION 'MP-MAIL-005: your own bell does not take this message' USING ERRCODE = 'check_violation';
    END IF;
    RETURN;
  END IF;
  SELECT c.site INTO _site FROM public.mp_cart_mail c WHERE c.id;
  _html := '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"/></head><body style="background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,''Segoe UI'',Roboto,sans-serif;"><div style="padding:32px 24px;max-width:480px;margin:0 auto;color:#1c1c1f;">'
    || CASE WHEN _body IS NOT NULL THEN public.mp_buyer_body_html(_body, _s ->> 'name', _s ->> 'photo', _s ->> 'licence', _s ->> 'preview')
            ELSE '<h1 style="font-size:20px;margin:0 0 12px;">Hi ' || public.mp_html(_s ->> 'name') || ',</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">'
                 || public.mp_html(_a ->> 'thanks') || '</p><p style="font-size:15px;line-height:1.6;margin:0 0 24px;"><b>' || public.mp_html(_s ->> 'photo')
                 || '</b><br/>Standard licence, number ' || public.mp_html(_s ->> 'licence') || '</p>' END
    || '<a href="' || _site || '/marketplace/purchases" style="display:inline-block;background:' || CASE WHEN _body IS NOT NULL THEN '#0b7a4b' ELSE '#141416' END
    || ';color:#ffffff;padding:12px 28px;border-radius:8px;font-size:15px;font-weight:600;text-decoration:none;">'
    || CASE WHEN _body IS NOT NULL THEN 'Download the photo' ELSE 'Open my purchases' END
    || '</a><p style="font-size:13px;color:#5f5f66;line-height:1.5;margin:24px 0 0;">A test from Admin, Marketplace, Words and pages.</p></div></body></html>';
  _text := CASE WHEN _body IS NOT NULL THEN public.mp_mail_fill(_body, _s ->> 'name', _s ->> 'photo', _s ->> 'licence', false)
                ELSE 'Hi ' || (_s ->> 'name') || E',\n\n' || (_a ->> 'thanks') || E'\n\n' || (_s ->> 'photo') || E'\nLicence number ' || (_s ->> 'licence') END
           || E'\n\nOpen my purchases: ' || _site || '/marketplace/purchases';
  IF NOT public.mp_mail_queue(_uid, coalesce(_subject, _a ->> 'subject'), _html, _text, 'marketplace-licence-test', 'mp-mail-test-' || gen_random_uuid()) THEN
    RAISE EXCEPTION 'MP-MAIL-006: your own address does not take our e-mails' USING ERRCODE = 'check_violation';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public.admin_mp_mail_test(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_mail_test(text, jsonb) TO authenticated;

-- ── 6 · the functions that change, from their live text ─────────────────────────────────────────────────────────
-- Each old text must be there exactly once; otherwise nothing is applied. The rollback puts each old text back.
DO $patch$
DECLARE _f text; _r record; _d text;
BEGIN
  FOR _f IN SELECT * FROM (VALUES
    ('public.admin_mp_page()'), ('public.admin_mp_page_save(jsonb, integer)'), ('public.admin_mp_page_publish(integer, text)'),
    ('public.mp_buyer_mail(uuid, text)'), ('public.mp_checkout_mail(uuid, text)'), ('public.tg_mp_photos_news()')
  ) AS v(f) LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    FOR _r IN SELECT * FROM (VALUES
      -- the plan, and per version what changed and whether it is the page people see now
      ('public.admin_mp_page()', $a$'published_at', _g.published_at,$a$,
       $b$'published_at', _g.published_at, 'plan_at', _g.plan_at, 'plan_by', (SELECT p.full_name FROM public.profiles p WHERE p.id = _g.plan_by),   -- 8290$b$),
      ('public.admin_mp_page()', $a$jsonb_build_object('id', v.id, 'at', v.at, 'note', v.note, 'by', p.full_name)$a$,
       $b$jsonb_build_object('id', v.id, 'at', v.at, 'note', v.note, 'by', p.full_name, 'same', v.doc = _g.live,
                                                      'changed', public.mp_page_diff((SELECT pv.doc FROM public.mp_page_versions pv WHERE pv.id < v.id ORDER BY pv.id DESC LIMIT 1), v.doc))$b$),
      -- throwing the draft away ends the plan
      ('public.admin_mp_page_save(jsonb, integer)', $a$draft_by = CASE WHEN _doc IS NOT NULL THEN _uid END WHERE id;$a$,
       $b$draft_by = CASE WHEN _doc IS NOT NULL THEN _uid END,
         plan_at = CASE WHEN _doc IS NOT NULL THEN plan_at END, plan_by = CASE WHEN _doc IS NOT NULL THEN plan_by END WHERE id;   -- 8290$b$),
      -- Publish refuses empty words and a wrong notice, by name; publishing by hand ends the plan
      ('public.admin_mp_page_publish(integer, text)', $a$  PERFORM public.mp_page_check(_g.draft);$a$,
       $b$  PERFORM public.mp_page_check(_g.draft);
  PERFORM public.mp_page_ready_check(_g.draft);                    -- 8290$b$),
      ('public.admin_mp_page_publish(integer, text)', $a$rev = _g.rev + 1, published_at = now() WHERE id;$a$,
       $b$rev = _g.rev + 1, published_at = now(), plan_at = NULL, plan_by = NULL WHERE id;$b$),
      -- the buyer e-mail of one photo: the admin's subject and words
      ('public.mp_buyer_mail(uuid, text)', $a$  _html text;
BEGIN$a$, $b$  _html text;
  _body text;                                                        -- 8290
BEGIN$b$),
      ('public.mp_buyer_mail(uuid, text)', $a$coalesce(nullif(btrim(_w ->> 'mailTitle'), '')$a$,
       $b$coalesce(nullif(btrim((SELECT g.mails #>> '{buyer,subject}' FROM public.mp_page g WHERE g.id)), ''), nullif(btrim(_w ->> 'mailTitle'), '')$b$),
      ('public.mp_buyer_mail(uuid, text)', $a$  _html := replace(replace(replace(_html, '{kind}'$a$,
       $b$  _body := nullif(btrim(coalesce((SELECT g.mails #>> '{buyer,body}' FROM public.mp_page g WHERE g.id), '')), '');   -- 8290: the admin's words
  IF _body IS NOT NULL THEN
    _html := replace(replace(replace(_html,
      '<h1 style="font-size:20px;margin:0 0 12px;">Hi {name},</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">{line}</p><p style="font-size:15px;line-height:1.6;margin:0 0 24px;"><b>{title}</b><br/>{kind} licence, number {no}</p>',
      public.mp_buyer_body_html(_body, _name, _o.title, _o.licence_no, (SELECT p.preview_key FROM public.mp_photos p WHERE p.id = _o.photo_id))),
      '>Open my purchases</a>', '>Download the photo</a>'), 'background:#141416;', 'background:#0b7a4b;');
  END IF;
  _html := replace(replace(replace(_html, '{kind}'$b$),
      ('public.mp_buyer_mail(uuid, text)', $a$'text', 'Hi ' || _name || E',\n\n' || _line || E'\n\n' || _o.title || E'\nLicence number ' || _o.licence_no$a$,
       $b$'text', CASE WHEN _body IS NOT NULL THEN public.mp_mail_fill(_body, _name, _o.title, _o.licence_no, false)
                    ELSE 'Hi ' || _name || E',\n\n' || _line || E'\n\n' || _o.title || E'\nLicence number ' || _o.licence_no END$b$),
      -- the buyer e-mail of a cart: the same subject and words, every title and licence number in {photo} and {licence}
      ('public.mp_checkout_mail(uuid, text)', $a$_rows text; _plain text;$a$, $b$_rows text; _plain text; _body text; _titles text; _nos text;   -- 8290$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$coalesce(nullif(btrim(_w ->> 'mailTitle'), '')$a$,
       $b$coalesce(nullif(btrim((SELECT g.mails #>> '{buyer,subject}' FROM public.mp_page g WHERE g.id)), ''), nullif(btrim(_w ->> 'mailTitle'), '')$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$  IF _rows IS NULL THEN RETURN false; END IF;$a$,
       $b$  IF _rows IS NULL THEN RETURN false; END IF;
  _body := nullif(btrim(coalesce((SELECT g.mails #>> '{buyer,body}' FROM public.mp_page g WHERE g.id), '')), '');   -- 8290: the admin's words
  SELECT string_agg(o.title, ', ' ORDER BY o.title, o.id), string_agg(o.licence_no, ', ' ORDER BY o.title, o.id) INTO _titles, _nos
    FROM public.mp_orders o WHERE o.checkout_id = _checkout AND o.status IN ('paid', 'released');$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$">Hi '
      || public.mp_html(_name) || ',</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">' || public.mp_html(_line) || '</p>'$a$,
       $b$">' || CASE WHEN _body IS NULL THEN 'Hi ' || public.mp_html(_name) || ',' ELSE 'Your photos are ready' END
      || '</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">' || CASE WHEN _body IS NULL THEN public.mp_html(_line) ELSE public.mp_mail_fill(_body, _name, _titles, _nos, true) END || '</p>'$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$background:#141416;color:#ffffff;padding:12px 28px;margin-top:12px;$a$,
       $b$background:' || CASE WHEN _body IS NULL THEN '#141416' ELSE '#0b7a4b' END || ';color:#ffffff;padding:12px 28px;margin-top:12px;$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$text-decoration:none;">Open my purchases</a>$a$,
       $b$text-decoration:none;">' || CASE WHEN _body IS NULL THEN 'Open my purchases' ELSE 'Download the photos' END || '</a>$b$),
      ('public.mp_checkout_mail(uuid, text)', $a$'Hi ' || _name || E',\n\n' || _line || E'\n\n' || _plain$a$,
       $b$CASE WHEN _body IS NULL THEN 'Hi ' || _name || E',\n\n' || _line ELSE public.mp_mail_fill(_body, _name, _titles, _nos, false) END || E'\n\n' || _plain$b$),
      -- the four photographer messages: the admin's title and words
      ('public.tg_mp_photos_news()', $a$    PERFORM public.notification_centre_emit(_type, NEW.seller_id, NULL, NEW.id, _title, _text, NULL);$a$,
       $b$    _title := coalesce(public.mp_news_words(_type, 'subject', NEW.title, NEW.review_note), _title);   -- 8290: the admin's words
    _text := coalesce(public.mp_news_words(_type, 'body', NEW.title, NEW.review_note), _text);
    PERFORM public.notification_centre_emit(_type, NEW.seller_id, NULL, NEW.id, _title, _text, NULL);$b$)
    ) AS w(f, a, b) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.a, '')) <> length(_r.a) THEN
        RAISE EXCEPTION 'MP-8290-PATCH: % does not hold the expected text exactly once: %', _f, left(_r.a, 60);
      END IF;
      _d := replace(_d, _r.a, _r.b);
    END LOOP;
    EXECUTE _d;
  END LOOP;
END
$patch$;

-- made again with CREATE OR REPLACE: the privileges stay; written here once more
REVOKE ALL ON FUNCTION public.admin_mp_page() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_page_save(jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page_save(jsonb, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_page_publish(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page_publish(integer, text) TO authenticated;
REVOKE ALL ON FUNCTION public.mp_buyer_mail(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_checkout_mail(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_mp_photos_news() FROM PUBLIC, anon, authenticated;

DO $post$
BEGIN
  IF has_function_privilege('anon', 'public.admin_mp_page_plan(timestamptz)', 'EXECUTE') OR has_function_privilege('anon', 'public.admin_mp_mails()', 'EXECUTE')
     OR has_function_privilege('anon', 'public.admin_mp_mails_save(jsonb)', 'EXECUTE') OR has_function_privilege('anon', 'public.admin_mp_mail_test(text,jsonb)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_page_plan_run(jsonb)', 'EXECUTE') OR has_function_privilege('authenticated', 'public.mp_news_words(text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_buyer_body_html(text,text,text,text,text)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.mp_mail_sample(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'MP-8290-POST-001: somebody can call what they should not';
  END IF;
  IF cardinality(public.mp_page_ready('{"words": {"buy": " "}, "notice": {"from": "2027-01-10", "to": "2027-01-05", "to_page": "https://othersite.com"}}')) <> 3
     OR cardinality(public.mp_page_ready('{"notice": {"to_page": "/marketplace/collections"}}')) <> 0
     OR cardinality(public.mp_page_ready('{"notice": {"to_page": "//othersite.com"}}')) <> 1 THEN
    RAISE EXCEPTION 'MP-8290-POST-002: the ready check is wrong';
  END IF;
  IF public.mp_mail_fill('Hi {name}, {photo}', '<b>{photo}</b>', 'A & B', NULL, true) <> 'Hi &lt;b&gt;{photo}&lt;/b&gt;, A &amp; B' THEN
    RAISE EXCEPTION 'MP-8290-POST-003: the placeholders are not filled safely';
  END IF;
  IF public.mp_page_diff('{"hero": {"title": "A"}, "notice": {"on": true}}', '{"hero": {"title": "B"}, "notice": {"on": false}}') <> ARRAY['hero.title', 'notice.on=false'] THEN
    RAISE EXCEPTION 'MP-8290-POST-004: the version difference is wrong';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cron_tasks t WHERE t.task = 'marketplace-page-plan') THEN
    RAISE EXCEPTION 'MP-8290-POST-005: the 5-minute task is missing';
  END IF;
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
