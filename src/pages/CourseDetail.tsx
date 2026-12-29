import { useEffect, useMemo, useState } from "react";
import { useParams, Link, useNavigate, Navigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Award, GraduationCap, Loader2, Play } from "lucide-react";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { isPaidCourse } from "@/lib/native/iosReview";
import PageSEO from "@/components/PageSEO";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/core/useAuth";
import { useWallet } from "@/hooks/wallet/useWallet";
import { toast } from "@/hooks/core/use-toast";
import { formatUSDFixed } from "@/lib/currencyFormat";
import { useCourseDetail } from "@/hooks/content/useCourses";
import { queryKeys } from "@/lib/queryKeys";
import { courseErrorText } from "@/lib/courses/api";
import { priceNow } from "@/lib/courses/course";
import { textDay } from "@/components/ui/date-box";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import CoursePage from "@/components/course/CoursePage";
import { lessonDoorOf } from "@/components/course/lessonDoor";
import UserIdentityBlock from "@/components/UserIdentityBlock";
import Breadcrumbs from "@/components/Breadcrumbs";
import { getNextUnlockedLessonId } from "@/utils/courseAccess";
import { useT } from "@/i18n/I18nContext";

const CourseDetail = () => {
  const t = useT();
  const { slug } = useParams<{ slug: string }>();
  const { user } = useAuth();
  const { balance, refresh: refreshWallet } = useWallet();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: courseData, isLoading: loading } = useCourseDetail(slug, user?.id);

  const course = courseData?.course || null;
  const lessons = useMemo(() => courseData?.lessons ?? [], [courseData]);
  const completed = useMemo(() => new Set(courseData?.completedLessonIds ?? []), [courseData]);
  const [enrolled, setEnrolled] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [hasCertificate, setHasCertificate] = useState(false);
  const [issuingCert, setIssuingCert] = useState(false);

  useEffect(() => {
    if (courseData) {
      setEnrolled(courseData.enrolled);
      setHasCertificate(courseData.hasCertificate);
    }
  }, [courseData]);

  const price = course ? priceNow(course) : { now: 0, before: null };
  const done = lessons.filter((l) => completed.has(l.id)).length;
  const courseComplete = lessons.length > 0 && done === lessons.length;

  const handleEnroll = async () => {
    if (!user) { navigate("/login"); return; }
    if (!course) return;

    // App Store 3.1.1 / 2.5.19: no paid enrolment in the iPhone app — and, in the iOS build
    // (isNativeIOSApp() folded to true), no wallet-balance code in its app file either.
    if (isNativeIOSApp() && isPaidCourse(course)) return;
    if (!isNativeIOSApp() && price.now > 0) {
      if (balance < price.now) {
        toast({ title: t("wal.insufficientBalance"), description: `${t("crs.insufficientDesc")} (${t("csub.required")}: ${formatUSDFixed(price.now)} · ${t("csub.available")}: ${formatUSDFixed(balance)})`, variant: "destructive" });
        return;
      }
    }

    setEnrolling(true);
    try {
      const { error } = await supabase.rpc("enroll_in_course", {
        _user_id: user.id,
        _course_id: course.id,
      });

      if (error) throw error;

      setEnrolled(true);
      toast({ title: t("crs.enrolledSuccess") });
      queryClient.invalidateQueries({ queryKey: queryKeys.courseDetail(slug || "") });
      refreshWallet();
    } catch (err) {
      toast({ title: t("crs.enrollFailed"), description: courseErrorText(err), variant: "destructive" });
    } finally {
      setEnrolling(false);
    }
  };

  const handleClaimCertificate = async () => {
    if (!user || !course || hasCertificate || !courseComplete) return;
    setIssuingCert(true);
    const { error } = await supabase.rpc("issue_course_completion_certificate", {
      _course_id: course.id,
    });
    if (error) {
      toast({ title: t("crs.certFailed"), description: error.message, variant: "destructive" });
    } else {
      setHasCertificate(true);
      toast({ title: isNativeIOSApp() ? t("crs.certReceivedIos", "🎉 Certificate received!") : t("crs.certEarned"), description: t("crs.certEarnedDesc") });
    }
    setIssuingCert(false);
  };

  if (loading) {
    return (
      <main className="min-h-screen bg-background flex items-center justify-center">
        <div className="animate-pulse text-muted-foreground text-sm">{t("common.loading")}</div>
      </main>
    );
  }

  if (!course || !courseData) {
    return (
      <main className="min-h-screen bg-background flex flex-col items-center justify-center gap-4">
        <p className="text-muted-foreground">{t("crs.notFound")}</p>
        <Link to="/courses" className="text-primary text-sm underline">{t("crs.backToCourses")}</Link>
      </main>
    );
  }

  // App Store 3.1.1: a paid course is not offered in the iOS app. A member who
  // is already enrolled keeps it; nobody else is ever shown "Enroll for $…".
  // courseData.enrolled, not the enrolled state: that is set one render later.
  if (isNativeIOSApp() && isPaidCourse(course) && !courseData?.enrolled) return <Navigate to="/courses" replace />;

  const next = enrolled ? getNextUnlockedLessonId(lessons, completed, courseData.rules) ?? lessons[0]?.id ?? null : null;
  const door = lessonDoorOf({ slug: course.slug, lessons, completed, enrolled, rules: courseData.rules, here: done > 0 ? next : null, t });
  const until = price.before !== null ? textDay(course.sale_until) : undefined;
  const percent = lessons.length ? Math.round((done / lessons.length) * 100) : 0;

  const join = (
    <div className="buy">
      {!isNativeIOSApp() && <b>{price.now > 0 ? <>{price.before !== null && <><s>{formatUSDFixed(price.before)}</s> </>}{formatUSDFixed(price.now)}</> : t("crs.free")}</b>}
      {user && !courseData.mayJoin ? (
        <p>{course.who === "premium" ? t("crs.forPremium", "This course is for Premium members.") : t("crs.forChosen", "This course is for chosen members.")}</p>
      ) : (
        <Button size="lg" onClick={() => void handleEnroll()} disabled={enrolling}>
          {enrolling ? <Loader2 className="animate-spin" aria-hidden /> : <GraduationCap aria-hidden />} {enrolling ? t("crs.enrolling") : t("crs.join", "Join the course")}
        </Button>
      )}
      {!isNativeIOSApp() && price.now > 0 && (
        <small>
          {until && `${t("crs.offerUntil", "Offer until")} ${until.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}. `}
          {user && `${t("crs.walletBalance")} ${formatUSDFixed(balance)}`}
        </small>
      )}
    </div>
  );
  const going = (
    <div className="grid max-w-md gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button size="lg" onClick={() => next && navigate(`/courses/${course.slug}/lessons/${next}`)} disabled={!next}><Play aria-hidden /> {done === 0 ? t("crs.startLearning") : t("crs.continueLearning")}</Button>
        <span className="text-sm text-muted-foreground">{done} {t("crs.of")} {lessons.length} {t("crs.lessonsCompleted")}</span>
      </div>
      <Progress value={percent} className="h-1.5" aria-label="Course progress" />
    </div>
  );
  const certificate = course.certificate && courseComplete && enrolled ? (
    <div className="grid justify-items-start gap-3">
      <p className="cert"><GraduationCap size={22} aria-hidden /> {t("crs.courseComplete")}</p>
      {hasCertificate
        ? <Button asChild variant="outline"><Link to="/certificates"><Award aria-hidden /> {t("crs.viewCertificate")}</Link></Button>
        : <Button onClick={() => void handleClaimCertificate()} disabled={issuingCert}><Award aria-hidden /> {issuingCert ? t("crs.issuing") : t("crs.claimCertificate")}</Button>}
    </div>
  ) : undefined;

  return (
    <main className="min-h-screen bg-background text-foreground">
      <PageSEO
        title={course.seo_title || course.title}
        description={course.seo_text || courseData.page.description || undefined}
        ogImage={course.cover_image_url || undefined}
        jsonLd={{
          type: "Course",
          name: course.title,
          description: courseData.page.description || undefined,
          image: course.cover_image_url || undefined,
          difficulty: course.difficulty,
        }}
      />

      <div className="container mx-auto pt-3 pb-0">
        <Breadcrumbs items={[
          { label: t("nav.courses"), to: "/courses" },
          { label: course.title },
        ]} className="mb-3" />
      </div>

      <CoursePage
        course={courseData.page}
        modules={courseData.modules}
        door={door}
        buy={enrolled ? going : join}
        side={certificate}
        author={<UserIdentityBlock userId={course.author_id} name={courseData.authorName || "Unknown"} handle={courseData.authorHandle} />}
      />
    </main>
  );
};

export default CourseDetail;
