import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { profilesPublic } from "@/lib/profilesPublic";
import { queryKeys } from "@/lib/queryKeys";
import { useAuth } from "@/hooks/core/useAuth";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import { isPaidCourse } from "@/lib/native/iosReview";
import type { Database } from "@/integrations/supabase/types";
import type { PageCourse, PageLesson } from "@/components/course/CoursePage";
import { readDoc } from "@/lib/courses/course";
import type { CourseRules } from "@/utils/courseAccess";

type CourseRow = Database["public"]["Tables"]["courses"]["Row"];
type DetailLesson = PageLesson & { sort_order: number; module_id: string | null };

export interface CourseListItem {
  id: string;
  title: string;
  slug: string;
  description: string | null;
  cover_image_url: string | null;
  category: string;
  difficulty: string;
  price: number | null;
  is_free: boolean;
  published_at: string | null;
  author_id?: string;
  author_name?: string | null;
  /** F-95 — the name-URL handle, carried beside the name it belongs to. */
  author_handle?: string | null;
  lesson_count?: number;
  is_featured?: boolean;
  labels?: string[];
  sale_price?: number | null;
  sale_until?: string | null;
  cover_focus?: string | null;
  admin_students: number;
  admin_rating: number;
  admin_rating_count: number;
  reviews_enabled: boolean;
}

export const useCourses = () => {
  const queryClient = useQueryClient();

  useEffect(() => {
    const channel = supabase
      .channel("courses-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "courses" },
        () => {
          queryClient.invalidateQueries({ queryKey: queryKeys.courses() });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [queryClient]);

  return useQuery({
    queryKey: queryKeys.courses(),
    queryFn: async (): Promise<CourseListItem[]> => {
      const { data, error } = await supabase
        .from("courses")
        .select("id, title, slug, description, cover_image_url, category, difficulty, price, is_free, published_at, author_id, is_featured, labels, sale_price, sale_until, cover_focus, admin_students, admin_rating, admin_rating_count")
        .eq("status", "published")
        .order("is_featured", { ascending: false })
        .order("sort_order") // the order the admin dragged them into
        .order("published_at", { ascending: false });

      if (error) throw error;
      if (!data) return [];

      const authorIds = [...new Set(data.map((c: any) => c.author_id))];
      const [{ data: profiles }, { data: lessons }] = await Promise.all([
        profilesPublic().select("id, full_name, custom_url").in("id", authorIds),
        supabase.from("lessons").select("id, course_id"),
      ]);

      const profileMap = new Map(profiles?.map((p) => [p.id, p.full_name]) || []);
      // F-95 — the handle rides along on the same row as the name.
      const handleMap = new Map(profiles?.map((p) => [p.id, p.custom_url]) || []);
      const lessonCounts = new Map<string, number>();
      lessons?.forEach((l) => {
        lessonCounts.set(l.course_id, (lessonCounts.get(l.course_id) || 0) + 1);
      });

      // App Store 3.1.1: the iOS app sells nothing — a paid course is not listed there.
      const listed = isNativeIOSApp() ? data.filter((c: any) => !isPaidCourse(c)) : data;
      return listed.map((c: any) => ({
        ...c,
        author_name: profileMap.get(c.author_id),
        author_handle: handleMap.get(c.author_id) ?? null,
        lesson_count: lessonCounts.get(c.id) || 0,
      }));
    },
  });
};

/** One course as THIS person sees it: asked once the login is known, and kept per person — else a member who opens the address straight away is told to join a course they are in. */
export const useCourseDetail = (slug: string | undefined) => {
  const queryClient = useQueryClient();
  const { user, loading: authLoading } = useAuth();
  const userId = user?.id;

  useEffect(() => {
    if (!slug) return;
    const channel = supabase
      .channel(`enrollment-realtime-${slug}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "course_enrollments" },
        () => {
          queryClient.invalidateQueries({ queryKey: queryKeys.courseDetail(slug) });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [slug, queryClient]);

  return useQuery({
    queryKey: [...queryKeys.courseDetail(slug || ""), userId ?? "visitor"],
    queryFn: async () => {
      // Try by slug first, then fallback to ID (certificates store course UUID as reference_id)
      let courseData: CourseRow | null = null;
      let error = null;

      const slugResult = await supabase
        .from("courses")
        .select("*")
        .eq("slug", slug)
        .maybeSingle();
      
      courseData = slugResult.data;
      error = slugResult.error;

      if (!courseData && !error && slug) {
        const idResult = await supabase
          .from("courses")
          .select("*")
          .eq("id", slug)
          .maybeSingle();
        courseData = idResult.data;
        error = idResult.error;
      }

      if (error) throw error;
      if (!courseData) return null;

      const [{ data: lessonData }, { data: profile }, { data: moduleData }] = await Promise.all([
        supabase.from("lessons").select("id, title, sort_order, module_id, kind, minutes, free_sample").eq("course_id", courseData.id).order("sort_order"),
        profilesPublic().select("full_name, custom_url").eq("id", courseData.author_id).maybeSingle(),
        supabase.from("course_modules").select("*").eq("course_id", courseData.id).order("sort_order", { ascending: true }),
      ]);

      let enrolledAt: string | null = null;
      let mine: { may_join: boolean; homework: Record<string, string> } = { may_join: true, homework: {} };
      let completedLessonIds: string[] = [];
      let hasCertificate = false;

      if (userId) {
        const [{ data: enrollment }, { data: progress }, { data: certData }, { data: about }] = await Promise.all([
          supabase.from("course_enrollments").select("enrolled_at").eq("user_id", userId).eq("course_id", courseData.id).maybeSingle(),
          supabase.from("lesson_progress").select("lesson_id").eq("user_id", userId).eq("completed", true),
          supabase.from("certificates").select("id").eq("user_id", userId).eq("reference_id", courseData.id).eq("type", "course_completion").maybeSingle(),
          supabase.rpc("course_mine", { _course_id: courseData.id }),
        ]);
        enrolledAt = enrollment?.enrolled_at ?? null;
        if (about) mine = about as typeof mine;
        hasCertificate = !!certData;
        const lessonIds = new Set((lessonData || []).map((l) => l.id));
        completedLessonIds = progress?.filter((p) => lessonIds.has(p.lesson_id)).map((p) => p.lesson_id) || [];
      }

      // Off the site: only for the members who joined it (the database gives it to nobody else but its writers).
      if (courseData.status !== "published" && enrolledAt === null) return null;

      const lessons = (lessonData || []) as DetailLesson[];

      const modulesWithLessons = (moduleData || []).map((mod) => ({
        id: mod.id,
        title: mod.title,
        lessons: lessons.filter((l) => l.module_id === mod.id),
      }));

      // lessons of old courses that were never put into a module come first, without a heading
      const known = new Set(modulesWithLessons.map((m) => m.id));
      const loose = lessons.filter((l) => !l.module_id || !known.has(l.module_id));
      const modules = loose.length ? [{ id: "loose", title: "", lessons: loose }, ...modulesWithLessons] : modulesWithLessons;
      const rules: CourseRules = { in_order: courseData.in_order, drip: courseData.drip, enrolledAt, modules: modulesWithLessons, homework: mine.homework };

      return {
        course: courseData,
        // the page's words, with the old one-piece description split into summary and text
        page: readDoc({ course: courseData }).course as PageCourse,
        lessons,
        modules,
        rules,
        mayJoin: mine.may_join,
        authorName: profile?.full_name || null,
        authorHandle: profile?.custom_url ?? null,
        enrolled: enrolledAt !== null,
        completedLessonIds,
        hasCertificate,
      };
    },
    enabled: !!slug && !authLoading,
  });
};
