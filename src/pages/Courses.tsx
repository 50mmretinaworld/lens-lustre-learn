import { useState } from "react";
import PageSEO from "@/components/PageSEO";
import { Link, useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { BookOpen, GraduationCap, Star, Users } from "lucide-react";

import { useAuth } from "@/hooks/core/useAuth";
import { useIsAdmin } from "@/hooks/core/useIsAdmin";
import UserIdentityBlock from "@/components/UserIdentityBlock";
import CoverImage from "@/components/CoverImage";
import CourseLabels from "@/components/course/CourseLabels";
import { priceNow } from "@/lib/courses/course";
import { formatUSDFixed } from "@/lib/currencyFormat";
import { isNativeIOSApp } from "@/lib/native/authDeepLink";
import FilterChipRow from "@/components/FilterChipRow";
import { Chip } from "@/components/ui/page-kit";
import { useCourses, CourseListItem } from "@/hooks/content/useCourses";
import { useT } from "@/i18n/I18nContext";


const difficultyColor = (d: string) => {
  switch (d) {
    case "Beginner": return "text-primary border-primary";
    case "Intermediate": return "text-accent-foreground border-accent bg-accent/10";
    // F-D3-11: text-destructive on its own 10% tint was 4.36:1 (production /courses).
    case "Advanced": return "text-red-700 dark:text-red-400 border-destructive bg-destructive/10";
    default: return "text-muted-foreground border-border";
  }
};

/** "Free", or the price of today with the old one struck out. The iPhone app sells nothing and shows no price. */
const CoursePrice = ({ course }: { course: CourseListItem }) => {
  const p = priceNow(course);
  if (p.now <= 0) return <span className="text-primary font-medium">Free</span>;
  if (isNativeIOSApp()) return null;
  return <span className="font-medium text-foreground">{p.before !== null && <s className="mr-1.5 font-normal text-muted-foreground">{formatUSDFixed(p.before)}</s>}{formatUSDFixed(p.now)}</span>;
};

const Courses = () => {
  const { user } = useAuth();
  const t = useT();
  const navigate = useNavigate();
  const { isAdmin } = useIsAdmin();
  const { data: courses = [], isLoading: loading } = useCourses();
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const canEdit = isAdmin;

  const categories = [...new Set(courses.map((c) => c.category))];
  const filtered = selectedCategory ? courses.filter((c) => c.category === selectedCategory) : courses;

  return (
    <main className="min-h-full bg-background text-foreground">
      <PageSEO title="Courses" description="Photography courses and learning resources." />

      <div className="py-6 md:py-24 w-[90%] mx-auto">
        <motion.div initial={{ opacity: 1, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 1 }}>
          <div className="flex items-center gap-4 mb-4">
            <div className="w-12 h-px bg-primary" />
            <span className="text-[10px] text-primary">{t("courses.eyebrow")}</span>
          </div>
          <h1 className="text-2xl md:text-7xl font-light tracking-tight mb-3 md:mb-6">
            Photography <em className="italic">Courses</em>
          </h1>
          <p className="text-xs md:text-sm text-muted-foreground max-w-lg leading-relaxed mb-6 md:mb-12">
            {t("courses.subtitle")}
          </p>
        </motion.div>

        {categories.length > 0 && (
          <FilterChipRow className="mb-6 md:mb-12">
            <Chip on={!selectedCategory} onClick={() => setSelectedCategory(null)} className="whitespace-nowrap md:px-3 md:py-1.5">{t("comp.filterAll")}</Chip>
            {categories.map((cat) => (
              <Chip key={cat} on={selectedCategory === cat} onClick={() => setSelectedCategory(cat)} className="whitespace-nowrap md:px-3 md:py-1.5">{cat}</Chip>
            ))}
          </FilterChipRow>
        )}

        {loading ? (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-6">
            {[1, 2, 3].map((i) => (
              <div key={i} className="animate-pulse">
                <div className="h-48 bg-muted mb-4" />
                <div className="h-4 bg-muted w-3/4 mb-2" />
                <div className="h-3 bg-muted w-1/2" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-24">
            <GraduationCap className="h-12 w-12 text-muted-foreground/30 mx-auto mb-4" />
            <p className="text-muted-foreground text-sm">{t("courses.empty")}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 md:gap-6 pb-6 md:pb-10">
            {filtered.map((course, i) => (
              <motion.article key={course.id} initial={{ opacity: 1, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.1, duration: 0.8 }}>
                <Link to={`/courses/${course.slug}`} className="group block rounded-xl border border-border overflow-hidden transition-all duration-300 hover:shadow-md hover:border-primary/20">
                  {/* 1:1 Square image */}
                  <div className="relative aspect-square overflow-hidden">
                    {course.cover_image_url ? (
                      <CoverImage src={course.cover_image_url} alt={course.title} priority={i === 0} className="w-full h-full object-cover transition-transform duration-[1.5s] group-hover:scale-[1.03]" />
                    ) : (
                      <div className="w-full h-full bg-muted flex items-center justify-center">
                        <BookOpen className="h-10 w-10 text-muted-foreground/30" />
                      </div>
                    )}
                    <div className="absolute top-3 right-3 flex flex-col items-end gap-1">
                      {course.is_featured && (
                        <span className="text-[10px] px-2.5 py-1 bg-yellow-500 text-yellow-950 font-semibold">★ {t("common.featured")}</span>
                      )}
                      <CourseLabels names={course.labels ?? []} className="flex-col items-end" />
                    </div>
                  </div>

                  {/* Card body */}
                  <div className="p-4 space-y-2.5">
                    <div className="flex items-center gap-3">
                      <span className={`text-[11px]   px-2 py-0.5 border ${difficultyColor(course.difficulty)}`}>{course.difficulty}</span>
                      <span className="text-[11px] text-muted-foreground">{course.category}</span>
                    </div>

                    <h2 className="text-lg md:text-xl font-semibold leading-snug group-hover:text-primary transition-colors duration-500">{course.title}</h2>

                    {course.description && (
                      <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">{course.description.split(/\n\s*\n/)[0]}</p>
                    )}

                    {/* Rating row. Not in the iPhone app: the numbers are typed by Admin (see TrustRatingRow). */}
                    {!isNativeIOSApp() && <div className="flex items-center gap-3">
                      {(course.admin_rating ?? 0) > 0 && (
                        <div className="flex items-center gap-1">
                          <span className="text-sm font-medium text-yellow-500">{Number(course.admin_rating).toFixed(1)}</span>
                          <div className="flex">
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star key={s} className={`h-3 w-3 ${s <= Math.floor(course.admin_rating) ? "text-yellow-500 fill-yellow-500" : "text-yellow-500/40 fill-yellow-500/20"}`} />
                            ))}
                          </div>
                          {(course.admin_rating_count ?? 0) > 0 && (
                            <span className="text-[10px] text-muted-foreground ml-0.5">({course.admin_rating_count.toLocaleString()})</span>
                          )}
                        </div>
                      )}
                      {(course.admin_students ?? 0) > 0 && (
                        <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                          <Users className="h-3 w-3" /> {course.admin_students.toLocaleString()}
                        </span>
                      )}
                    </div>}

                    {/* Meta row */}
                    <div className="flex items-center gap-4 text-[10px] text-muted-foreground pt-1 border-t border-border">
                      <div className="min-w-0">
                        <UserIdentityBlock
                          userId={course.author_id || ""}
                          name={course.author_name || "Unknown"}
                          handle={course.author_handle}
                          /* F-D3-11 (axe target-size 2.5.8): the author link was 17px tall; leading-6 makes the tap box 24px without moving the text. */
                          nameClassName="text-[10px] leading-6 hover:text-primary hover:underline transition-colors [font-family:var(--font-heading)]"
                        />
                      </div>
                      <span className="flex items-center gap-1">
                        <BookOpen className="h-3 w-3" />
                        {course.lesson_count} {course.lesson_count !== 1 ? "lessons" : "lesson"}
                      </span>
                      <CoursePrice course={course} />
                    </div>
                  </div>
                </Link>
              </motion.article>
            ))}
          </div>
        )}
      </div>
    </main>
  );
};

export default Courses;
