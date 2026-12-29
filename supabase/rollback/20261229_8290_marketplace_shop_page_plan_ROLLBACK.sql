-- ROLLBACK of 20261229_8290: Publish later, words that must not be empty, what each version changed, e-mail words.
-- Lost: a planned publish (the draft stays and can be published by hand), the admin's e-mail and message words (the
-- e-mails go back to our own words and the page's subject). The draft, the live page and every version stay.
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

-- the changed functions say what they said before 8290 (the same texts as the migration, the other way round)
DO $patch$
DECLARE _f text; _r record; _d text;
BEGIN
  FOR _f IN SELECT * FROM (VALUES
    ('public.admin_mp_page()'), ('public.admin_mp_page_save(jsonb, integer)'), ('public.admin_mp_page_publish(integer, text)'),
    ('public.mp_buyer_mail(uuid, text)'), ('public.mp_checkout_mail(uuid, text)'), ('public.tg_mp_photos_news()')
  ) AS v(f) LOOP
    _d := pg_get_functiondef(_f::regprocedure);
    FOR _r IN SELECT * FROM (VALUES
      ('public.admin_mp_page()', $b$'published_at', _g.published_at, 'plan_at', _g.plan_at, 'plan_by', (SELECT p.full_name FROM public.profiles p WHERE p.id = _g.plan_by),   -- 8290$b$,
       $a$'published_at', _g.published_at,$a$),
      ('public.admin_mp_page()', $b$jsonb_build_object('id', v.id, 'at', v.at, 'note', v.note, 'by', p.full_name, 'same', v.doc = _g.live,
                                                      'changed', public.mp_page_diff((SELECT pv.doc FROM public.mp_page_versions pv WHERE pv.id < v.id ORDER BY pv.id DESC LIMIT 1), v.doc))$b$,
       $a$jsonb_build_object('id', v.id, 'at', v.at, 'note', v.note, 'by', p.full_name)$a$),
      ('public.admin_mp_page_save(jsonb, integer)', $b$draft_by = CASE WHEN _doc IS NOT NULL THEN _uid END,
         plan_at = CASE WHEN _doc IS NOT NULL THEN plan_at END, plan_by = CASE WHEN _doc IS NOT NULL THEN plan_by END WHERE id;   -- 8290$b$,
       $a$draft_by = CASE WHEN _doc IS NOT NULL THEN _uid END WHERE id;$a$),
      ('public.admin_mp_page_publish(integer, text)', $b$  PERFORM public.mp_page_check(_g.draft);
  PERFORM public.mp_page_ready_check(_g.draft);                    -- 8290$b$, $a$  PERFORM public.mp_page_check(_g.draft);$a$),
      ('public.admin_mp_page_publish(integer, text)', $b$rev = _g.rev + 1, published_at = now(), plan_at = NULL, plan_by = NULL WHERE id;$b$,
       $a$rev = _g.rev + 1, published_at = now() WHERE id;$a$),
      ('public.mp_buyer_mail(uuid, text)', $b$  _html text;
  _body text;                                                        -- 8290
BEGIN$b$, $a$  _html text;
BEGIN$a$),
      ('public.mp_buyer_mail(uuid, text)', $b$coalesce(nullif(btrim((SELECT g.mails #>> '{buyer,subject}' FROM public.mp_page g WHERE g.id)), ''), nullif(btrim(_w ->> 'mailTitle'), '')$b$,
       $a$coalesce(nullif(btrim(_w ->> 'mailTitle'), '')$a$),
      ('public.mp_buyer_mail(uuid, text)', $b$  _body := nullif(btrim(coalesce((SELECT g.mails #>> '{buyer,body}' FROM public.mp_page g WHERE g.id), '')), '');   -- 8290: the admin's words
  IF _body IS NOT NULL THEN
    _html := replace(replace(replace(_html,
      '<h1 style="font-size:20px;margin:0 0 12px;">Hi {name},</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">{line}</p><p style="font-size:15px;line-height:1.6;margin:0 0 24px;"><b>{title}</b><br/>{kind} licence, number {no}</p>',
      public.mp_buyer_body_html(_body, _name, _o.title, _o.licence_no, (SELECT p.preview_key FROM public.mp_photos p WHERE p.id = _o.photo_id))),
      '>Open my purchases</a>', '>Download the photo</a>'), 'background:#141416;', 'background:#0b7a4b;');
  END IF;
  _html := replace(replace(replace(_html, '{kind}'$b$, $a$  _html := replace(replace(replace(_html, '{kind}'$a$),
      ('public.mp_buyer_mail(uuid, text)', $b$'text', CASE WHEN _body IS NOT NULL THEN public.mp_mail_fill(_body, _name, _o.title, _o.licence_no, false)
                    ELSE 'Hi ' || _name || E',\n\n' || _line || E'\n\n' || _o.title || E'\nLicence number ' || _o.licence_no END$b$,
       $a$'text', 'Hi ' || _name || E',\n\n' || _line || E'\n\n' || _o.title || E'\nLicence number ' || _o.licence_no$a$),
      ('public.mp_checkout_mail(uuid, text)', $b$_rows text; _plain text; _body text; _titles text; _nos text;   -- 8290$b$, $a$_rows text; _plain text;$a$),
      ('public.mp_checkout_mail(uuid, text)', $b$coalesce(nullif(btrim((SELECT g.mails #>> '{buyer,subject}' FROM public.mp_page g WHERE g.id)), ''), nullif(btrim(_w ->> 'mailTitle'), '')$b$,
       $a$coalesce(nullif(btrim(_w ->> 'mailTitle'), '')$a$),
      ('public.mp_checkout_mail(uuid, text)', $b$  IF _rows IS NULL THEN RETURN false; END IF;
  _body := nullif(btrim(coalesce((SELECT g.mails #>> '{buyer,body}' FROM public.mp_page g WHERE g.id), '')), '');   -- 8290: the admin's words
  SELECT string_agg(o.title, ', ' ORDER BY o.title, o.id), string_agg(o.licence_no, ', ' ORDER BY o.title, o.id) INTO _titles, _nos
    FROM public.mp_orders o WHERE o.checkout_id = _checkout AND o.status IN ('paid', 'released');$b$, $a$  IF _rows IS NULL THEN RETURN false; END IF;$a$),
      ('public.mp_checkout_mail(uuid, text)', $b$">' || CASE WHEN _body IS NULL THEN 'Hi ' || public.mp_html(_name) || ',' ELSE 'Your photos are ready' END
      || '</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">' || CASE WHEN _body IS NULL THEN public.mp_html(_line) ELSE public.mp_mail_fill(_body, _name, _titles, _nos, true) END || '</p>'$b$,
       $a$">Hi '
      || public.mp_html(_name) || ',</h1><p style="font-size:15px;line-height:1.6;margin:0 0 16px;">' || public.mp_html(_line) || '</p>'$a$),
      ('public.mp_checkout_mail(uuid, text)', $b$background:' || CASE WHEN _body IS NULL THEN '#141416' ELSE '#0b7a4b' END || ';color:#ffffff;padding:12px 28px;margin-top:12px;$b$,
       $a$background:#141416;color:#ffffff;padding:12px 28px;margin-top:12px;$a$),
      ('public.mp_checkout_mail(uuid, text)', $b$text-decoration:none;">' || CASE WHEN _body IS NULL THEN 'Open my purchases' ELSE 'Download the photos' END || '</a>$b$,
       $a$text-decoration:none;">Open my purchases</a>$a$),
      ('public.mp_checkout_mail(uuid, text)', $b$CASE WHEN _body IS NULL THEN 'Hi ' || _name || E',\n\n' || _line ELSE public.mp_mail_fill(_body, _name, _titles, _nos, false) END || E'\n\n' || _plain$b$,
       $a$'Hi ' || _name || E',\n\n' || _line || E'\n\n' || _plain$a$),
      ('public.tg_mp_photos_news()', $b$    _title := coalesce(public.mp_news_words(_type, 'subject', NEW.title, NEW.review_note), _title);   -- 8290: the admin's words
    _text := coalesce(public.mp_news_words(_type, 'body', NEW.title, NEW.review_note), _text);
    PERFORM public.notification_centre_emit(_type, NEW.seller_id, NULL, NEW.id, _title, _text, NULL);$b$,
       $a$    PERFORM public.notification_centre_emit(_type, NEW.seller_id, NULL, NEW.id, _title, _text, NULL);$a$)
    ) AS w(f, b, a) WHERE w.f = _f LOOP
      IF length(_d) - length(replace(_d, _r.b, '')) <> length(_r.b) THEN
        RAISE EXCEPTION 'MP-8290-ROLLBACK: % does not hold the expected text exactly once: %', _f, left(_r.b, 60);
      END IF;
      _d := replace(_d, _r.b, _r.a);
    END LOOP;
    EXECUTE _d;
  END LOOP;
END
$patch$;

REVOKE ALL ON FUNCTION public.admin_mp_page() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page() TO authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_page_save(jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page_save(jsonb, integer) TO authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_page_publish(integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_mp_page_publish(integer, text) TO authenticated;
REVOKE ALL ON FUNCTION public.mp_buyer_mail(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_checkout_mail(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.tg_mp_photos_news() FROM PUBLIC, anon, authenticated;

-- the 5-minute task
DELETE FROM public.cron_tasks WHERE task = 'marketplace-page-plan';
DELETE FROM public.jobs WHERE kind = 'cron.marketplace-page-plan';
DELETE FROM public.job_kinds WHERE kind = 'cron.marketplace-page-plan';

-- the new functions, each named as the migration made it
REVOKE ALL ON FUNCTION public.admin_mp_page_plan(timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.mp_page_plan_run(jsonb) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.admin_mp_mails() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_mails_save(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.admin_mp_mail_test(text, jsonb) FROM PUBLIC, anon, authenticated;
DROP FUNCTION public.admin_mp_page_plan(timestamptz);
DROP FUNCTION public.mp_page_plan_run(jsonb);
DROP FUNCTION public.admin_mp_mail_test(text, jsonb);
DROP FUNCTION public.admin_mp_mails_save(jsonb);
DROP FUNCTION public.admin_mp_mails();
DROP FUNCTION public.mp_mail_sample(uuid);
DROP FUNCTION public.mp_news_words(text, text, text, text);
DROP FUNCTION public.mp_buyer_body_html(text, text, text, text, text);
DROP FUNCTION public.mp_mail_fill(text, text, text, text, boolean);
DROP FUNCTION public.mp_mails_check(jsonb);
DROP FUNCTION public.mp_page_diff(jsonb, jsonb);
DROP FUNCTION public.mp_page_ready_check(jsonb);
DROP FUNCTION public.mp_page_ready(jsonb);

ALTER TABLE public.mp_page DROP COLUMN plan_at, DROP COLUMN plan_by, DROP COLUMN mails;

DO $post$
BEGIN
  IF to_regprocedure('public.admin_mp_page_plan(timestamptz)') IS NOT NULL
     OR position('8290' IN pg_get_functiondef('public.mp_buyer_mail(uuid,text)'::regprocedure)) > 0
     OR position('8290' IN pg_get_functiondef('public.admin_mp_page_publish(integer,text)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION 'MP-8290-ROLLBACK-POST: something of 8290 is still there';
  END IF;
  PERFORM public.mp_page_check((SELECT g.live FROM public.mp_page g WHERE g.id));
END
$post$;

COMMIT;
