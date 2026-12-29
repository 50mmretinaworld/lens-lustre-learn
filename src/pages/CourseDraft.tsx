/** /courses/draft/:token — a course that is not published yet, for the people its teacher sent the private link to. */
import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Loader2 } from "lucide-react";
import PageSEO from "@/components/PageSEO";
import CoursePreview from "@/components/course/studio/CoursePreview";
import { Button } from "@/components/ui/button";
import { coursePreview } from "@/lib/courses/api";
import { allLessons, readDoc, type CourseDoc } from "@/lib/courses/course";

export default function CourseDraft() {
  const { token = "" } = useParams<{ token: string }>();
  const [doc, setDoc] = useState<CourseDoc | "none" | null>(null);
  const [at, setAt] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    coursePreview(token).then((d) => { if (live) setDoc(d ? readDoc(d) : "none"); }, () => { if (live) setDoc("none"); });
    return () => { live = false; };
  }, [token]);
  const lesson = useMemo(() => (doc && doc !== "none" ? allLessons(doc).find((l) => l.id === at) ?? null : null), [doc, at]);
  if (doc === null) return <main className="flex min-h-screen items-center justify-center bg-background"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" aria-label="Loading" /></main>;
  if (doc === "none") {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center text-muted-foreground">
        <p>This private link no longer works. The course may be published, or its teacher closed the link.</p>
        <Link to="/courses" className="text-sm text-primary underline">Go to the courses</Link>
      </main>
    );
  }
  return (
    <main className="min-h-screen bg-background text-foreground">
      <PageSEO title={doc.course.title} noindex />
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-primary/10 px-4 py-2 text-center text-sm">
        Draft, not published yet. Only people with this link can see it.
        {lesson && <Button type="button" variant="outline" size="sm" onClick={() => setAt(null)}>Back to the course page</Button>}
      </div>
      <CoursePreview doc={doc} lesson={lesson} device="computer" onLesson={setAt} />
    </main>
  );
}
