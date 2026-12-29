-- ROLLBACK of 20261229_8250: cart reminder e-mails. Lost: their words and settings, and who stopped them.
-- The carts stay as they are.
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

DELETE FROM public.cron_tasks WHERE task = 'marketplace-cart-mail';
DELETE FROM public.jobs WHERE kind = 'cron.marketplace-cart-mail';
DELETE FROM public.job_kinds WHERE kind = 'cron.marketplace-cart-mail';

DROP FUNCTION public.admin_mp_cart_mail_test(text, jsonb);
DROP FUNCTION public.admin_mp_cart_mail_save(jsonb);
DROP FUNCTION public.mp_cart_mail_check(jsonb);
DROP FUNCTION public.admin_mp_cart_mail();
DROP FUNCTION public.mp_cart_mail_samples();
DROP FUNCTION public.mp_cart_mail_choice(uuid, boolean);
DROP FUNCTION public.mp_cart_mail_run(jsonb);
DROP FUNCTION public.mp_cart_mail_compose(uuid);
DROP FUNCTION public.mp_cart_mail_html(text, text, jsonb, uuid);
DROP FUNCTION public.mp_cart_mail_words(text, bigint, text, integer);
DROP FUNCTION public.mp_money_text(bigint, text);

ALTER TABLE public.mp_cart DROP COLUMN told_std, DROP COLUMN told_ext, DROP COLUMN told_std_usd, DROP COLUMN told_ext_usd;
DROP TABLE public.mp_cart_mail_people;
DROP TABLE public.mp_cart_mail;

COMMIT;
